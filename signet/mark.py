import json
from pathlib import Path

import numpy as np

from .image import area_resize, linear_resize, luma, work_size
from .key import BITS, Key

PARAMS = json.loads((Path(__file__).parent.parent / "web" / "params.json").read_text())
EMPTY = 1.0


def dct_matrix(n):
    k = np.arange(n)[:, None]
    x = np.arange(n)[None, :]
    d = np.cos(np.pi * (2 * x + 1) * k / (2 * n)) * np.sqrt(2.0 / n)
    d[0] /= np.sqrt(2.0)
    return d


class Scheme:
    def __init__(self, secret, params=PARAMS):
        self.p = params
        t = params["tile"]
        self.d = dct_matrix(t)
        u, v = np.meshgrid(np.arange(t), np.arange(t), indexing="ij")
        s = u + v
        self.band = ((s >= params["band"][0]) & (s <= params["band"][1])).ravel()
        self.fine = (s > params["band"][1]).ravel()
        self.key = Key(secret, int(self.band.sum()))

    def coefficients(self, y):
        t = self.p["tile"]
        ny, nx = y.shape[0] // t, y.shape[1] // t
        b = y[:ny * t, :nx * t].reshape(ny, t, nx, t).transpose(0, 2, 1, 3)
        return (self.d @ b @ self.d.T).reshape(ny, nx, t * t)

    def blocks(self, y):
        return self.coefficients(y)[..., self.band]

    def project(self, c):
        norm = np.sqrt((c * c).sum(-1))
        return c @ self.key.q / (norm[..., None] + 1e-9), norm

    def change(self, y):
        t, delta = self.p["tile"], self.p["delta"]
        whole = self.coefficients(y)
        c = whole[..., self.band]
        r, norm = self.project(c)
        offset = self.key.dither + self.key.code / 2
        target = (np.floor(r / delta - offset + 0.5) + offset) * delta
        dc = ((target - r) * norm[..., None]) @ self.key.q.T
        if self.p.get("mask", 0) > 0:
            fine = np.sqrt((whole[..., self.fine] ** 2).sum(-1))
            size = np.sqrt((dc * dc).sum(-1))
            dc *= np.minimum(1.0, self.p["mask"] * fine / (size + 1e-9))[..., None]
        ny, nx = c.shape[:2]
        full = np.zeros((ny, nx, t * t))
        full[..., self.band] = dc
        db = self.d.T @ full.reshape(ny, nx, t, t) @ self.d
        if self.p.get("taper", 0) > 0:
            edge = np.minimum(np.arange(t) + 0.5, t - 0.5 - np.arange(t)) / self.p["taper"]
            ramp = np.minimum(1.0, edge)
            db = db * np.outer(ramp, ramp)
        out = np.zeros_like(y)
        out[:ny * t, :nx * t] = db.transpose(0, 2, 1, 3).reshape(ny * t, nx * t)
        return out

    def sign(self, rgb):
        rgb = np.asarray(rgb, float)
        h, w = rgb.shape[:2]
        wh, ww = work_size(h, w, self.p["work"])
        dy = self.change(area_resize(luma(rgb), wh, ww))
        if (wh, ww) != (h, w):
            dy = linear_resize(dy, h, w)
        return rgb + dy[..., None]

    def scores(self, y, valid=None):
        t, delta = self.p["tile"], self.p["delta"]
        r, norm = self.project(self.blocks(y))
        vote = -np.cos(2 * np.pi * (r / delta - self.key.dither))
        ny, nx = r.shape[:2]
        keep = norm >= EMPTY
        if valid is not None:
            keep &= valid[:ny * t, :nx * t].reshape(ny, t, nx, t).all(axis=(1, 3))
        return vote[keep].sum(0), int(keep.sum())

    def read(self, y, valid=None):
        score, tiles = self.scores(y, valid)
        bits = (score > 0).astype(int)
        return int((bits == self.key.code).sum()), tiles


def to_uint8(rgb):
    return np.clip(np.floor(np.asarray(rgb) + 0.5), 0, 255).astype(np.uint8)