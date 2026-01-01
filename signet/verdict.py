from math import comb

from .key import BITS

LIMIT = 1e-6
MIN_CORR = 0.5


def chance(k):
    return sum(comb(BITS, i) for i in range(k, BITS + 1)) / 2 ** BITS


NEEDED = next(k for k in range(BITS + 1) if chance(k) < LIMIT)