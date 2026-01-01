import { check, makeScheme, sign } from "./signet.js";

const params = await (await fetch("params.json")).json();
const schemes = new Map();
const schemeFor = async (secret) => {
  if (!schemes.has(secret)) schemes.set(secret, await makeScheme(secret, params));
  return schemes.get(secret);
};

function pixels(bitmap) {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  return { canvas, ctx, data: ctx.getImageData(0, 0, bitmap.width, bitmap.height) };
}

self.onmessage = async ({ data: job }) => {
  try {
    const scheme = await schemeFor(job.secret);
    const started = performance.now();
    if (job.kind === "sign") {
      const { canvas, ctx, data } = pixels(job.photo);
      const out = sign(scheme, data.data, data.height, data.width);
      ctx.putImageData(new ImageData(out, data.width, data.height), 0, 0);
      const blob = await canvas.convertToBlob(job.png ? { type: "image/png" } : { type: "image/jpeg", quality: 0.95 });
      self.postMessage({ id: job.id, blob, ms: performance.now() - started });
    } else {
      const mine = pixels(job.mine).data, found = pixels(job.found).data;
      const result = check(scheme, mine.data, mine.height, mine.width, found.data, found.height, found.width);
      self.postMessage({ id: job.id, result, ms: performance.now() - started });
    }
  } catch (error) {
    self.postMessage({ id: job.id, error: String(error) });
  }
};
self.postMessage({ ready: true });