export const BITS = 64;
export const LIMIT = 1e-6;
export const MIN_CORR = 0.5;
const EMPTY = 1;
const THUMB = 128;
const SCALES = Array.from({ length: 54 }, (_, i) => 0.97 ** i);
const LEVELS = [[4, 1], [2, 1], [1, 2]];
const STEPS = 20;
const REACH = 3;

export const image = (h, w, data = new Float64Array(h * w)) => ({ h, w, data });

class Stream {
  constructor(seed) { this.s = Uint32Array.from(seed); }
  next() {
    const s = this.s;
    const x = Math.imul(s[1], 5) >>> 0;
    const out = Math.imul(((x << 7) | (x >>> 25)) >>> 0, 9) >>> 0;
    const t = (s[1] << 9) >>> 0;
    s[2] ^= s[0];
    s[3] ^= s[1];
    s[1] ^= s[2];
    s[0] ^= s[3];
    s[2] ^= t;
    s[3] = ((s[3] << 11) | (s[3] >>> 21)) >>> 0;
    return out;
  }
  uniform() { return (this.next() + 0.5) / 4294967296; }
  gaussians(n) {
    const out = [];
    while (out.length < n) {
      const r = Math.sqrt(-2 * Math.log(this.uniform()));
      const a = 2 * Math.PI * this.uniform();
      out.push(r * Math.cos(a), r * Math.sin(a));
    }
    return out.slice(0, n);
  }
}

export function gramSchmidt(a, rows, cols) {
  const q = Float64Array.from(a);
  for (let j = 0; j < cols; j++) {
    for (let i = 0; i < j; i++) {
      let dot = 0;
      for (let r = 0; r < rows; r++) dot += q[r * cols + i] * q[r * cols + j];
      for (let r = 0; r < rows; r++) q[r * cols + j] -= dot * q[r * cols + i];
    }
    let norm = 0;
    for (let r = 0; r < rows; r++) norm += q[r * cols + j] ** 2;
    norm = Math.sqrt(norm);
    for (let r = 0; r < rows; r++) q[r * cols + j] /= norm;
  }
  return q;
}

export async function makeKey(secret, dims) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)));
  const code = Array.from({ length: BITS }, (_, j) => (h[j >> 3] >> (j & 7)) & 1);
  const view = new DataView(h.buffer);
  const stream = new Stream([0, 1, 2, 3].map((i) => view.getUint32(8 + 4 * i, true)));
  const q = gramSchmidt(stream.gaussians(dims * BITS), dims, BITS);
  const dither = Array.from({ length: BITS }, () => stream.uniform());
  return { code, q, dither };
}

export function dctMatrix(n) {
  const d = new Float64Array(n * n);
  for (let k = 0; k < n; k++)
    for (let x = 0; x < n; x++)
      d[k * n + x] = Math.cos(Math.PI * (2 * x + 1) * k / (2 * n)) * Math.sqrt(2 / n) / (k === 0 ? Math.sqrt(2) : 1);
  return d;
}

export async function makeScheme(secret, params) {
  const t = params.tile;
  const band = [], fine = [];
  for (let u = 0; u < t; u++)
    for (let v = 0; v < t; v++) {
      if (u + v >= params.band[0] && u + v <= params.band[1]) band.push(u * t + v);
      if (u + v > params.band[1]) fine.push(u * t + v);
    }
  const ramp = Array.from({ length: t }, (_, i) => (params.taper > 0 ? Math.min(1, Math.min(i + 0.5, t - 0.5 - i) / params.taper) : 1));
  return { p: params, d: dctMatrix(t), band, fine, ramp, key: await makeKey(secret, band.length) };
}

export const lumaOf = (rgba, h, w) => {
  const y = image(h, w);
  for (let i = 0; i < h * w; i++) y.data[i] = rgba[4 * i] * 0.299 + rgba[4 * i + 1] * 0.587 + rgba[4 * i + 2] * 0.114;
  return y;
};

export function workSize(h, w, longSide) {
  const s = Math.min(1, longSide / Math.max(h, w));
  return [Math.max(1, Math.floor(h * s + 0.5)), Math.max(1, Math.floor(w * s + 0.5))];
}

function areaTaps(nIn, nOut) {
  const scale = nIn / nOut;
  const taps = [];
  for (let i = 0; i < nOut; i++) {
    const lo = i * scale, hi = (i + 1) * scale;
    const row = [];
    for (let j = Math.floor(lo); j < Math.min(nIn, Math.ceil(hi)); j++) row.push([j, (Math.min(hi, j + 1) - Math.max(lo, j)) / scale]);
    taps.push(row);
  }
  return taps;
}

function linearTaps(nOut, nIn) {
  const scale = nIn / nOut;
  const taps = [];
  for (let i = 0; i < nOut; i++) {
    const u = Math.min(Math.max((i + 0.5) * scale - 0.5, 0), nIn - 1);
    if (nIn === 1) { taps.push([[0, 1]]); continue; }
    const j = Math.min(Math.floor(u), nIn - 2);
    const t = u - j;
    taps.push([[j, 1 - t], [j + 1, t]]);
  }
  return taps;
}

function separable(src, h, w, rowTaps, colTaps) {
  const mid = rowTaps ? image(h, src.w) : src;
  if (rowTaps)
    for (let i = 0; i < h; i++)
      for (const [j, wt] of rowTaps[i]) {
        const a = i * src.w, b = j * src.w;
        for (let x = 0; x < src.w; x++) mid.data[a + x] += wt * src.data[b + x];
      }
  if (!colTaps) return mid;
  const out = image(h, w);
  for (let y = 0; y < h; y++) {
    const a = y * w, b = y * mid.w;
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (const [j, wt] of colTaps[x]) s += wt * mid.data[b + j];
      out.data[a + x] = s;
    }
  }
  return out;
}

export const areaResize = (y, h, w) =>
  separable(y, h, w, h === y.h ? null : areaTaps(y.h, h), w === y.w ? null : areaTaps(y.w, w));

export const linearResize = (y, h, w) => separable(y, h, w, linearTaps(h, y.h), linearTaps(w, y.w));

function tileCoefficients(scheme, y, ty, tx, buf, tmp) {
  const t = scheme.p.tile, d = scheme.d;
  for (let i = 0; i < t; i++)
    for (let l = 0; l < t; l++) {
      let s = 0;
      for (let k = 0; k < t; k++) s += d[i * t + k] * y.data[(ty + k) * y.w + tx + l];
      tmp[i * t + l] = s;
    }
  for (let i = 0; i < t; i++)
    for (let j = 0; j < t; j++) {
      let s = 0;
      for (let l = 0; l < t; l++) s += tmp[i * t + l] * d[j * t + l];
      buf[i * t + j] = s;
    }
  const c = new Float64Array(scheme.band.length);
  scheme.band.forEach((b, n) => { c[n] = buf[b]; });
  return c;
}

function project(scheme, c) {
  let norm = 0;
  for (const v of c) norm += v * v;
  norm = Math.sqrt(norm);
  const r = new Float64Array(BITS);
  const q = scheme.key.q;
  for (let n = 0; n < c.length; n++) {
    const cn = c[n];
    for (let k = 0; k < BITS; k++) r[k] += cn * q[n * BITS + k];
  }
  for (let k = 0; k < BITS; k++) r[k] /= norm + 1e-9;
  return [r, norm];
}

export function change(scheme, y) {
  const { tile: t, delta } = scheme.p;
  const { code, dither, q } = scheme.key;
  const out = image(y.h, y.w);
  const buf = new Float64Array(t * t), tmp = new Float64Array(t * t), full = new Float64Array(t * t);
  for (let ty = 0; ty + t <= y.h; ty += t)
    for (let tx = 0; tx + t <= y.w; tx += t) {
      const [r, norm] = project(scheme, tileCoefficients(scheme, y, ty, tx, buf, tmp));
      const step = new Float64Array(BITS);
      for (let k = 0; k < BITS; k++) {
        const offset = dither[k] + code[k] / 2;
        step[k] = ((Math.floor(r[k] / delta - offset + 0.5) + offset) * delta - r[k]) * norm;
      }
      full.fill(0);
      let size = 0;
      scheme.band.forEach((b, n) => {
        let s = 0;
        for (let k = 0; k < BITS; k++) s += step[k] * q[n * BITS + k];
        full[b] = s;
        size += s * s;
      });
      if (scheme.p.mask > 0) {
        let fine = 0;
        for (const b of scheme.fine) fine += buf[b] * buf[b];
        const scale = Math.min(1, scheme.p.mask * Math.sqrt(fine) / (Math.sqrt(size) + 1e-9));
        for (const b of scheme.band) full[b] *= scale;
      }
      const d = scheme.d, ramp = scheme.ramp;
      for (let k = 0; k < t; k++)
        for (let j = 0; j < t; j++) {
          let s = 0;
          for (let l = 0; l < t; l++) s += full[k * t + l] * d[l * t + j];
          tmp[k * t + j] = s;
        }
      for (let i = 0; i < t; i++)
        for (let j = 0; j < t; j++) {
          let s = 0;
          for (let k = 0; k < t; k++) s += d[k * t + i] * tmp[k * t + j];
          out.data[(ty + i) * y.w + tx + j] = s * ramp[i] * ramp[j];
        }
    }
  return out;
}

export function signDelta(scheme, y) {
  const [wh, ww] = workSize(y.h, y.w, scheme.p.work);
  const dy = change(scheme, areaResize(y, wh, ww));
  return wh === y.h && ww === y.w ? dy : linearResize(dy, y.h, y.w);
}

export function sign(scheme, rgba, h, w) {
  const dy = signDelta(scheme, lumaOf(rgba, h, w));
  const out = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < h * w; i++) {
    for (let c = 0; c < 3; c++) out[4 * i + c] = Math.min(255, Math.max(0, Math.floor(rgba[4 * i + c] + dy.data[i] + 0.5)));
    out[4 * i + 3] = rgba[4 * i + 3];
  }
  return out;
}

export function scores(scheme, y, valid) {
  const { tile: t, delta } = scheme.p;
  const score = new Float64Array(BITS);
  const buf = new Float64Array(t * t), tmp = new Float64Array(t * t);
  let tiles = 0;
  for (let ty = 0; ty + t <= y.h; ty += t)
    for (let tx = 0; tx + t <= y.w; tx += t) {
      if (valid) {
        let ok = true;
        for (let i = 0; i < t && ok; i++)
          for (let j = 0; j < t && ok; j++) ok = valid[(ty + i) * y.w + tx + j] === 1;
        if (!ok) continue;
      }
      const [r, norm] = project(scheme, tileCoefficients(scheme, y, ty, tx, buf, tmp));
      if (norm < EMPTY) continue;
      for (let k = 0; k < BITS; k++) score[k] -= Math.cos(2 * Math.PI * (r[k] / delta - scheme.key.dither[k]));
      tiles++;
    }
  return [score, tiles];
}

export function read(scheme, y, valid) {
  const [score, tiles] = scores(scheme, y, valid);
  let k = 0;
  for (let j = 0; j < BITS; j++) k += (score[j] > 0 ? 1 : 0) === scheme.key.code[j] ? 1 : 0;
  return { k, tiles, score };
}

let combTable;
export function chance(k) {
  if (!combTable) {
    combTable = [1n];
    for (let i = 1; i <= BITS; i++) combTable.push(combTable[i - 1] * BigInt(BITS - i + 1) / BigInt(i));
  }
  let s = 0n;
  for (let i = k; i <= BITS; i++) s += combTable[i];
  return Number(s) / 2 ** BITS;
}

export const NEEDED = (() => { for (let k = 0; k <= BITS; k++) if (chance(k) < LIMIT) return k; return BITS + 1; })();

function nccBest(ref, tpl, x0 = 0, y0 = 0, x1 = ref.w, y1 = ref.h) {
  const th = tpl.h, tw = tpl.w, n = th * tw;
  let mean = 0;
  for (const v of tpl.data) mean += v;
  mean /= n;
  const t = tpl.data.map((v) => v - mean);
  let tn = 0;
  for (const v of t) tn += v * v;
  tn = Math.sqrt(tn);
  const W = x1 - x0 + 1;
  const c1 = new Float64Array((y1 - y0 + 1) * W), c2 = new Float64Array((y1 - y0 + 1) * W);
  for (let y = 0; y < y1 - y0; y++)
    for (let x = 0; x < x1 - x0; x++) {
      const v = ref.data[(y + y0) * ref.w + x + x0];
      c1[(y + 1) * W + x + 1] = v + c1[y * W + x + 1] + c1[(y + 1) * W + x] - c1[y * W + x];
      c2[(y + 1) * W + x + 1] = v * v + c2[y * W + x + 1] + c2[(y + 1) * W + x] - c2[y * W + x];
    }
  let best = [-Infinity, 0, 0];
  for (let y = 0; y + th <= y1 - y0; y++)
    for (let x = 0; x + tw <= x1 - x0; x++) {
      let num = 0;
      for (let i = 0; i < th; i++) {
        const a = (y + y0 + i) * ref.w + x + x0, b = i * tw;
        for (let j = 0; j < tw; j++) num += ref.data[a + j] * t[b + j];
      }
      const s1 = c1[(y + th) * W + x + tw] - c1[y * W + x + tw] - c1[(y + th) * W + x] + c1[y * W + x];
      const s2 = c2[(y + th) * W + x + tw] - c2[y * W + x + tw] - c2[(y + th) * W + x] + c2[y * W + x];
      const v = num / (Math.sqrt(Math.max(s2 - s1 * s1 / n, 1e-9)) * tn + 1e-9);
      if (v > best[0]) best = [v, x + x0, y + y0];
    }
  return best;
}

function mirror(y) {
  const out = image(y.h, y.w);
  for (let i = 0; i < y.h; i++)
    for (let j = 0; j < y.w; j++) out.data[i * y.w + j] = y.data[i * y.w + y.w - 1 - j];
  return out;
}

function search(small, sus, scales, flips, near = null) {
  let best = null;
  for (const flip of flips) {
    const s = flip ? mirror(sus) : sus;
    for (const i of scales) {
      const tw = Math.floor(SCALES[i] * small.w + 0.5);
      const th = Math.floor(tw * s.h / s.w + 0.5);
      if (th > small.h || tw > small.w || th < 8 || tw < 8) continue;
      let x0 = 0, y0 = 0, x1 = small.w, y1 = small.h;
      if (near) {
        y0 = Math.max(0, near[1] - REACH); x0 = Math.max(0, near[0] - REACH);
        y1 = Math.min(small.h, near[1] + REACH + th); x1 = Math.min(small.w, near[0] + REACH + tw);
        if (y1 - y0 < th || x1 - x0 < tw) continue;
      }
      const [v, x, y] = nccBest(small, areaResize(s, th, tw), x0, y0, x1, y1);
      if (!best || v > best[0]) best = [v, flip, i, tw, th, x, y];
    }
  }
  return best;
}

export function coarse(ref, full) {
  const sus = areaResize(full, ...workSize(full.h, full.w, 2 * THUMB));
  const all = SCALES.map((_, i) => i);
  const rough = search(areaResize(ref, ...workSize(ref.h, ref.w, THUMB / 2)), areaResize(sus, ...workSize(sus.h, sus.w, THUMB)), all, [false, true]);
  const [rh, rw] = workSize(ref.h, ref.w, THUMB);
  const near = all.filter((i) => Math.abs(i - rough[2]) <= 2);
  const [corr, flip, , tw, th, x, y] = search(areaResize(ref, rh, rw), sus, near, [rough[1]], [2 * rough[5], 2 * rough[6]]);
  const kx = ref.w / rw, ky = ref.h / rh;
  const sx = full.w / (tw * kx), sy = full.h / (th * ky);
  let a = [[sx, 0, -x * kx * sx], [0, sy, -y * ky * sy]];
  if (flip) a = [[-a[0][0], -a[0][1], full.w - a[0][2]], a[1]];
  return [a, corr];
}

function bilinear(img, px, py) {
  const x0 = Math.min(Math.max(Math.floor(px), 0), img.w - 2);
  const y0 = Math.min(Math.max(Math.floor(py), 0), img.h - 2);
  const tx = px - x0, ty = py - y0, i = y0 * img.w + x0, d = img.data;
  return d[i] * (1 - tx) * (1 - ty) + d[i + 1] * tx * (1 - ty) + d[i + img.w] * (1 - tx) * ty + d[i + img.w + 1] * tx * ty;
}

export function sample(img, a, h, w) {
  const out = image(h, w);
  const valid = new Uint8Array(h * w);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const px = a[0][0] * (x + 0.5) + a[0][1] * (y + 0.5) + a[0][2] - 0.5;
      const py = a[1][0] * (x + 0.5) + a[1][1] * (y + 0.5) + a[1][2] - 0.5;
      valid[y * w + x] = px >= 0 && py >= 0 && px <= img.w - 1 && py <= img.h - 1 ? 1 : 0;
      out.data[y * w + x] = bilinear(img, px, py);
    }
  return [out, valid];
}

function gradients(img) {
  const gx = image(img.h, img.w), gy = image(img.h, img.w);
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      const i = y * img.w + x;
      if (x > 0 && x < img.w - 1) gx.data[i] = (img.data[i + 1] - img.data[i - 1]) / 2;
      if (y > 0 && y < img.h - 1) gy.data[i] = (img.data[i + img.w] - img.data[i - img.w]) / 2;
    }
  return [gx, gy];
}

export function solve(m, b) {
  m = m.map((r) => [...r]);
  b = [...b];
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(m[r][i]) > Math.abs(m[p][i])) p = r;
    [m[i], m[p]] = [m[p], m[i]];
    [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) {
      const f = m[r][i] / m[i][i];
      for (let c = i; c < n; c++) m[r][c] -= f * m[i][c];
      b[r] -= f * b[i];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let c = i + 1; c < n; c++) s -= m[i][c] * x[c];
    x[i] = s / m[i][i];
  }
  return x;
}

const scaleAffine = (a, ox, oy, ix, iy) => [
  [a[0][0] * ox * ix, a[0][1] * ox * iy, a[0][2] * ox],
  [a[1][0] * oy * ix, a[1][1] * oy * iy, a[1][2] * oy],
];

export function refine(ref, sus, a, scale, stride) {
  const rh = Math.max(1, Math.floor(ref.h / scale)), rw = Math.max(1, Math.floor(ref.w / scale));
  const sh = Math.max(2, Math.floor(sus.h / scale)), sw = Math.max(2, Math.floor(sus.w / scale));
  const r = areaResize(ref, rh, rw), s = areaResize(sus, sh, sw);
  const fx = sus.w / sw, fy = sus.h / sh, gx = ref.w / rw, gy = ref.h / rh;
  a = scaleAffine(a, 1 / fx, 1 / fy, gx, gy);
  const [dx, dy] = gradients(s);
  const cx = rw / 2, cy = rh / 2;
  let gain = 1, offset = 0;
  for (let it = 0; it < STEPS; it++) {
    const m = Array.from({ length: 8 }, () => new Array(8).fill(0));
    const rhs = new Array(8).fill(0);
    const j = new Float64Array(8);
    let count = 0;
    for (let y = 0; y < rh; y += stride)
      for (let x = 0; x < rw; x += stride) {
        const px = a[0][0] * (x + 0.5) + a[0][1] * (y + 0.5) + a[0][2] - 0.5;
        const py = a[1][0] * (x + 0.5) + a[1][1] * (y + 0.5) + a[1][2] - 0.5;
        if (!(px >= 0 && py >= 0 && px <= s.w - 1 && py <= s.h - 1)) continue;
        const val = bilinear(s, px, py), ix = bilinear(dx, px, py), iy = bilinear(dy, px, py);
        const u = (x + 0.5 - cx) / cx, v = (y + 0.5 - cy) / cy;
        j[0] = gain * ix * u; j[1] = gain * ix * v; j[2] = gain * ix;
        j[3] = gain * iy * u; j[4] = gain * iy * v; j[5] = gain * iy;
        j[6] = val; j[7] = 1;
        const e = r.data[y * rw + x] - (gain * val + offset);
        for (let p = 0; p < 8; p++) {
          rhs[p] += j[p] * e;
          for (let q = 0; q < 8; q++) m[p][q] += j[p] * j[q];
        }
        count++;
      }
    if (count < 64) break;
    const st = solve(m, rhs);
    a[0][0] += st[0] / cx; a[0][1] += st[1] / cy; a[0][2] += st[2] - st[0] - st[1];
    a[1][0] += st[3] / cx; a[1][1] += st[4] / cy; a[1][2] += st[5] - st[3] - st[4];
    gain += st[6];
    offset += st[7];
    if (Math.max(...st.slice(0, 6).map(Math.abs)) < 1e-3) break;
  }
  return scaleAffine(a, fx, fy, 1 / gx, 1 / gy);
}

export function align(ref, sus) {
  let [a, corr] = coarse(ref, sus);
  const shrink = Math.sqrt(Math.abs(a[0][0] * a[1][1] - a[0][1] * a[1][0]));
  if (shrink > 1) {
    const h = Math.max(2, Math.floor(sus.h / shrink + 0.5)), w = Math.max(2, Math.floor(sus.w / shrink + 0.5));
    a = scaleAffine(a, w / sus.w, h / sus.h, 1, 1);
    sus = areaResize(sus, h, w);
  }
  for (const [scale, stride] of LEVELS) a = refine(ref, sus, a, scale, stride);
  const [y, valid] = sample(sus, a, ref.h, ref.w);
  const det = a[0][0] * a[1][1] - a[0][1] * a[1][0];
  const corners = [[0, 0], [sus.w, 0], [sus.w, sus.h], [0, sus.h]].map(([px, py]) => {
    const dx = px - a[0][2], dy = py - a[1][2];
    return [(a[1][1] * dx - a[0][1] * dy) / det, (-a[1][0] * dx + a[0][0] * dy) / det];
  });
  return { y, valid, a, corr, corners };
}

export function check(scheme, refRgba, rh, rw, susRgba, sh, sw) {
  const ref = lumaOf(refRgba, rh, rw);
  const work = areaResize(ref, ...workSize(rh, rw, scheme.p.work));
  const { y, valid, corr, corners } = align(work, lumaOf(susRgba, sh, sw));
  const { k, tiles, score } = read(scheme, y, valid);
  const p = chance(k);
  const verdict = corr < MIN_CORR ? "different" : tiles === 0 ? "too-small" : p < LIMIT ? "yours" : "absent";
  const bits = Array.from(score, (v, j) => ((v > 0 ? 1 : 0) === scheme.key.code[j] ? 1 : 0));
  return { verdict, k, chance: p, tiles, corr, bits, corners: corners.map(([x, z]) => [x / work.w, z / work.h]) };
}