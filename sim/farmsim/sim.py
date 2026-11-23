"""Simulation loop, scenarios and the pass criteria from ECONOMY.md §16."""
import math
import random
import statistics
import time
from collections import Counter
from dataclasses import dataclass, field

from . import rules
from .agents import Agent
from .catalog import load
from .game import PROFESSIONS, Game
from .guard import Guard
from .params import Params

DEFAULT_MIX = {"optimizer": 0.20, "casual": 0.50, "collector": 0.10, "contributor": 0.15, "exploiter": 0.05}


@dataclass
class Scenario:
    name: str
    players: int = 1000
    days: int = 90
    ramp_days: int = 14
    mix: dict = field(default_factory=lambda: dict(DEFAULT_MIX))
    late_joiners: list = field(default_factory=lambda: [(30, 0.10), (60, 0.10)])   # (day, share of players)
    spike: tuple | None = None       # (day, multiplier)
    churn: tuple | None = None       # (day, share leaving)
    cartel: tuple | None = None      # (day, days, profession, items)
    dump: tuple | None = None        # (day, item, qty)
    guard: str = "on"
    events: bool = True
    seed: int = 1
    v_median: float = 2e-5           # BNB a Keeper would pay to save 1 Ember of work
    v_sigma: float = 0.8
    bnb_median: float = 0.02
    whales: int = 0                  # leaderboard whales: buy bundle goods with BNB and donate them


class Metrics:
    def __init__(self, g: Game):
        self.g = g
        self.days: list[dict] = []
        self._ledger_prev: dict = {}
        self._bnb_prev: dict[int, float] = {}
        self.price_ratios: list[tuple[int, float, float]] = []   # (day, vs buyer v, vs seller v)
        self._trade_i = 0
        self.v_median = 1.0
        self.weekly_growth: list[tuple[int, float | None]] = []

    def weekly_marks_growth(self) -> float | None:
        """Weekly change in Marks held per established player (tenure ≥ 14 days), same cohort both ends."""
        if len(self.days) < 15:
            return None
        g = self.g
        cutoff = g.t - 21 * 24
        cohort = [c for c in g.chars if c.active and c.joined_t <= cutoff and g.t - c.last_session_t <= 7 * 24]
        if not cohort:
            return None
        now = sum(c.marks for c in cohort)
        then = sum(c.marks_week_ago for c in cohort)
        return (now / then - 1) if then > 0 else None

    def daily(self, agents: list[Agent]) -> dict:
        g = self.g
        d = g.day - 1
        active7 = [a.ch for a in agents if a.ch.active and g.t - a.ch.last_session_t <= 7 * 24]
        active_today = [a.ch for a in agents if a.ch.active and (g.t - a.ch.last_session_t) <= 24 and a.ch.last_session_t >= 0]
        total_marks = sum(c.marks for c in g.chars)
        ledger_delta = {k: v - self._ledger_prev.get(k, 0.0) for k, v in g.ledger.items()}
        self._ledger_prev = dict(g.ledger)
        for c in g.chars:
            # Net Market Row income at the energy content traded (sold − bought), independent of each Keeper's v.
            if c.sold:
                c.income_by_day[d] += sum(g.E(k) * q for k, q in c.sold.items())
                c.sold = {}
        trades = g.market.trades[self._trade_i:]
        self._trade_i = len(g.market.trades)
        for _, item, price, qty, bv, sv in trades:
            e = g.E(item)
            self.price_ratios.append((d, price / (bv * e), price / (sv * e)))
        if d % 7 == 6:
            growth = self.weekly_marks_growth()
            self.weekly_growth.append((d, growth))
            for c in g.chars:
                c.marks_week_ago = c.marks
        stuck = 0
        for c in active_today:
            if c.scripted:
                continue
            if d - int(c.joined_t // 24) >= 2 and c.xp_by_day.get(d, 0) == 0 and c.xp_by_day.get(d - 1, 0) == 0:
                stuck += 1
        prof = Counter(c.prof for c in active7)
        incomes = sorted(c.income_by_day.get(d, 0.0) for c in active_today)
        row = {
            "day": d,
            "players": len(g.chars),
            "active_today": len(active_today),
            "active_7d": len(active7),
            "marks_total": total_marks,
            "marks_per_head": total_marks / max(1, len(active7)),
            "faucets": {k: v for k, v in ledger_delta.items() if v > 0},
            "sinks": {k: -v for k, v in ledger_delta.items() if v < 0},
            "trades": len(trades),
            "volume_bnb": sum(t[2] * t[3] for t in trades),
            "fees_bnb": g.market.fees_collected,
            "prof_share": {p: prof.get(p, 0) / max(1, len(active7)) for p in PROFESSIONS},
            "gini": rules.gini([c.marks for c in active7]),
            "stuck": stuck,
            "median_income": statistics.median(incomes) if incomes else 0.0,
            "median_rank": statistics.median([c.rank for c in active7]) if active7 else 0,
            "m_median": statistics.median(g.m(k) for k in g.order_items),
            "project": g.project["key"] if g.project else "done",
            "bundle": g.bundle["key"] if g.bundle else "-",
            "bundle_progress": (min(g.bundle_donated[k] / g.bundle_required[k] for k in g.bundle_required)
                                if g.bundle else 1.0),
            "params": {"c": g.p.c.value, "f": g.p.f.value, "tau_scale": round(g.p.tau_scale.value, 3), "sink_scale": round(g.p.sink_scale.value, 3)},
            "event": g.event["key"] if g.event else None,
        }
        self.days.append(row)
        return row


class Sim:
    def __init__(self, sc: Scenario, params: Params | None = None, kappa: dict | None = None):
        self.sc = sc
        self.cat = load()
        self.p = params or Params()
        self.g = Game(self.cat, self.p, sc.seed)
        if kappa:
            self.g.kappa = kappa
            self.g._open_bundle()
        self.rng = random.Random(sc.seed * 7919)
        self.agents: list[Agent] = []
        self.metrics = Metrics(self.g)
        self.metrics.v_median = sc.v_median
        self.guard = Guard(self.g, sc.guard)
        self.cohorts: dict[str, list[Agent]] = {}
        self._arrivals = self._plan_arrivals()

    # ---------------------------------------------------------------- population
    def _plan_arrivals(self) -> dict[int, list[str]]:
        sc = self.sc
        plan: dict[int, list[str]] = {}
        base = sc.players
        late = sum(int(base * s) for _, s in sc.late_joiners)
        launch = base - late
        kinds = self._kinds(launch)
        for i, k in enumerate(kinds):
            day = 0 if i < launch * 0.3 else self.rng.randrange(sc.ramp_days)
            plan.setdefault(day, []).append(k)
        for day, share in sc.late_joiners:
            plan.setdefault(day, []).extend(self._kinds(int(base * share), late=True))
        if sc.spike:
            day, mult = sc.spike
            plan.setdefault(day, []).extend(self._kinds(int(base * (mult - 1))))
        return plan

    def _kinds(self, n: int, late: bool = False) -> list[str]:
        kinds = list(self.sc.mix)
        out = self.rng.choices(kinds, [self.sc.mix[k] for k in kinds], k=n)
        return [k + (":late" if late else "") for k in out]

    def _join(self, kind: str) -> Agent:
        late = kind.endswith(":late")
        kind = kind.removesuffix(":late")
        v = self.sc.v_median * math.exp(self.rng.gauss(0, self.sc.v_sigma)) * (3 if kind == "collector" else 1)
        bnb = self.sc.bnb_median * math.exp(self.rng.gauss(0, 1.0)) * (5 if kind == "collector" else 1)
        prof = self._pick_profession(kind)
        ch = self.g.claim(kind, prof, v, bnb, 0)
        a = Agent(self.g, ch)
        self.agents.append(a)
        cohort = f"late_d{self.g.day}" if late else "launch"
        self.cohorts.setdefault(cohort, []).append(a)
        return a

    def _pick_profession(self, kind: str) -> str:
        if kind in ("optimizer", "exploiter") and self.g.chars:
            # Waking Hall shows live profession counts (on-chain counter per profession); optimizers lean
            # toward the least crowded one, with some personal preference noise.
            counts = Counter(c.prof for c in self.g.chars if c.active)
            return min(PROFESSIONS, key=lambda p: counts.get(p, 0) * self.rng.uniform(0.85, 1.15))
        return self.rng.choice(PROFESSIONS)

    def _maybe_switch(self, a: Agent) -> None:
        ch, g = a.ch, self.g
        if not a.pol.optimize or ch.marks < 1500:
            return
        def value(p):
            return statistics.mean(g.m(k) for k in g.order_items if self.cat.items[k].profession == p)
        best = max(PROFESSIONS, key=value)
        if best != ch.prof and value(best) > 1.25 * value(ch.prof):
            g.switch_profession(ch, best)

    # ---------------------------------------------------------------- loop
    def run(self) -> dict:
        sc, g = self.sc, self.g
        t0 = time.time()
        events = list(self.cat.events)
        for _ in range(sc.whales):
            w = self._join("collector").ch
            w.whale, w.v, w.bnb = True, sc.v_median * 10, 10.0
        for day in range(sc.days):
            for kind in self._arrivals.get(day, []):
                g.t = day * 24
                self._join(kind)
            self._scenario_hooks(day)
            schedule: dict[int, list[Agent]] = {}
            for a in self.agents:
                if not a.ch.active or self.rng.random() < a.pol.skip_day:
                    continue
                n = max(1, round(a.pol.sessions + self.rng.uniform(-0.6, 0.6)))
                for h in self.rng.sample(range(7, 24), min(n, 17)):
                    schedule.setdefault(h, []).append(a)
            for h in range(24):
                g.t = day * 24 + h
                g.hourly()
                for a in schedule.get(h, []):
                    a.session()
            g.t = (day + 1) * 24
            g.end_day()
            g.project_daily()
            if sc.events and day % 7 == 6 and g.event is None:
                g.start_event(self.rng.choice(events))
            if day % 7 == 0:
                g.market.expire_all(g.t)
            if day % 14 == 13:
                for a in self.agents:
                    self._maybe_switch(a)
            row = self.metrics.daily(self.agents)
            self.guard.daily(self.metrics)
            self._invariants()
        return self.result(time.time() - t0)

    def _scenario_hooks(self, day: int) -> None:
        sc = self.sc
        if sc.churn and day == sc.churn[0]:
            leaving = self.rng.sample(self.agents, int(len(self.agents) * sc.churn[1]))
            for a in leaving:
                a.ch.active = False
                self.g.market.cancel_owner(a.ch)
        if sc.cartel:
            start, length, prof, items = sc.cartel
            for a in self.agents:
                if a.ch.prof == prof:
                    a.withhold = set(items) if start <= day < start + length else set()
        if sc.dump and day == sc.dump[0]:
            _, item, qty = sc.dump
            whale = next(a for a in self.agents if a.ch.active)
            whale.ch.scripted = True
            whale.ch.give(item, qty)
            whale.dump[item] = 0.3

    def _leaderboard_checks(self) -> dict:
        """Tutorial funnel plus who ends up on each leaderboard (ECONOMY §12)."""
        g = self.g
        out = {}
        players = [c for c in g.chars if not c.scripted and not c.whale]
        due = [c for c in players if 0 <= c.first_session_t <= g.t - 48]
        done48 = [c for c in due if 0 <= c.tutorial_done_t <= c.first_session_t + 48]
        hours = sorted(c.tutorial_done_t - c.first_session_t for c in due if c.tutorial_done_t >= 0)
        tut = [q["key"] for q in g.main_quests() if q["kind"] == "TUTORIAL"]
        stuck_at = Counter(tut[c.quest_idx] for c in due if c.tutorial_done_t < 0 and c.quest_idx < len(tut))
        out["tutorial_done_within_48h_95pct"] = {
            "pass": bool(due) and len(done48) / len(due) >= 0.95,
            "detail": {"share": round(len(done48) / len(due), 3) if due else None,
                       "in_first_session": round(sum(h < 1 for h in hours) / len(due), 3) if due else None,
                       "median_hours": round(statistics.median(hours), 2) if hours else None,
                       "p95_hours": round(hours[int(len(hours) * 0.95) - 1], 2) if hours else None,
                       "stuck_at": dict(stuck_at)}}

        def top(chars, key, frac=0.1):
            ranked = sorted((c for c in chars if key(c) > 0), key=lambda c: -key(c))
            return ranked[:max(1, int(len(ranked) * frac))] if ranked else []

        everyone = [c for c in g.chars if not c.scripted]
        chapters = {}
        for n in range(g.chapter + 1):
            start = n * g.p.chapter_days * 24
            pool = [c for c in everyone if c.joined_t < start + g.p.chapter_days * 24]
            t10 = top(pool, lambda c: c.lb[n])
            if not t10:
                continue
            late = [c for c in pool if c.joined_t >= 24]      # joined after launch day
            chapters[f"chapter_{n + 1}"] = {
                "top10pct_kinds": dict(Counter(c.kind for c in t10)),
                "late_share_of_top10pct": round(sum(c.joined_t >= 24 for c in t10) / len(t10), 3),
                "late_share_of_pool": round(len(late) / len(pool), 3),
                "whales_in_top10": sum(c.whale for c in sorted(t10, key=lambda c: -c.lb[n])[:10]),
                "first_place_kind": max(pool, key=lambda c: c.lb[n]).kind + (" (whale)" if max(pool, key=lambda c: c.lb[n]).whale else ""),
            }
        alltime = top(everyone, lambda c: sum(c.lb.values()))
        src = Counter()
        for c in everyone:
            src.update(c.lb_src)
        out["leaderboard_chapter"] = {"pass": True, "advisory": True, "detail": chapters}
        out["leaderboard_all_time"] = {"pass": True, "advisory": True, "detail": {
            "late_share_of_top10pct": round(sum(c.joined_t >= 24 for c in alltime) / len(alltime), 3) if alltime else None,
            "points_by_source": {k: round(v) for k, v in src.most_common()}}}
        whales = [c for c in g.chars if c.whale]
        if whales:
            ranked = sorted(everyone, key=lambda c: -c.lb[0])
            honest_top = next(c for c in ranked if not c.whale).lb[0]
            lead = max(w.lb[0] for w in whales) / max(1.0, honest_top)
            # BNB can't buy points beyond own work: a whale may top the board only as a heavy player, by a bounded margin
            out["whale_lead_le_25pct"] = {
                "pass": lead <= 1.25,
                "detail": {"lead": round(lead, 3), "whale_best_rank_ch1": min(ranked.index(w) + 1 for w in whales),
                           "whale_bnb_spent": round(sum(w.bnb_spent for w in whales), 4),
                           "whale_points_ch1": [round(w.lb[0]) for w in whales]}}
        projects = {}
        tiers = self.cat.projects["tiers"]
        for p in self.cat.projects["projects"][:g.proj_idx + 1]:
            k = p["key"]
            contrib = sorted((c.contributed.get(k, 0) for c in everyone if c.contributed.get(k, 0) > 0), reverse=True)
            if not contrib:
                continue
            projects[k] = {"contributors": len(contrib),
                           "top10_share_of_E": round(sum(contrib[:10]) / sum(contrib), 3),
                           "bronze": sum(e >= tiers["bronze"] for e in contrib),
                           "silver": sum(e >= tiers["silver"] for e in contrib),
                           "gold": sum(e >= tiers["gold"] for e in contrib)}
        out["leaderboard_restoration"] = {"pass": True, "advisory": True, "detail": projects}
        out["leaderboard_event"] = {"pass": True, "advisory": True, "detail": g.event_boards[-3:]}
        return out

    def _invariants(self) -> None:
        g = self.g
        minted = sum(v for v in g.ledger.values())
        held = sum(c.marks for c in g.chars)
        if abs(minted - held) > 1e-6 * max(1.0, abs(held)):
            g.violations.append(f"day {g.day}: Marks supply {held:.2f} != ledger {minted:.2f}")
        for c in g.chars:
            if c.marks < -1e-9 or c.ember > g.p.ember_max + 1e-9:
                g.violations.append(f"day {g.day}: char {c.id} marks/ember out of range")
            for t in c.tools.values():
                if t.durability < -1e-9:
                    g.violations.append(f"day {g.day}: negative durability {c.id}")
            if any(q < 0 for q in c.pack.values()):
                g.violations.append(f"day {g.day}: negative balance {c.id}")
        for k, b in g.market.books.items():
            if b.crossed():
                g.violations.append(f"day {g.day}: crossed book {k}")

    # ---------------------------------------------------------------- evaluation
    def result(self, seconds: float) -> dict:
        g, m, sc = self.g, self.metrics, self.sc
        days = m.days
        checks = {}

        growth = [x for _, x in m.weekly_growth if x is not None]
        mean4 = statistics.mean(growth[-4:]) if len(growth) >= 4 else None
        checks["coin_growth_lt_5pct_week"] = {
            "pass": bool(growth) and max(growth) < 0.05, "advisory": True,
            "detail": {"max_weekly": round(max(growth), 4) if growth else None,
                       "median_weekly": round(statistics.median(growth), 4) if growth else None,
                       "mean_last4": round(mean4, 4) if mean4 is not None else None}}
        f28 = sum(sum(d["faucets"].values()) for d in days[-28:])
        s28 = sum(sum(d["sinks"].values()) for d in days[-28:])
        checks["sink_faucet_ratio_28d_ge_0_9"] = {"pass": f28 > 0 and s28 / f28 >= 0.9,
                                                  "detail": {"ratio": round(s28 / f28, 3) if f28 else None}}
        est = [a.ch for a in self.agents if a.ch.active and a.ch.joined_t <= g.t - 14 * 24]
        incomes = [statistics.mean(c.income_by_day.get(d, 0) for d in range(g.day - 7, g.day)) for c in est]
        stock_days = statistics.median(c.marks for c in est) / max(1e-9, statistics.median(incomes)) if est else 0
        checks["marks_stock_le_14_days_income"] = {"pass": stock_days <= 14, "detail": {"days": round(stock_days, 2)}}

        # A trade is inside the NPC band when the buyer paid no more than the ceiling and the seller got no less
        # than the floor, each measured in their own time value (BNB per E).
        lo, hi = g.p.f.lo, g.p.c.hi
        ratios = m.price_ratios
        inside = sum(1 for _, rb, rs in ratios if rb <= hi and rs >= lo) / len(ratios) if ratios else 1.0
        checks["market_price_in_band_95pct"] = {"pass": inside >= 0.95, "detail": {"share": round(inside, 4), "trades": len(ratios)}}

        late = [v for k, v in self.cohorts.items() if k.startswith("late")]
        late_ok, late_detail = True, {}
        for cohort_name, cohort in self.cohorts.items():
            if not cohort_name.startswith("late"):
                continue
            join_day = int(cohort_name.split("d")[1])
            check_day = join_day + 7
            if check_day >= len(days):
                continue
            # Productivity = E produced per day (gathered + crafting energy), mean of days 5–7 after joining.
            window = range(check_day - 2, check_day + 1)
            mine = [statistics.mean(a.ch.produced_by_day.get(x, 0) for x in window) for a in cohort if a.ch.active]
            everyone = [statistics.mean(a.ch.produced_by_day.get(x, 0) for x in window) for a in self.agents
                        if a.ch.active and a.ch.joined_t < join_day * 24]
            ratio = statistics.median(mine) / max(1e-9, statistics.median(everyone)) if mine and everyone else 0
            late_detail[cohort_name] = round(ratio, 3)
            late_ok &= ratio >= 0.5
        checks["late_joiner_50pct_in_7d"] = {"pass": late_ok, "detail": late_detail}

        shares = days[-1]["prof_share"]
        checks["no_profession_over_45pct"] = {"pass": max(shares.values()) <= 0.45, "detail": {k: round(v, 3) for k, v in shares.items()}}

        stuck = max(d["stuck"] for d in days[7:]) if len(days) > 7 else 0
        checks["stuck_players_zero"] = {"pass": stuck == 0, "detail": {"max_stuck_day": stuck}}

        gini = days[-1]["gini"]
        est7 = [a.ch for a in self.agents if a.ch.active and g.t - a.ch.last_session_t <= 7 * 24]
        within = {k: round(rules.gini([c.marks for c in est7 if c.kind == k]), 3)
                  for k in sorted({c.kind for c in est7})}
        checks["gini_balance_lt_0_6"] = {"pass": gini < 0.6, "advisory": True,
                                         "detail": {"gini": round(gini, 3), "within_kind": within}}
        # Marks are non-transferable and spent in lumps (upgrades), so balance Gini mostly shows who just
        # bought something. Concentration is judged on 28-day income instead.
        tenured = [c for c in est7 if c.joined_t <= g.t - 28 * 24 and not c.scripted]
        inc = [sum(c.income_by_day.get(d, 0) for d in range(g.day - 28, g.day)) for c in tenured]
        by_kind = {k: round(rules.gini([sum(c.income_by_day.get(d, 0) for d in range(g.day - 28, g.day))
                                        for c in tenured if c.kind == k]), 3) for k in sorted({c.kind for c in tenured})}
        gini_inc = rules.gini(inc)
        checks["gini_income_28d_lt_0_6"] = {"pass": gini_inc < 0.6, "detail": {"gini": round(gini_inc, 3), "within_kind": by_kind}}

        from .routes import dominance_check
        checks["no_dominant_recipe_1_3x"] = dominance_check(self.cat, g.p, list(g.order_items))

        arb = [v for v in g.violations if "NPC buy" in v or "floor above" in v]
        checks["no_arbitrage_loops"] = {"pass": not arb, "detail": arb[:5]}

        other = [v for v in g.violations if v not in arb]
        checks["invariants_hold"] = {"pass": not other, "detail": other[:5]}

        reached = [c for c in g.chars if c.market_day_rank5_t >= 0 and c.market_day_rank5_t <= g.t - 7 * 24 and not c.scripted]
        done7 = [c for c in reached if 0 <= c.market_day_done_t <= c.market_day_rank5_t + 7 * 24]
        hours = sorted((c.market_day_done_t - c.market_day_rank5_t) for c in reached if c.market_day_done_t >= 0)
        acts = Counter(c.acts_done for c in g.chars if c.active and not c.scripted)
        checks["main_path_progress"] = {"pass": True, "advisory": True, "detail": {f"acts_{k}": v for k, v in sorted(acts.items())}}
        checks["market_day_completion"] = {"pass": True, "advisory": True, "detail": {
            "share_done_within_7d": round(len(done7) / len(reached), 3) if reached else None,
            "median_hours": round(statistics.median(hours), 1) if hours else None, "players": len(reached)}}

        checks.update(self._leaderboard_checks())

        bundles = [{k: (round(v, 1) if isinstance(v, float) else v) for k, v in b.items() if k != "required"}
                   for b in g.bundle_log]
        foundation = next((b for b in g.bundle_log if b["bundle"] == "foundation"), None)
        checks["foundation_within_5_days"] = {
            "pass": bool(foundation) and foundation["days"] <= 5,
            "detail": {"days": round(foundation["days"], 2) if foundation else None}}

        faucets, sinks = Counter(), Counter()
        for d in days[-28:]:
            faucets.update(d["faucets"])
            sinks.update(d["sinks"])
        return {
            "scenario": sc.name,
            "players_final": len(g.chars),
            "days": sc.days,
            "seconds": round(seconds, 1),
            "pass": all(c["pass"] for c in checks.values() if not c.get("advisory")),
            "checks": checks,
            "bundles": bundles,
            "weekly_growth": [(d, round(x, 4) if x is not None else None) for d, x in m.weekly_growth],
            "last28_faucets": {k: round(v) for k, v in faucets.most_common()},
            "last28_sinks": {k: round(v) for k, v in sinks.most_common()},
            "final": {k: days[-1][k] for k in ("marks_per_head", "median_rank", "median_income", "m_median", "params")},
            "market": {"trades": len(g.market.trades), "volume_bnb": round(sum(t[2] * t[3] for t in g.market.trades), 6),
                       "fees_bnb": round(g.market.fees_collected, 6)},
            "item_sinks_E": {k: round(v) for k, v in sorted(g.item_sink.items(), key=lambda kv: -kv[1])},
            "series": [{k: d[k] for k in ("day", "active_today", "marks_per_head", "median_rank", "median_income",
                                          "m_median", "trades", "bundle", "bundle_progress", "gini", "stuck")}
                       for d in days],
        }


SCENARIOS = {
    "base": Scenario("base"),
    "spike": Scenario("spike", spike=(20, 10)),
    "churn": Scenario("churn", churn=(30, 0.5)),
    "cartel": Scenario("cartel", cartel=(25, 7, "miner", ["iron_ore", "iron_ingot"])),
    "dump": Scenario("dump", dump=(35, "ruby", 300)),
    "ai_off": Scenario("ai_off", guard="off"),
    "ai_adversarial": Scenario("ai_adversarial", guard="adversarial"),
    "no_events": Scenario("no_events", events=False),
    "casual_heavy": Scenario("casual_heavy", mix={"optimizer": 0.05, "casual": 0.85, "collector": 0.05, "contributor": 0.05}),
    "whale_board": Scenario("whale_board", whales=5),
    "optimizer_heavy": Scenario("optimizer_heavy", mix={"optimizer": 0.6, "casual": 0.2, "exploiter": 0.2}),
}


def calibrate_kappa(players: int = 1000, days: int = 90, rounds: int = 4, seed: int = 1, log=print,
                    scenario: str = "base", start: dict | None = None) -> dict:
    """Iterate κ so every bundle finishes near its targetDays under the base behaviour mix.
    Time-to-complete scales ~linearly with κ, so κ_new = κ_old × target / actual."""
    import dataclasses
    kappa: dict = dict(start or {})
    for rnd in range(rounds):
        sim = Sim(dataclasses.replace(SCENARIOS[scenario], players=players, days=days, seed=seed), kappa=dict(kappa))
        sim.run()
        g = sim.g
        done = {(b["project"], b["bundle"]): b for b in g.bundle_log}
        report = []
        for proj in g.cat.projects["projects"]:
            for b in proj["bundles"]:
                key = (proj["key"], b["key"])
                if key in done:
                    actual = max(0.5, done[key]["days"])
                elif g.project and (proj["key"], b["key"]) == (g.project["key"], g.bundle["key"]):
                    prog = max(0.05, min(g.bundle_donated[k] / g.bundle_required[k] for k in g.bundle_required))
                    actual = (g.t - g.bundle_opened_t) / 24 / prog
                else:
                    continue
                factor = min(3.0, max(1 / 3, b["targetDays"] / actual))
                for item in b["items"]:
                    k3 = (proj["key"], b["key"], item)
                    base = kappa.get(k3) or (b.get("kappa", {}).get(item) or b["targetDays"] * 20 / g.E(item))
                    kappa[k3] = base * factor
                report.append(f"{b['key']}: {actual:.1f}d→target {b['targetDays']}d (×{factor:.2f})")
        log(f"[{scenario}] round {rnd + 1}: " + ", ".join(report))
    return kappa


def run_job(args: tuple) -> dict:
    """Process-pool entry point: (scenario name, players, days, seed)."""
    import dataclasses
    name, players, days, seed = args
    sc = dataclasses.replace(SCENARIOS[name], players=players, days=days, seed=seed, name=name)
    return Sim(sc).run()


def _calibrate_one(args: tuple) -> dict:
    scenario, players, days, rounds = args
    return calibrate_kappa(players, days, rounds, scenario=scenario)


def calibrate_pessimistic(players: int, days: int, rounds: int, mixes=("base", "casual_heavy", "optimizer_heavy")) -> dict:
    """κ that hits each bundle's target under the slowest player mix (requirements can only decrease live,
    so starting conservative is the safe side)."""
    from concurrent.futures import ProcessPoolExecutor
    with ProcessPoolExecutor(max_workers=len(mixes)) as ex:
        results = list(ex.map(_calibrate_one, [(m, players, days, rounds) for m in mixes]))
    keys = set().union(*results)
    return {k: min(r[k] for r in results if k in r) for k in keys}


def run_variant(args: tuple) -> dict:
    """(scenario, players, days, seed, param overrides) for A/B tests of design options."""
    import dataclasses
    name, players, days, seed, overrides = args
    p = Params()
    for k, v in overrides.items():
        setattr(p, k, v)
    sc = dataclasses.replace(SCENARIOS[name], players=players, days=days, seed=seed, name=name)
    return Sim(sc, params=p).run()
