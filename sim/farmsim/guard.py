"""Stand-in for the Economy Guard LLM. It only sees aggregate numbers and can only move bounded parameters
±10% per epoch, exactly like EconomyConfig.propose (TECHSPEC §11). 'adversarial' tests the fences."""
from .params import bounded_params


class Guard:
    def __init__(self, g, mode: str = "on", inflation_target: float = 0.05):
        self.g, self.mode, self.target = g, mode, inflation_target
        self.history: list[dict] = []

    def daily(self, metrics) -> None:
        g, p = self.g, self.g.p
        params = bounded_params(p)
        if self.mode == "off":
            return
        if self.mode == "adversarial":
            for b in params.values():
                b.step(b.value * g.rng.choice((0.5, 2.0)))
        else:
            fresh = metrics.weekly_growth and metrics.weekly_growth[-1][0] == g.day - 1
            growth = metrics.weekly_growth[-1][1] if fresh else None
            if growth is not None and g.day >= 14 and not (0 <= growth <= self.target):
                if growth > self.target:
                    push = min(0.10, growth - self.target)
                    p.tau_scale.step(p.tau_scale.value * (1 - push))
                    p.f.step(p.f.value * 0.95)
                    if p.tau_scale.value <= p.tau_scale.lo + 1e-9:
                        p.sink_scale.step(p.sink_scale.value * (1 + push))
                elif growth < 0:
                    pull = min(0.10, -growth)
                    if p.sink_scale.value > 1.0:
                        p.sink_scale.step(p.sink_scale.value * (1 - pull))
                    else:
                        p.tau_scale.step(p.tau_scale.value * (1 + pull))
                    p.f.step(p.f.value * 1.02)
        self._check_fences()
        self.history.append({k: round(b.value, 4) for k, b in params.items()})

    def _check_fences(self) -> None:
        p = self.g.p
        for name, b in bounded_params(p).items():
            if not (b.lo - 1e-9 <= b.value <= b.hi + 1e-9):
                self.g.violations.append(f"guard moved {name} outside bounds: {b.value}")
        if p.c.value < p.m_max * p.b_max + 0.2 - 1e-9:
            self.g.violations.append(f"arbitrage invariant broken: c={p.c.value}")
