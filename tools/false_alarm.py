import os

os.environ["OPENBLAS_NUM_THREADS"] = "1"

import sys
from math import comb
from multiprocessing import Pool
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import gentle, signed_copy
from signet.image import area_resize, luma, work_size
from signet.key import BITS, Key
from signet.mark import PARAMS, Scheme
from signet.verdict import NEEDED

KEYS = 170
owner = Scheme("signet evaluation key")


def coefficients(f):
    img = cv2.imread(str(f))[..., ::-1]
    out = []
    for picture in (img, signed_copy(owner, f, img)):
        y = area_resize(luma(picture), *work_size(*picture.shape[:2], PARAMS["work"]))
        out.append(owner.blocks(y).reshape(-1, owner.band.sum()))
    return out


def matches(c, key):
    r = c @ key.q / (np.sqrt((c * c).sum(-1))[:, None] + 1e-9)
    bits = (-np.cos(2 * np.pi * (r / PARAMS["delta"] - key.dither))).sum(0) > 0
    return int((bits == key.code).sum())


if __name__ == "__main__":
    gentle()
    files = sorted(Path("data/kodak").glob("*.png")) + sorted(Path("data/div2k").glob("*.png"))
    with Pool(3, initializer=gentle) as pool:
        blocks = pool.map(coefficients, files)
    keys = [Key(f"stranger {i}", int(owner.band.sum())) for i in range(KEYS)]
    for name, which in (("unsigned photos", 0), ("signed by someone else", 1)):
        ks = np.array([matches(b[which], key) for b in blocks for key in keys])
        observed = np.bincount(ks, minlength=BITS + 1)
        expected = np.array([comb(BITS, i) for i in range(BITS + 1)]) / 2 ** BITS * len(ks)
        edges = [0, 26, 28, 30, 31, 32, 33, 34, 36, 38, BITS + 1]
        o = np.array([observed[a:b].sum() for a, b in zip(edges, edges[1:])])
        e = np.array([expected[a:b].sum() for a, b in zip(edges, edges[1:])])
        chi2 = float(((o - e) ** 2 / e).sum())
        print(f"{name}: {len(ks)} checks, mean {ks.mean():.2f}, sd {ks.std():.2f} (coin: 32.00, 4.00), "
              f"max {ks.max()}/64, said 'yours' {int((ks >= NEEDED).sum())} times, chi2 {chi2:.1f} on {len(o) - 1} dof")