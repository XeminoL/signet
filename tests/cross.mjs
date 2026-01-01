import { readFileSync } from "node:fs";
import { align, areaResize, lumaOf, makeScheme, read, sign, signDelta, workSize } from "../web/signet.js";

const fx = JSON.parse(readFileSync(new URL("fixture.json", import.meta.url)));
const rgba = (b64, h, w) => {
  const raw = Buffer.from(b64, "base64");
  const out = new Uint8ClampedArray(h * w * 4);
  for (let i = 0; i < h * w; i++) {
    out.set(raw.subarray(3 * i, 3 * i + 3), 4 * i);
    out[4 * i + 3] = 255;
  }
  return out;
};
const worst = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
const src = rgba(fx.rgb, fx.h, fx.w);
let failed = 0;
const expect = (name, ok, detail) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail}`);
  if (!ok) failed++;
};
for (const c of fx.cases) {
  const tag = `work=${c.params.work}`;
  const s = await makeScheme(fx.secret, c.params);
  expect(`${tag} key code`, s.key.code.join("") === c.code.join(""), "");
  expect(`${tag} key directions`, worst([...s.key.q.slice(0, c.q.length)], c.q) < 1e-12, worst([...s.key.q.slice(0, c.q.length)], c.q).toExponential(1));
  expect(`${tag} key dither`, worst(s.key.dither, c.dither) < 1e-15, "");
  const d = signDelta(s, lumaOf(src, fx.h, fx.w));
  const picked = fx.pick.map((i) => d.data[i]);
  const sumSq = d.data.reduce((t, v) => t + v * v, 0);
  expect(`${tag} change`, worst(picked, c.delta) < 1e-9, `max diff ${worst(picked, c.delta).toExponential(1)}, energy ${sumSq.toFixed(6)} vs ${c.deltaSumSq.toFixed(6)}`);
  const signed = sign(s, src, fx.h, fx.w);
  let total = 0;
  for (let i = 0; i < signed.length; i++) if (i % 4 !== 3) total += signed[i];
  expect(`${tag} signed pixels`, total === c.signedSum, `${total} vs ${c.signedSum}`);
  const ref = areaResize(lumaOf(signed, fx.h, fx.w), ...workSize(fx.h, fx.w, c.params.work));
  const sus = lumaOf(rgba(c.attacked.rgb, c.attacked.h, c.attacked.w), c.attacked.h, c.attacked.w);
  const r = align(ref, sus);
  const da = worst(r.a.flat(), c.a.flat());
  expect(`${tag} alignment`, da < 1e-6, `max diff ${da.toExponential(1)}, corr ${r.corr.toFixed(6)} vs ${c.corr.toFixed(6)}`);
  const warped = fx.pick.filter((i) => i < r.y.data.length).map((i) => r.y.data[i]);
  expect(`${tag} warped image`, worst(warped, c.warped) < 1e-6, worst(warped, c.warped).toExponential(1));
  const got = read(s, r.y, r.valid);
  expect(`${tag} read`, got.k === c.k && got.tiles === c.tiles, `${got.k}/64 on ${got.tiles} tiles vs ${c.k}/64 on ${c.tiles}`);
}
process.exit(failed ? 1 : 0);