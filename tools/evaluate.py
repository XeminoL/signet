import os

os.environ["OPENBLAS_NUM_THREADS"] = "1"

import argparse
import ctypes
import hashlib
import json
import sys
import time
from pathlib import Path

import cv2
import numpy as np

from multiprocessing import Pool

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from attacks import LIMITS, SUITE
from signet.align import align
from signet.image import area_resize, luma, work_size
from signet.mark import PARAMS, Scheme, to_uint8
from signet.verdict import NEEDED, chance


def gentle():
    if os.name == "nt":
        ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x4000)


def signed_copy(f, img):
    tag = hashlib.sha1(json.dumps(params, sort_keys=True).encode()).hexdigest()[:10]
    path = Path(args.folder).parent / "signed" / tag / f"{Path(args.folder).name}-{f.stem}.png"
    if path.exists():
        return cv2.imread(str(path))[..., ::-1]
    signed = to_uint8(scheme.sign(img))
    path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(path), signed[..., ::-1])
    return signed


def run(f):
    img = cv2.imread(str(f))[..., ::-1]
    signed = signed_copy(f, img)
    psnr = 10 * np.log10(255 ** 2 / np.mean((signed.astype(float) - img) ** 2))
    if args.psnr_only:
        return psnr, {}
    ref = area_resize(luma(signed), *work_size(*img.shape[:2], params["work"]))
    hits = {}
    for name, attack in suite.items():
        y, valid, _, _ = align(ref, luma(attack(signed)))
        hits[name] = scheme.read(y, valid)[0]
    return psnr, hits


ap = argparse.ArgumentParser()
ap.add_argument("folder")
ap.add_argument("--half", choices=["a", "b", "all"], default="all")
ap.add_argument("--limit", type=int, default=0)
ap.add_argument("--attacks", default="")
ap.add_argument("--set", default="{}")
ap.add_argument("--psnr-only", action="store_true")
ap.add_argument("--workers", type=int, default=3)
ap.add_argument("--limits", action="store_true")
args = ap.parse_args()
params = {**PARAMS, **json.loads(args.set)}
suite = {k: v for k, v in (LIMITS if args.limits else SUITE).items() if not args.attacks or any(a in k for a in args.attacks.split(","))}
scheme = Scheme("signet evaluation key", params)

if __name__ == "__main__":
    files = sorted(Path(args.folder).glob("*.png"))
    if args.half != "all":
        files = files[0 if args.half == "a" else 1::2]
    if args.limit:
        files = files[:args.limit]
    started = time.time()
    gentle()
    with Pool(min(args.workers, 3), initializer=gentle) as pool:
        out = pool.map(run, files)
    psnr = np.array([o[0] for o in out])
    print(f"{len(files)} images, {params}, {time.time() - started:.0f} s")
    print(f"PSNR median {np.median(psnr):.1f} dB, min {psnr.min():.1f} dB")
    for name in suite:
        ks = np.array([o[1][name] for o in out if name in o[1]])
        if len(ks):
            print(f"  {name:38s} pass {100 * np.mean(ks >= NEEDED):5.1f}%  median {np.median(ks):.0f}/64  worst {ks.min()}/64 ({chance(int(ks.min())):.0e})")
