"""Static route analysis: Marks earned per Ember for every way to fill a Notice Board order (ECONOMY §16,
'no recipe with coin/energy > 1.3× average'). Evaluated at m = 1 so only recipe structure matters; the
dynamic m_i is what the board uses to steer supply, and it is clamped to [0.6, 1.5] by design."""
from .catalog import Catalog
from .params import Params


def ember_per_unit(cat: Catalog, item: str, yield_mult: float, water_power: float, memo: dict) -> tuple[float, float]:
    """(Ember, Marks spent on seeds) to make one unit from scratch with the producer's own gathering."""
    if item in memo:
        return memo[item]
    it = cat.items[item]
    if it.cls == "T0":
        res = (it.E / yield_mult, it.gather["seedMarks"] / (2 * yield_mult))
    else:
        r = cat.recipe_for[item]
        ember = r.energy
        seeds = 0.0
        for k, q in r.inputs:
            e, s = ember_per_unit(cat, k, yield_mult, water_power, memo)
            ember += e * q
            seeds += s * q
        out = r.out_qty * (1 + water_power if item in ("flour", "plank") else 1)
        res = (ember / out, seeds / out)
    memo[item] = res
    return res


def analyse(cat: Catalog, p: Params, items: list[str], yield_mult: float, water_power: float) -> dict:
    memo: dict = {}
    b = (p.b_min + p.b_max) / 2
    rates = {}
    for k in items:
        ember, seeds = ember_per_unit(cat, k, yield_mult, water_power, memo)
        rates[k] = (cat.items[k].E * b - seeds) / ember
    mean = sum(rates.values()) / len(rates)
    worst = max(rates, key=rates.get)
    return {"mean": round(mean, 3), "max_item": worst, "max_ratio": round(rates[worst] / mean, 3),
            "min_item": min(rates, key=rates.get), "min_ratio": round(min(rates.values()) / mean, 3)}


def dominance_check(cat: Catalog, p: Params, order_items: list[str]) -> dict:
    cases = {}
    for label, y in (("new_player", 1.0), ("veteran_gem_L50", 1.6 * 1.5)):
        for wp_label, wp in (("", 0.0), ("+water_power", p.water_power)):
            cases[label + wp_label] = analyse(cat, p, order_items, y, wp)
    worst = max(c["max_ratio"] for c in cases.values())
    return {"pass": worst <= 1.3, "detail": {"worst_ratio": worst, "cases": cases}}
