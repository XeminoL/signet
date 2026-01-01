import numpy as np

from .image import area_resize, work_size

THUMB = 128
SCALES = 0.97 ** np.arange(54)
LEVELS = ((4, 1), (2, 1), (1, 2))
STEPS = 20
REACH = 3


def ncc_map(ref, tpl):
    th, tw = tpl.shape
    t = tpl - tpl.mean()
    tn = np.sqrt((t * t).sum())
    win = np.lib.stride_tricks.sliding_window_view(ref, (th, tw))
    num = np.einsum("abij,ij->ab", win, t)
    c1 = np.pad(ref, ((1, 0), (1, 0))).cumsum(0).cumsum(1)
    c2 = np.pad(ref * ref, ((1, 0), (1, 0))).cumsum(0).cumsum(1)
    s1 = c1[th:, tw:] - c1[:-th, tw:] - c1[th:, :-tw] + c1[:-th, :-tw]
    s2 = c2[th:, tw:] - c2[:-th, tw:] - c2[th:, :-tw] + c2[:-th, :-tw]
    var = np.maximum(s2 - s1 * s1 / (th * tw), 1e-9)
    return num / (np.sqrt(var) * tn + 1e-9)


def search(small, sus, scales, flips, near=None):
    rh, rw = small.shape
    best = None
    for flip in flips:
        s = sus[:, ::-1] if flip else sus
        for i in scales:
            tw = int(np.floor(SCALES[i] * rw + 0.5))
            th = int(np.floor(tw * s.shape[0] / s.shape[1] + 0.5))
            if th > rh or tw > rw or th < 8 or tw < 8:
                continue
            y0, x0, y1, x1 = 0, 0, rh, rw
            if near is not None:
                y0, x0 = max(0, near[1] - REACH), max(0, near[0] - REACH)
                y1, x1 = min(rh, near[1] + REACH + th), min(rw, near[0] + REACH + tw)
                if y1 - y0 < th or x1 - x0 < tw:
                    continue
            m = ncc_map(small[y0:y1, x0:x1], area_resize(s, th, tw))
            k = int(np.argmax(m))
            y, x = divmod(k, m.shape[1])
            if best is None or m[y, x] > best[0]:
                best = (float(m[y, x]), flip, i, tw, th, x + x0, y + y0)
    return best


def coarse(ref, full):
    sus = area_resize(full, *work_size(*full.shape, 2 * THUMB))
    rough = search(area_resize(ref, *work_size(*ref.shape, THUMB // 2)), area_resize(sus, *work_size(*sus.shape, THUMB)),
                   range(len(SCALES)), (False, True))
    rh, rw = work_size(*ref.shape, THUMB)
    _, flip, i, _, _, x, y = rough
    near = range(max(0, i - 2), min(len(SCALES), i + 3))
    corr, flip, _, tw, th, x, y = search(area_resize(ref, rh, rw), sus, near, (flip,), (2 * x, 2 * y))
    kx, ky = ref.shape[1] / rw, ref.shape[0] / rh
    sx, sy = full.shape[1] / (tw * kx), full.shape[0] / (th * ky)
    a = np.array([[sx, 0.0, -x * kx * sx], [0.0, sy, -y * ky * sy]])
    if flip:
        a = np.array([[-1.0, 0.0, full.shape[1]], [0.0, 1.0, 0.0]]) @ np.vstack([a, [0, 0, 1]])
    return a, corr


def bilinear(img, px, py):
    hh, ww = img.shape
    x0 = np.clip(np.floor(px).astype(int), 0, ww - 2)
    y0 = np.clip(np.floor(py).astype(int), 0, hh - 2)
    tx, ty = px - x0, py - y0
    return lambda m: (m[y0, x0] * (1 - tx) * (1 - ty) + m[y0, x0 + 1] * tx * (1 - ty)
                      + m[y0 + 1, x0] * (1 - tx) * ty + m[y0 + 1, x0 + 1] * tx * ty)


def warp_points(img, a, xs, ys):
    px = a[0, 0] * (xs + 0.5) + a[0, 1] * (ys + 0.5) + a[0, 2] - 0.5
    py = a[1, 0] * (xs + 0.5) + a[1, 1] * (ys + 0.5) + a[1, 2] - 0.5
    hh, ww = img.shape
    valid = (px >= 0) & (py >= 0) & (px <= ww - 1) & (py <= hh - 1)
    return bilinear(img, px, py), valid


def sample(img, a, h, w):
    ys, xs = np.mgrid[0:h, 0:w]
    at, valid = warp_points(img, a, xs, ys)
    return at(img), valid


def gradients(img):
    gx = np.zeros_like(img)
    gy = np.zeros_like(img)
    gx[:, 1:-1] = (img[:, 2:] - img[:, :-2]) / 2
    gy[1:-1] = (img[2:] - img[:-2]) / 2
    return gx, gy


def solve(m, b):
    m = np.array(m, float)
    b = np.array(b, float)
    n = len(b)
    for i in range(n):
        p = i + int(np.argmax(np.abs(m[i:, i])))
        m[[i, p]], b[[i, p]] = m[[p, i]], b[[p, i]]
        for r in range(i + 1, n):
            f = m[r, i] / m[i, i]
            m[r, i:] -= f * m[i, i:]
            b[r] -= f * b[i]
    x = np.zeros(n)
    for i in range(n - 1, -1, -1):
        x[i] = (b[i] - m[i, i + 1:] @ x[i + 1:]) / m[i, i]
    return x


def refine(ref, sus, a, scale, stride):
    rh, rw = max(1, ref.shape[0] // scale), max(1, ref.shape[1] // scale)
    sh, sw = max(2, sus.shape[0] // scale), max(2, sus.shape[1] // scale)
    r = area_resize(ref, rh, rw)
    s = area_resize(sus, sh, sw)
    fx, fy = sus.shape[1] / sw, sus.shape[0] / sh
    gx, gy = ref.shape[1] / rw, ref.shape[0] / rh
    a = np.diag([1 / fx, 1 / fy]) @ a @ np.diag([gx, gy, 1.0])
    dx, dy = gradients(s)
    ys, xs = np.mgrid[0:rh:stride, 0:rw:stride]
    target = r[ys, xs]
    cx, cy = rw / 2, rh / 2
    u = ((xs + 0.5) - cx) / cx
    v = ((ys + 0.5) - cy) / cy
    gain, offset = 1.0, 0.0
    for _ in range(STEPS):
        at, k = warp_points(s, a, xs, ys)
        if k.sum() < 64:
            break
        val, ix, iy = at(s)[k], at(dx)[k], at(dy)[k]
        j = np.stack([gain * ix * u[k], gain * ix * v[k], gain * ix,
                      gain * iy * u[k], gain * iy * v[k], gain * iy, val, np.ones(k.sum())], 1)
        e = target[k] - (gain * val + offset)
        step = solve(j.T @ j, j.T @ e)
        a[0] += [step[0] / cx, step[1] / cy, step[2] - step[0] - step[1]]
        a[1] += [step[3] / cx, step[4] / cy, step[5] - step[3] - step[4]]
        gain += step[6]
        offset += step[7]
        if np.abs(step[[0, 1, 2, 3, 4, 5]]).max() < 1e-3:
            break
    return np.diag([fx, fy]) @ a @ np.diag([1 / gx, 1 / gy, 1.0])


def align(ref, sus):
    a, corr = coarse(ref, sus)
    shrink = np.sqrt(abs(np.linalg.det(a[:, :2])))
    if shrink > 1:
        h, w = max(2, int(np.floor(sus.shape[0] / shrink + 0.5))), max(2, int(np.floor(sus.shape[1] / shrink + 0.5)))
        a = np.diag([w / sus.shape[1], h / sus.shape[0]]) @ a
        sus = area_resize(sus, h, w)
    for scale, stride in LEVELS:
        a = refine(ref, sus, a, scale, stride)
    y, valid = sample(sus, a, *ref.shape)
    return y, valid, a, corr