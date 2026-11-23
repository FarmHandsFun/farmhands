"""Pure economy formulas. These mirror the contracts and become Solidity test vectors."""
import math

PROF_XP_COEF = 6.7
RANK_XP_COEF = 10.0
XP_EXP = 2.1
MAX_LEVEL = 50

PROF_THRESHOLDS = [0.0] + [PROF_XP_COEF * L ** XP_EXP for L in range(2, MAX_LEVEL + 1)]
RANK_THRESHOLDS = [0.0] + [RANK_XP_COEF * L ** XP_EXP for L in range(2, MAX_LEVEL + 1)]


def level_from_xp(xp: float, thresholds: list[float]) -> int:
    lo, hi = 0, len(thresholds) - 1
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if xp >= thresholds[mid]:
            lo = mid
        else:
            hi = mid - 1
    return lo + 1


def prof_level(xp: float) -> int:
    return level_from_xp(xp, PROF_THRESHOLDS)


def farm_rank(xp: float) -> int:
    return level_from_xp(xp, RANK_THRESHOLDS)


def level_yield(level: int) -> float:
    return 1 + 0.5 * (1 - math.exp(-level / 10))


def drop_multiplier(level: int) -> float:
    return 1 + level / 50


def ember_regen_per_hour(ember_max: float, charm: float, charm_per_pct: float, charm_cap_pct: float) -> float:
    bonus = min(charm_cap_pct, charm / charm_per_pct) / 100
    return ember_max / 24 * (1 + bonus)


def order_multiplier(target: float, delivered: float, m_min: float, m_max: float) -> float:
    if delivered <= 0:
        return m_max
    return min(m_max, max(m_min, math.sqrt(target / delivered)))


def ema_decay(value: float, hours: float, halflife_h: float) -> float:
    return value * 0.5 ** (hours / halflife_h)


def gini(values: list[float]) -> float:
    xs = sorted(v for v in values if v >= 0)
    n = len(xs)
    if n == 0 or sum(xs) == 0:
        return 0.0
    cum = sum((i + 1) * x for i, x in enumerate(xs))
    return (2 * cum) / (n * sum(xs)) - (n + 1) / n
