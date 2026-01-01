const $ = (id) => document.getElementById(id);
const worker = new Worker("worker.js", { type: "module" });
const waiting = new Map();
let nextId = 0;
await new Promise((resolve) => worker.addEventListener("message", (e) => e.data.ready && resolve(), { once: true }));
worker.addEventListener("message", ({ data }) => {
  if (!waiting.has(data.id)) return;
  waiting.get(data.id)(data);
  waiting.delete(data.id);
});
const run = (job, transfer) => new Promise((resolve) => {
  const id = nextId++;
  waiting.set(id, resolve);
  worker.postMessage({ ...job, id }, transfer);
});
const bitmap = (blob) => createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });

const STORE = "signet-secret";
if (localStorage.getItem(STORE)) {
  $("secret").value = localStorage.getItem(STORE);
  $("remember").checked = true;
}
const remember = () => {
  if ($("remember").checked && $("secret").value) localStorage.setItem(STORE, $("secret").value);
  else localStorage.removeItem(STORE);
};
$("remember").addEventListener("change", remember);
$("secret").addEventListener("input", () => { remember(); checkIfReady(); });

function secret() {
  const value = $("secret").value;
  if (!value) {
    $("status").textContent = "Type a secret phrase first. The same phrase signs and checks.";
    $("secret").focus();
  }
  return value;
}

const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
const signedName = (name, png) => `${name.replace(/\.[^.]+$/, "")}-signed.${png ? "png" : "jpg"}`;

async function signFiles(files) {
  const key = secret();
  if (!key) return;
  for (const file of files) {
    const png = file.type === "image/png";
    const li = document.createElement("li");
    li.innerHTML = `<img alt=""><div><div class="name"></div><div class="when">signing...</div></div><span></span>`;
    li.querySelector("img").src = URL.createObjectURL(file);
    li.querySelector(".name").textContent = file.name;
    $("signed").prepend(li);
    const photo = await bitmap(file);
    const size = `${photo.width} × ${photo.height}`;
    const done = await run({ kind: "sign", secret: key, photo, png }, [photo]);
    if (done.error) {
      li.querySelector(".when").textContent = `could not sign: ${done.error}`;
      continue;
    }
    window.lastSigned = done.blob;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(done.blob);
    link.download = signedName(file.name, png);
    link.textContent = "Download";
    li.querySelector("span").append(link);
    li.querySelector(".when").textContent = `${size}, signed in ${seconds(done.ms)}`;
  }
  $("status").textContent = "";
}

const chosen = { found: null, mine: null };

function superscript(n) {
  return String(n).replace(/[0-9-]/g, (c) => "⁰¹²³⁴⁵⁶⁷⁸⁹"["0123456789".indexOf(c)] ?? "⁻");
}

function odds(p) {
  const n = 1 / p;
  if (n < 1e6) return `1 in ${Math.round(n).toLocaleString("en")}`;
  const e = Math.floor(Math.log10(n));
  return `1 in ${(n / 10 ** e).toFixed(1)} × 10${superscript(e)}`;
}

function drawWhere(result) {
  const canvas = $("where");
  const img = $("mineDrop").querySelector("img");
  const w = 480, h = Math.round(w * img.naturalHeight / img.naturalWidth);
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, w, h);
  if (result.verdict === "different") return;
  ctx.fillStyle = "rgba(20, 26, 30, 0.55)";
  ctx.fillRect(0, 0, w, h);
  const pts = result.corners.map(([x, y]) => [x * w, y * h]);
  ctx.save();
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.clip();
  ctx.drawImage(img, 0, 0, w, h);
  ctx.restore();
  ctx.strokeStyle = "#a8322d";
  ctx.lineWidth = 3;
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.stroke();
}

function story(result) {
  const mine = $("mineDrop").querySelector("img"), found = $("foundDrop").querySelector("img");
  const pts = result.corners.map(([x, y]) => [x * mine.naturalWidth, y * mine.naturalHeight]);
  let twice = 0;
  pts.forEach(([x, y], i) => { const [u, v] = pts[(i + 1) % 4]; twice += x * v - u * y; });
  const share = Math.abs(twice) / 2 / (mine.naturalWidth * mine.naturalHeight);
  const scale = found.naturalWidth / Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]);
  const parts = [share < 0.97 ? `${Math.round(100 * share)}% of your photo` : "your whole photo"];
  if (Math.abs(scale - 1) > 0.03) parts.push(`${scale < 1 ? "shrunk" : "enlarged"} to ${Math.round(100 * scale)}%`);
  if (twice < 0) parts.push("mirrored");
  return `The found photo is ${parts.join(", ")}.`;
}

function show(result, ms) {
  const verdict = $("verdict");
  const words = {
    yours: ["This is your photo.", `${result.k} of 64 signature bits match. A photo that isn't yours does that by luck about ${odds(result.chance)}.`],
    absent: result.chance < 0.01
      ? ["Traces of your signature, but not enough to be sure.", `${result.k} of 64 bits match. Luck does this about ${odds(result.chance)}; Signet only says yes below 1 in a million.`]
      : ["No signature of yours in it.", `${result.k} of 64 bits match, about what guessing gets (32). It could be unsigned, signed with another phrase, or shrunk too far.`],
    different: ["These look like two different pictures.", "Signet could not find the found photo anywhere inside your copy."],
    "too-small": ["Too little of your photo is left to read.", "The found photo covers less than one whole block of your copy."],
  }[result.verdict];
  verdict.textContent = words[0];
  verdict.className = result.verdict === "yours" ? "yours" : "no";
  $("detail").textContent = `${words[1]} ${result.verdict === "different" ? "" : story(result) + " "}Checked in ${seconds(ms)}.`;
  $("bits").innerHTML = result.verdict === "different" ? "" : result.bits.map((b) => `<i class="${b ? "" : "miss"}"></i>`).join("");
  drawWhere(result);
  $("answer").hidden = false;
  document.body.dataset.verdict = result.verdict;
  document.body.dataset.k = result.k;
}

async function checkIfReady() {
  if (!chosen.found || !chosen.mine || !$("secret").value) return;
  $("status").textContent = "Looking for your signature...";
  const [found, mine] = await Promise.all([bitmap(chosen.found), bitmap(chosen.mine)]);
  const done = await run({ kind: "check", secret: $("secret").value, found, mine }, [found, mine]);
  $("status").textContent = done.error ? `Could not check: ${done.error}` : "";
  if (!done.error) show(done.result, done.ms);
}

async function choose(which, file) {
  chosen[which] = file;
  const img = $(`${which}Drop`).querySelector("img");
  img.src = URL.createObjectURL(file);
  await img.decode();
  if (!secret()) return;
  await checkIfReady();
}

function dropTarget(zone, take) {
  zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("over"); });
  zone.addEventListener("dragleave", () => zone.classList.remove("over"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("over");
    const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith("image/"));
    if (files.length) take(files);
  });
}

$("toSign").addEventListener("change", (e) => signFiles([...e.target.files]));
$("found").addEventListener("change", (e) => e.target.files[0] && choose("found", e.target.files[0]));
$("mine").addEventListener("change", (e) => e.target.files[0] && choose("mine", e.target.files[0]));
dropTarget($("signDrop"), signFiles);
dropTarget($("foundDrop"), (f) => choose("found", f[0]));
dropTarget($("mineDrop"), (f) => choose("mine", f[0]));
$("status").textContent = "";

const query = new URLSearchParams(location.search);
if (query.get("secret")) $("secret").value = query.get("secret");
const fetched = async (url) => {
  const blob = await (await fetch(url)).blob();
  return new File([blob], url.split("/").pop(), { type: blob.type });
};
if (query.get("sign")) await signFiles([await fetched(query.get("sign"))]);
if (query.get("found") && query.get("mine")) {
  await choose("mine", await fetched(query.get("mine")));
  await choose("found", await fetched(query.get("found")));
}
document.body.dataset.ready = "yes";