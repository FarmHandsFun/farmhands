"""Tunable economy parameters. Defaults are ECONOMY.md v0 values; the simulation exists to tune them."""
from dataclasses import dataclass, field, asdict


@dataclass
class Bounded:
    value: float
    lo: float
    hi: float

    def step(self, target: float, max_step: float = 0.10) -> float:
        """Move toward target by at most ±max_step (relative), clamped to [lo, hi]. Mirrors EconomyConfig.propose."""
        lo_step, hi_step = self.value * (1 - max_step), self.value * (1 + max_step)
        self.value = min(self.hi, max(self.lo, min(hi_step, max(lo_step, target))))
        return self.value


@dataclass
class Params:
    # Ember (ECONOMY §3)
    ember_max: float = 100.0
    food_cap_per_day: float = 45.0
    charm_per_pct: float = 10.0          # +1% regen per 10 Charm
    charm_cap_pct: float = 10.0

    # NPC price band (ECONOMY §6) — bounds are immutable in the contract
    c: Bounded = field(default_factory=lambda: Bounded(2.0, 2.0, 2.5))
    f: Bounded = field(default_factory=lambda: Bounded(0.3, 0.2, 0.4))
    floor_cap_marks: float = 50.0

    # Order board (ECONOMY §7)
    order_refill_h: float = 4.8
    m_min: float = 0.6
    m_max: float = 1.5
    b_min: float = 1.0
    b_max: float = 1.2
    order_e_min: float = 10.0
    order_e_max: float = 25.0
    order_e_per_head: float = 45.0       # Σ τ_i × E_i: expected order E delivered per active head per day
    d_halflife_h: float = 24.0

    # Sinks (ECONOMY §14)
    reroll: float = 15.0
    repair_marks: float = 8.0
    listing_marks: float = 8.0
    switch_profession: float = 500.0
    decor_remove: float = 10.0
    cosmetic_fee_frac: float = 0.30

    # Quests (GDD §5)
    errands_per_day: int = 2
    errand_e_min: float = 30.0
    errand_e_max: float = 90.0
    quest_factor: float = 1.1
    weekly_quest_cap_frac: float = 0.25   # of per-head order faucet

    # Catch-up for late joiners: +X XP while Farm Rank < valley median − gap (median kept on-chain daily)
    catchup_xp_bonus: float = 0.5
    catchup_gap: int = 5
    catchup_orders: bool = False         # size Notice Board orders as if Rank = max(own, median − gap)

    # Projects (ECONOMY §11)
    donate_marks_per_e: float = 0.5
    donate_xp_per_e: float = 1.5
    kappa_scale: float = 1.0              # calibrated by sim
    a_min: int = 10

    # Order targets: Economy Guard scales all τ_i together
    tau_scale: Bounded = field(default_factory=lambda: Bounded(1.0, 0.5, 1.5))

    # Guard lever on every Marks sink price (seeds, reroll, repair, listing, decor fee)
    sink_scale: Bounded = field(default_factory=lambda: Bounded(1.0, 0.7, 2.0))

    # Rare drops
    drop_scale: Bounded = field(default_factory=lambda: Bounded(1.0, 0.5, 2.0))

    # Permanent project effects
    growth_bonus: float = 0.05            # Grand Barn: crops grow 5% faster
    water_power: float = 0.10             # Old Mill: +10% Flour & Plank processing output
    highland_road: float = 0.15           # Silverfell Bridge: Silverfell crops/veins/stands 15% faster

    # Market (ECONOMY §10)
    market_fee: float = 0.025
    market_rank: int = 5

    # Time
    first_cycle_h: float = 2 / 60
    chapter_days: int = 30

    # Leaderboard (ECONOMY §12): E credited from orders, quests and donations over 7 days
    # ≤ lb_work_cap × E the character produced itself in those days (None = uncapped)
    lb_work_cap: float | None = 1.0
    event_days: int = 7

    def to_dict(self) -> dict:
        return asdict(self)


def bounded_params(p: Params) -> dict[str, Bounded]:
    return {"c": p.c, "f": p.f, "drop_scale": p.drop_scale, "tau_scale": p.tau_scale, "sink_scale": p.sink_scale}
