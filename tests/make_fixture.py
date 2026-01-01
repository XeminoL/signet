import base64
import json
import sys
from pathlib import Path

import cv2
import numpy as np

root = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(root))
sys.path.insert(0, str(root / "tools"))
from attacks import crop, jpeg, resize
from signet.align import align
from signet.image import area_resize, luma, work_size
from signet.mark import PARAMS, Scheme, to_uint8

SECRET = "correct horse battery staple"
rgb = cv2.resize(cv2.imread(str(root / "data" / "kodak" / "kodim23.png")), (384, 256), interpolation=cv2.INTER_AREA)[..., ::-1]
pick = np.random.default_rng(0).choice(rgb.shape[0] * rgb.shape[1], 400, replace=False)
b64 = lambda a: base64.b64encode(np.ascontiguousarray(a, np.uint8).tobytes()).decode()

cases = []
for work in (PARAMS["work"], 256):
    params = {**PARAMS, "work": work}
    scheme = Scheme(SECRET, params)
    delta = scheme.sign(rgb) - rgb
    signed = to_uint8(scheme.sign(rgb))
    attacked = jpeg(resize(crop(signed, 0.05, 0.03, 0.02, 0.04), 0.9), 85)
    ref = area_resize(luma(signed), *work_size(*rgb.shape[:2], work))
    y, valid, a, corr = align(ref, luma(attacked))
    k, tiles = scheme.read(y, valid)
    cases.append({
        "params": params,
        "q": scheme.key.q[:3].ravel().tolist(),
        "dither": scheme.key.dither.tolist(),
        "code": scheme.key.code.tolist(),
        "delta": delta[..., 0].ravel()[pick].tolist(),
        "deltaSumSq": float((delta[..., 0] ** 2).sum()),
        "signedSum": int(signed.astype(np.int64).sum()),
        "attacked": {"h": attacked.shape[0], "w": attacked.shape[1], "rgb": b64(attacked)},
        "a": a.tolist(),
        "corr": corr,
        "k": k,
        "tiles": tiles,
        "warped": y.ravel()[pick[pick < y.size]].tolist(),
    })
fixture = {"secret": SECRET, "h": rgb.shape[0], "w": rgb.shape[1], "rgb": b64(rgb), "pick": pick.tolist(), "cases": cases}
(root / "tests" / "fixture.json").write_text(json.dumps(fixture))
print([(c["params"]["work"], c["k"], c["tiles"], round(c["corr"], 4)) for c in cases])