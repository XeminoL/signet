import os

os.environ["OPENBLAS_NUM_THREADS"] = "1"

import sys
from multiprocessing import Pool
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from attacks import SUITE
from common import gentle
from signet.align import align
from signet.image import area_resize, luma, work_size
from signet.mark import PARAMS, Scheme
from signet.verdict import NEEDED

SECRET = "app path check"
scheme = Scheme(SECRET)


def run(f):
    signed = cv2.imread(str(f))[..., ::-1]
    original = cv2.imread(str(Path("data/jpg") / f"{f.stem.split('-')[0]}.jpg"))[..., ::-1]
    psnr = 10 * np.log10(255 ** 2 / np.mean((signed.astype(float) - original) ** 2))
    ref = area_resize(luma(signed), *work_size(*signed.shape[:2], PARAMS["work"]))
    return psnr, {name: align_read(ref, attack(signed)) for name, attack in SUITE.items()}


def align_read(ref, suspect):
    y, valid, _, _ = align(ref, luma(suspect))
    return scheme.read(y, valid)[0]


if __name__ == "__main__":
    gentle()
    files = sorted(Path(sys.argv[1]).glob("*-signed.jpg"))
    with Pool(3, initializer=gentle) as pool:
        out = pool.map(run, files)
    psnr = np.array([o[0] for o in out])
    print(f"{len(files)} photos signed in the browser and saved as JPEG 95; PSNR median {np.median(psnr):.1f} dB, min {psnr.min():.1f} dB")
    for name in SUITE:
        ks = np.array([o[1][name] for o in out])
        print(f"  {name:38s} pass {100 * np.mean(ks >= NEEDED):5.1f}%  median {np.median(ks):.0f}/64  worst {ks.min()}/64")