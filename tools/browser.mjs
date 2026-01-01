import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [url, shot, signedOut] = process.argv.slice(2);
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const port = 9400 + Math.floor(Math.random() * 400);
const profile = mkdtempSync(join(tmpdir(), "signet-"));
const browser = spawn(EDGE, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--window-size=1200,1000", "about:blank"]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(200);
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"); } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0;
const pending = new Map();
const outside = new Set();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
  if (m.method === "Network.requestWillBeSent" && !/^(http:\/\/(127\.0\.0\.1|localhost)[:/]|blob:|data:)/.test(m.params.request.url)) outside.add(m.params.request.url);
  if (m.method === "Runtime.consoleAPICalled") console.log("console:", m.params.args.map((a) => a.value ?? a.description).join(" "));
  if (m.method === "Runtime.exceptionThrown") console.log("error:", m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
});
const send = (method, params = {}) => new Promise((r) => { const k = ++id; pending.set(k, r); ws.send(JSON.stringify({ id: k, method, params })); });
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
console.log("signed", await value("[...document.querySelectorAll('#signed .when')].map((e) => e.textContent).join(' | ')"));
if (signedOut) {
  const b64 = await value("window.lastSigned ? new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result.split(',')[1]); f.readAsDataURL(window.lastSigned); }) : ''");
  if (b64) writeFileSync(signedOut, Buffer.from(b64, "base64"));
}
if (shot) writeFileSync(shot, Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
console.log("requests outside this computer:", outside.size ? [...outside].join(", ") : "none");
ws.close();
browser.kill();