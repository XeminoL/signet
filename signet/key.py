import hashlib
import math

import numpy as np

BITS = 64
M32 = 0xFFFFFFFF


class Stream:
    def __init__(self, seed):
        self.s = list(seed)

    def next(self):
        s0, s1, s2, s3 = self.s
        x = (s1 * 5) & M32
        out = (((x << 7) | (x >> 25)) & M32) * 9 & M32
        t = (s1 << 9) & M32
        s2 ^= s0
        s3 ^= s1
        s1 ^= s2
        s0 ^= s3
        s2 ^= t
        s3 = ((s3 << 11) | (s3 >> 21)) & M32
        self.s = [s0, s1, s2, s3]
        return out

    def uniform(self):
        return (self.next() + 0.5) / 4294967296.0

    def gaussians(self, n):
        out = []
        while len(out) < n:
            r = math.sqrt(-2.0 * math.log(self.uniform()))
            a = 2.0 * math.pi * self.uniform()
            out += [r * math.cos(a), r * math.sin(a)]
        return out[:n]


def gram_schmidt(a):
    q = np.array(a, dtype=float)
    for j in range(q.shape[1]):
        v = q[:, j]
        for i in range(j):
            v -= (q[:, i] @ v) * q[:, i]
        v /= math.sqrt(v @ v)
    return q


class Key:
    def __init__(self, secret, dims):
        h = hashlib.sha256(secret.encode("utf-8")).digest()
        self.code = np.array([(h[j >> 3] >> (j & 7)) & 1 for j in range(BITS)])
        stream = Stream([int.from_bytes(h[8 + 4 * i:12 + 4 * i], "little") for i in range(4)])
        g = np.array(stream.gaussians(dims * BITS)).reshape(dims, BITS)
        self.q = gram_schmidt(g)
        self.dither = np.array([stream.uniform() for _ in range(BITS)])