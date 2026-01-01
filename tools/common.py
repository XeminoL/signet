import ctypes
import hashlib
import json
import os
from pathlib import Path

import cv2

from signet.mark import to_uint8


def gentle():
    if os.name == "nt":
        ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x4000)


def signed_copy(scheme, f, img=None):
    tag = hashlib.sha1(json.dumps(scheme.p, sort_keys=True).encode()).hexdigest()[:10]
    path = f.parent.parent / "signed" / tag / f"{f.parent.name}-{f.stem}.png"
    if path.exists():
        return cv2.imread(str(path))[..., ::-1]
    img = cv2.imread(str(f))[..., ::-1] if img is None else img
    signed = to_uint8(scheme.sign(img))
    path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(path), signed[..., ::-1])
    return signed