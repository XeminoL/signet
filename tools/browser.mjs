import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [url, shot, signedOut] = process.argv.slice(2);
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const port = 9400 + Math.floor(Math.random() * 400);
const profile = mkdtempSync(join(tmpdir(), "signet-"));
spawn(EDGE, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--window-size=1200,1000", "about:blank"]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(200);
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((entry) => entry.type === "page"); } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve) => ws.addEventListener("open", resolve));
let id = 0;
const pending = new Map();
const outside = new Set();
ws.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) { pending.get(message.id)(message.result); pending.delete(message.id); }
  if (message.method === "Network.requestWillBeSent" && !/^(http:\/\/(127\.0\.0\.1|localhost)[:/]|blob:|data:)/.test(message.params.request.url)) outside.add(message.params.request.url);
  if (message.method === "Runtime.consoleAPICalled") console.log("console:", message.params.args.map((arg) => arg.value ?? arg.description).join(" "));
  if (message.method === "Runtime.exceptionThrown") console.log("error:", message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
});
const send = (method, params = {}) => new Promise((resolve) => { const key = ++id; pending.set(key, resolve); ws.send(JSON.stringify({ id: key, method, params })); });
const value = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }))?.result?.value;
await send("Runtime.enable");
await send("Network.enable");
await send("Page.navigate", { url });
let ready = false;
for (let i = 0; i < (process.env.QUICK ? 3 : 240) && !ready; i++) {
  await sleep(500);
  ready = (await value("document.body && document.body.dataset.ready")) === "yes";
}
console.log(ready ? "ready" : "timed out");
console.log("verdict", await value("document.body.dataset.verdict || ''"), "bits", await value("document.body.dataset.k || ''"));
console.log("detail", await value("document.getElementById('detail').textContent"));
console.log("signed", await value("[...document.querySelectorAll('#signed .when')].map((line) => line.textContent).join(' | ')"));
if (signedOut) {
  const encoded = await value("window.lastSigned ? new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result.split(',')[1]); reader.readAsDataURL(window.lastSigned); }) : ''");
  if (encoded) writeFileSync(signedOut, Buffer.from(encoded, "base64"));
}
if (shot) writeFileSync(shot, Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
console.log("requests outside this computer:", outside.size ? [...outside].join(", ") : "none");
ws.close();
const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
const root = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((resolve) => root.addEventListener("open", resolve));
const closed = new Promise((resolve) => root.addEventListener("close", resolve));
root.send(JSON.stringify({ id: 1, method: "Browser.close" }));
await closed;