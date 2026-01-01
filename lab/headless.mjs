import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const LOCAL = /^(http:\/\/(127\.0\.0\.1|localhost)[:/]|blob:|data:)/;
const [url, shot, signedOut] = process.argv.slice(2);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const profile = mkdtempSync(join(tmpdir(), "signet-"));
spawn(EDGE, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--window-size=1200,1000", "about:blank"]);
const portFile = join(profile, "DevToolsActivePort");
let lines = [];
for (let tries = 100; tries > 0 && lines.length < 2; tries--) {
  await pause(100);
  if (existsSync(portFile)) lines = readFileSync(portFile, "utf8").split("\n").filter(Boolean);
}
const socket = new WebSocket(`ws://127.0.0.1:${lines[0]}${lines[1]}`);
await new Promise((resolve) => socket.addEventListener("open", resolve));

let last = 0;
const waiting = new Map();
const outside = new Set();
socket.addEventListener("message", ({ data }) => {
  const { id, result, method, params } = JSON.parse(data);
  if (waiting.has(id)) {
    waiting.get(id)(result);
    waiting.delete(id);
  } else if (method === "Network.requestWillBeSent" && !LOCAL.test(params.request.url)) {
    outside.add(params.request.url);
  } else if (method === "Runtime.consoleAPICalled") {
    console.log("console:", params.args.map((arg) => arg.value ?? arg.description).join(" "));
  } else if (method === "Runtime.exceptionThrown") {
    console.log("error:", params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
  }
});
const call = (method, params = {}, sessionId) => new Promise((resolve) => {
  waiting.set(++last, resolve);
  socket.send(JSON.stringify({ id: last, method, params, sessionId }));
});

const { targetId } = await call("Target.createTarget", { url: "about:blank" });
const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true });
const page = (method, params) => call(method, params, sessionId);
const read = async (expression) => (await page("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }))?.result?.value;

await page("Runtime.enable");
await page("Network.enable");
await page("Page.navigate", { url });
let ready = false;
for (let tries = process.env.QUICK ? 3 : 240; tries > 0 && !ready; tries--) {
  await pause(500);
  ready = (await read("document.body?.dataset.ready")) === "yes";
}
console.log(ready ? "ready" : "timed out");
console.log("verdict", await read("document.body.dataset.verdict || ''"), "bits", await read("document.body.dataset.k || ''"));
console.log("detail", await read("document.getElementById('detail').textContent"));
console.log("signed", await read("[...document.querySelectorAll('#signed .when')].map((line) => line.textContent).join(' | ')"));
if (signedOut) {
  const encoded = await read("window.lastSigned ? new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result.split(',')[1]); reader.readAsDataURL(window.lastSigned); }) : ''");
  if (encoded) writeFileSync(signedOut, Buffer.from(encoded, "base64"));
}
if (shot) writeFileSync(shot, Buffer.from((await page("Page.captureScreenshot", { format: "png" })).data, "base64"));
console.log("requests outside this computer:", outside.size ? [...outside].join(", ") : "none");

const closed = new Promise((resolve) => socket.addEventListener("close", resolve));
call("Browser.close");
await closed;
let removed = false;
for (let tries = 60; tries > 0 && !removed; tries--) {
  try {
    rmSync(profile, { recursive: true, force: true });
    removed = true;
  } catch {
    await pause(500);
  }
}
if (!removed) console.log("left behind:", profile);