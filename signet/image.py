import numpy as np

LUMA = np.array([0.299, 0.587, 0.114])


def luma(rgb):
    return np.asarray(rgb, float) @ LUMA


def area_weights(n_in, n_out):
    scale = n_in / n_out
    m = np.zeros((n_out, n_in))
    for i in range(n_out):
        lo, hi = i * scale, (i + 1) * scale
        for j in range(int(np.floor(lo)), min(n_in, int(np.ceil(hi)))):
            m[i, j] = (min(hi, j + 1) - max(lo, j)) / scale
    return m


def area_resize(y, h, w):
    rows = y if h == y.shape[0] else area_weights(y.shape[0], h) @ y
    return rows if w == y.shape[1] else rows @ area_weights(y.shape[1], w).T


def linear_weights(n_out, n_in):
    m = np.zeros((n_out, n_in))
    scale = n_in / n_out
    for i in range(n_out):
        u = min(max((i + 0.5) * scale - 0.5, 0.0), n_in - 1.0)
        j = min(int(np.floor(u)), n_in - 2) if n_in > 1 else 0
        t = u - j
        m[i, j] += 1 - t
        if n_in > 1:
            m[i, j + 1] += t
    return m


def linear_resize(y, h, w):
    return linear_weights(h, y.shape[0]) @ y @ linear_weights(w, y.shape[1]).T


def work_size(h, w, long_side):
    s = min(1.0, long_side / max(h, w))
    return max(1, int(np.floor(h * s + 0.5))), max(1, int(np.floor(w * s + 0.5)))