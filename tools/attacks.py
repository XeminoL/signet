import cv2
import numpy as np


def jpeg(img, q):
    ok, buf = cv2.imencode(".jpg", img[..., ::-1], [cv2.IMWRITE_JPEG_QUALITY, q])
    return cv2.imdecode(buf, cv2.IMREAD_COLOR)[..., ::-1]


def resize(img, f, method=cv2.INTER_AREA):
    h, w = img.shape[:2]
    return cv2.resize(img, (max(8, round(w * f)), max(8, round(h * f))), interpolation=method)


def fit(img, long_side):
    return resize(img, min(1.0, long_side / max(img.shape[:2])))


def crop(img, left, top, right, bottom):
    h, w = img.shape[:2]
    return img[round(h * top):h - round(h * bottom), round(w * left):w - round(w * right)]


def tone(img, gain=1.0, contrast=1.0, gamma=1.0):
    x = img.astype(float) / 255
    x = np.clip((x - 0.5) * contrast + 0.5, 0, 1) ** gamma * gain
    return np.clip(x * 255 + 0.5, 0, 255).astype(np.uint8)


def saturate(img, s):
    x = img.astype(float)
    y = x @ [0.299, 0.587, 0.114]
    return np.clip(y[..., None] + (x - y[..., None]) * s + 0.5, 0, 255).astype(np.uint8)


def rotate(img, deg):
    h, w = img.shape[:2]
    m = cv2.getRotationMatrix2D((w / 2, h / 2), deg, 1.0)
    out = cv2.warpAffine(img, m, (w, h), flags=cv2.INTER_LINEAR)
    return crop(out, 0.05, 0.05, 0.05, 0.05)


def png(img):
    return cv2.imdecode(cv2.imencode(".png", img)[1], cv2.IMREAD_UNCHANGED)


SUITE = {
    "none": lambda i: i,
    "jpeg 95": lambda i: jpeg(i, 95),
    "jpeg 75": lambda i: jpeg(i, 75),
    "jpeg 50": lambda i: jpeg(i, 50),
    "facebook 2048 + jpeg 85": lambda i: jpeg(fit(i, 2048), 85),
    "instagram 1080 + jpeg 75": lambda i: jpeg(fit(i, 1080), 75),
    "zalo 1280 + jpeg 70": lambda i: jpeg(fit(i, 1280), 70),
    "crop 10% + jpeg 85": lambda i: jpeg(crop(i, 0.10, 0.05, 0.03, 0.08), 85),
    "crop 50% + jpeg 85": lambda i: jpeg(crop(i, 0.30, 0.10, 0.20, 0.15), 85),
    "brighter + contrast": lambda i: jpeg(tone(i, 1.1, 1.2), 85),
    "darker + gamma": lambda i: jpeg(tone(i, 0.85, 1.0, 1.2), 85),
    "saturation 1.4": lambda i: jpeg(saturate(i, 1.4), 85),
    "black and white": lambda i: jpeg(saturate(i, 0.0), 85),
    "mirror": lambda i: jpeg(i[:, ::-1], 85),
    "rotate 2 deg + crop": lambda i: jpeg(rotate(i, 2), 85),
    "screenshot 0.8": lambda i: png(resize(i, 0.8, cv2.INTER_LINEAR)),
    "combo: crop, darker, 1080, jpeg 70": lambda i: jpeg(fit(tone(crop(i, 0.05, 0.1, 0.1, 0), 0.9), 1080), 70),
}

LIMITS = {
    "fit 800 + jpeg 75": lambda i: jpeg(fit(i, 800), 75),
    "fit 640 + jpeg 75": lambda i: jpeg(fit(i, 640), 75),
    "fit 512 + jpeg 75": lambda i: jpeg(fit(i, 512), 75),
    "fit 400 + jpeg 75": lambda i: jpeg(fit(i, 400), 75),
    "fit 320 + jpeg 75": lambda i: jpeg(fit(i, 320), 75),
    "jpeg 30": lambda i: jpeg(i, 30),
    "jpeg 15": lambda i: jpeg(i, 15),
    "crop 75% + jpeg 85": lambda i: jpeg(crop(i, 0.4, 0.2, 0.35, 0.3), 85),
    "rotate 5 deg + crop": lambda i: jpeg(rotate(i, 5), 85),
}
