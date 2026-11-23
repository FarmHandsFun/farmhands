"""Player policies. One session = what a Keeper approves in one Session Plan (GDD §3.1)."""
import math
from dataclasses import dataclass

from .game import Char, Game, TOOL_TYPE

TIERS = ("gem", "silver", "iron", "copper")
MIN_LISTING_E = 40        # Keepers batch small lots instead of paying the 5-Mark listing fee on each


@dataclass
class Policy:
    sessions: float          # sessions per active day
    skip_day: float          # chance of skipping a whole day
    market: float            # 0..1 how actively the Keeper trades
    donate: float            # share of bundle items donated
    produce_for_project: float   # E per day deliberately produced for the bundle
    upgrade: float           # 0..1 eagerness to buy upgrades
    decor: float             # 0..1 eagerness to decorate
    optimize: bool           # picks best-value production, rerolls bad orders
    exploit: bool = False


POLICIES = {
    "optimizer": Policy(4, 0.03, 0.9, 0.10, 0, 1.0, 0.3, True),
    "casual": Policy(1.6, 0.30, 0.25, 0.20, 0, 0.6, 0.3, False),
    "collector": Policy(3, 0.10, 1.0, 0.10, 0, 0.7, 1.0, False),
    "contributor": Policy(3, 0.08, 0.5, 0.90, 25, 0.6, 0.3, False),
    "exploiter": Policy(4, 0.02, 1.0, 0.0, 0, 1.0, 0.0, True, exploit=True),
}


class Agent:
    def __init__(self, g: Game, ch: Char):
        self.g, self.ch = g, ch
        self.pol = POLICIES[ch.kind]
        self.withhold: set[str] = set()     # cartel scenario
        self.dump: dict[str, float] = {}    # dump scenario: item -> price multiplier

    # ------------------------------------------------------------------ session
    def session(self) -> None:
        g, ch = self.g, self.ch
        g.touch(ch)
        g.regen(ch)
        for i, s in enumerate(ch.slots):
            if s.item and s.ready_t <= g.t:
                g.collect(ch, i)
        g.refill_board(ch)
        g.refill_bulk(ch)
        g.refresh_errands(ch)
        g.learn_unlocked(ch)
        self._use_rares()
        self._tools()
        needs = self._needs()
        self._process(needs)
        self._deliver()
        self._quest_work()
        if ch.whale:
            self._buy_for_board()
        self._donate()
        self._upgrades()
        self._decorate()
        self._eat()
        if ch.rank >= g.p.market_rank:
            g.market_day(ch)
            if ch.market_day == 1:
                self._market_day(needs)
            self._buy(needs)
            self._sell(needs)
            g.market_day(ch)
        self._npc_invest()
        self._relieve_pack(needs)
        if ch.marks < 15:
            self._raise_marks(needs)
        if self.pol.exploit:
            self._probe_arbitrage()
        if self.pol.optimize:
            self._reroll()
        self._plant(needs)
        if ch.tutorial_done_t < 0:
            self._wait_first_harvest()
        ch.hearth_batch = False

    def _wait_first_harvest(self) -> None:
        """Tock's Session Plan waits out the 2-minute first cycle, then finishes the tutorial in the same session."""
        g, ch = self.g, self.ch
        now = g.t
        g.t += g.p.first_cycle_h
        for i, s in enumerate(ch.slots):
            if s.item and s.ready_t <= g.t:
                g.collect(ch, i)
        self._deliver()
        self._quest_work()
        self._process(self._needs())
        self._quest_work()
        self._eat()
        self._quest_work()
        g.t = now
        self._plant(self._needs())

    # ------------------------------------------------------------------ needs
    def _needs(self) -> dict[str, int]:
        g, ch = self.g, self.ch
        need: dict[str, int] = {}
        self.invest: dict[str, int] = {}

        def add(k, q, invest=False):
            need[k] = need.get(k, 0) + q
            if invest:
                self.invest[k] = self.invest.get(k, 0) + q

        for o in ch.board:
            add(o.item, o.qty)
        for e in ch.errands:
            for k, q in e.reqs:
                add(k, q)
        u = g.next_slot_upgrade(ch)
        if u and ch.rank >= u["rank"] and ch.marks >= u["marks"] * 0.6 * self.pol.upgrade:
            for k, q in u["items"]:
                add(k, q, True)
        pu = g.next_pack_upgrade(ch)
        if pu and ch.marks >= pu["marks"] * 0.6 * self.pol.upgrade and self._pack_pressure() > 0.7:
            for k, q in pu["items"]:
                add(k, q, True)
        t = ch.tools.get(TOOL_TYPE[ch.prof])
        if not t or t.durability < 25:
            target = self._best_tool_target()
            if target and not ch.has(target):
                add(target, 1, True)
            if t and t.durability > 0 and not ch.has("repair_kit"):
                add("repair_kit", g.cat.items[t.item].tool["repairKits"], True)
        b = g.bundle
        if b and self.pol.produce_for_project:
            for k in b["items"]:
                add(k, max(1, round(self.pol.produce_for_project / len(b["items"]) / g.E(k))))
        for k, q in self._quest_needs().items():
            add(k, q, True)   # quest goods are worth buying from the NPC shop too
        food = sum(q for k, q in ch.pack.items() if g.cat.items[k].food)
        if food < 2:
            add("bread", 2)
        return self._expand(need)

    def _expand(self, need: dict[str, int], depth: int = 3) -> dict[str, int]:
        """Adds inputs for anything this character can craft but does not hold yet."""
        g, ch = self.g, self.ch
        out = dict(need)
        frontier = dict(need)
        for _ in range(depth):
            nxt = {}
            for k, q in frontier.items():
                missing = q - ch.pack.get(k, 0)
                if missing <= 0:
                    continue
                r = g.cat.recipe_for.get(k)
                if r and r.key in ch.known and g.can_craft_station(ch, r):
                    times = math.ceil(missing / r.out_qty)
                    for ik, iq in r.inputs:
                        nxt[ik] = nxt.get(ik, 0) + iq * times
            for k, q in nxt.items():
                out[k] = out.get(k, 0) + q
            frontier = nxt
        return out

    def _pack_pressure(self) -> float:
        g, ch = self.g, self.ch
        return g.slots_used(ch) / g.pack_capacity(ch)

    # ------------------------------------------------------------------ tools
    def _best_tool_target(self) -> str | None:
        g, ch = self.g, self.ch
        ty = TOOL_TYPE[ch.prof]
        for tier in TIERS:
            key = f"{tier}_{ty}"
            r = g.cat.recipe_for[key]
            if key in ch.known or (r.source == "rank" and ch.rank >= r.source_value):
                return key
        return f"copper_{ty}"

    def _tools(self) -> None:
        g, ch = self.g, self.ch
        ty = TOOL_TYPE[ch.prof]
        t = ch.tools.get(ty)
        if t and 0 < t.durability < 20:
            g.repair(ch)
        t = ch.tools.get(ty)
        if t and t.durability > 0:
            return
        for tier in TIERS:
            key = f"{tier}_{ty}"
            if ch.has(key):
                g.equip(ch, key)
                return
            if g.craft(ch, key):
                g.equip(ch, key)
                return
        key = f"copper_{ty}"
        if ch.rank >= g.p.market_rank and self._market_buy(key, 1, g.p.c.value):
            g.equip(ch, key)
        elif g.npc_buy(ch, key, 1):
            g.equip(ch, key)

    # ------------------------------------------------------------------ crafting
    def _process(self, needs: dict[str, int]) -> None:
        g, ch = self.g, self.ch
        for k, q in sorted(needs.items(), key=lambda kv: g.E(kv[0])):
            missing = q - ch.pack.get(k, 0)
            r = g.cat.recipe_for.get(k)
            if missing > 0 and r and r.key in ch.known and g.can_craft_station(ch, r):
                g.craft(ch, r.key, math.ceil(missing / r.out_qty))
        # Turn spare raw into own processed goods when those pay better on the board.
        if self.pol.optimize:
            for r in g.cat.recipes.values():
                if r.station == "processing" and r.profession == ch.prof and r.key in ch.known:
                    if g.m(r.out) > max(g.m(k) for k, _ in r.inputs) * 1.05:
                        g.craft(ch, r.key, 3)

    # ------------------------------------------------------------------ board
    def _deliver(self) -> None:
        g, ch = self.g, self.ch
        for i in range(len(ch.board) - 1, -1, -1):
            o = ch.board[i]
            if o.item in self.withhold:
                continue
            g.deliver(ch, i)
        for i in range(len(ch.errands) - 1, -1, -1):
            g.submit_errand(ch, i)
        while g.ticket_shop(ch):
            pass

    def _reroll(self) -> None:
        g, ch = self.g, self.ch
        for i, o in enumerate(ch.board):
            if o.event:
                continue
            it = g.cat.items[o.item]
            produced_by_me = it.profession == ch.prof or (
                o.item in g.cat.recipe_for and g.cat.recipe_for[o.item].profession == ch.prof)
            stale = g.t - o.posted_t > 24
            if stale and not produced_by_me and not ch.has(o.item, o.qty) and g.order_payment(o) > 3 * g.p.reroll:
                g.reroll(ch, i)

    # ------------------------------------------------------------------ projects
    def _donate(self) -> None:
        g, ch = self.g, self.ch
        b = g.bundle
        if not b:
            return
        for k in b["items"]:
            have = ch.pack.get(k, 0)
            reserved = sum(o.qty for o in ch.board if o.item == k)
            spare = have - reserved
            if spare > 0:
                q = math.floor(spare * self.pol.donate) if self.pol.donate < 1 else spare
                if q <= 0 and g.rng.random() < self.pol.donate:
                    q = 1
                g.donate(ch, k, q)

    # ------------------------------------------------------------------ upgrades & decor
    def _upgrades(self) -> None:
        g, ch = self.g, self.ch
        if g.rng.random() < self.pol.upgrade:
            g.upgrade_slots(ch)
        if self._pack_pressure() > 0.8 and g.rng.random() < self.pol.upgrade:
            g.upgrade_pack(ch)

    def _quest_needs(self) -> dict[str, int]:
        """Items the current main-path step needs (gathered, crafted, delivered or donated)."""
        g, ch = self.g, self.ch
        qs = g.main_quests()
        if ch.quest_idx >= len(qs) or not g.quest_available(ch, qs[ch.quest_idx]):
            return {}
        raw = qs[ch.quest_idx]["steps"][ch.quest_step]
        step = g.step_spec(ch, raw)
        if raw["kind"] == "CRAFT":
            r = g.cat.recipes[step["recipe"]]
            return {k: q * step["qty"] for k, q in r.inputs}
        if raw["kind"] in ("DELIVER", "EAT", "GATHER"):
            return {step["item"]: step["qty"]}
        if raw["kind"] == "CONTRIBUTE" and g.bundle:
            k = min(g.bundle["items"], key=g.E)
            return {k: max(1, round(step["e"] / g.E(k)))}
        return {}

    def _quest_work(self) -> None:
        g, ch = self.g, self.ch
        qs = g.main_quests()
        if ch.quest_idx < len(qs) and g.quest_available(ch, qs[ch.quest_idx]):
            raw = qs[ch.quest_idx]["steps"][ch.quest_step]
            step = g.step_spec(ch, raw)
            if raw["kind"] == "CRAFT":
                g.craft(ch, step["recipe"], step["qty"])
            elif raw["kind"] == "EAT":
                g.eat(ch, step["item"])   # refused while Ember is full; the Keeper eats next session
            elif raw["kind"] == "CONTRIBUTE" and g.bundle and g.project and g.project["key"] == step["project"]:
                left = step["e"] - (ch.contributed.get(step["project"], 0) - g.step_snap(ch).get("contrib", 0))
                for k in g.bundle["items"]:
                    if left <= 0:
                        break
                    left -= g.donate(ch, k, min(ch.pack.get(k, 0), max(1, round(left / g.E(k))))) * g.E(k)
        g.advance_quest(ch)

    def _buy_for_board(self) -> None:
        """Leaderboard whale: buys bundle goods on Market Row with BNB and donates all of them."""
        g, ch = self.g, self.ch
        b = g.bundle
        if not b:
            return
        for k in b["items"]:
            if g.bundle is not b:
                return   # the last donation completed the bundle
            room = math.ceil(g.bundle_required[k] - g.bundle_donated[k])
            ask, limit = g.market.book(k).best_ask(), ch.v * g.E(k) * 4.0
            if room > 0 and ask is not None and ask <= limit:
                g.market.place(ch, k, True, min(limit, ask * 1.02), min(room, 50), g.t, ioc=True)
            g.donate(ch, k, ch.pack.get(k, 0))

    def _decorate(self) -> None:
        g, ch = self.g, self.ch
        if g.rng.random() > self.pol.decor or len(ch.decor) >= g.decor_plots(ch):
            return
        if ch.crates < 4 and ch.has("crate"):
            g.place_decor(ch, "crate")
        for k in [d for d, q in ch.pack.items() if q > 0 and g.cat.items[d].decor]:
            if ch._charm < g.p.charm_per_pct * g.p.charm_cap_pct and g.place_decor(ch, k):
                return
        options = [r.key for r in g.cat.recipes.values()
                   if r.key in ch.known and g.cat.items[r.out].decor and r.out != "crate"]
        for key in sorted(options, key=lambda k: -g.cat.items[k].decor["charm"] / g.E(k)):
            if g.craft(ch, key):
                g.place_decor(ch, key)
                return
        for key in g.pim_offer():
            if ch.marks > 300 and len(ch.decor) < g.decor_plots(ch) and g.pim_buy(ch, key):
                g.place_decor(ch, key)
                return
        if ch.rank >= g.p.market_rank and self.pol.decor >= 0.8:
            for key in ("fence", "chair", "brick_path", "lantern", "flower_pot"):
                if self._market_buy(key, 1, 1.6):
                    g.place_decor(ch, key)
                    return

    def _eat(self) -> None:
        g, ch = self.g, self.ch
        g.regen(ch)
        foods = sorted((k for k, q in ch.pack.items() if q > 0 and g.cat.items[k].food), key=g.E)
        for k in foods:
            while ch.ember < 60 and g.eat(ch, k):
                pass

    def _use_rares(self) -> None:
        g, ch = self.g, self.ch
        for k in [k for k, q in ch.pack.items() if q > 0 and k in g.cat.teaches]:
            if g.rng.random() < 0.7:
                g.read_scroll(ch, k)
        if ch.has("ancient_amber") and g.rng.random() < 0.5:
            g.burn_items(ch, "ancient_amber", 1, "archive")

    # ------------------------------------------------------------------ market
    def _market_buy(self, item: str, qty: int, max_e_mult: float) -> bool:
        """IOC buy if the best ask costs at most max_e_mult × E in this Keeper's time value."""
        g, ch = self.g, self.ch
        if not g.cat.items[item].tradable:
            return False
        limit = ch.v * g.E(item) * max_e_mult
        ask = g.market.book(item).best_ask()
        if ask is None or ask > limit:
            return False
        return g.market.place(ch, item, True, ask * 1.02 if ask * 1.02 <= limit else limit, qty, g.t, ioc=True) >= qty

    def _buy(self, needs: dict[str, int]) -> None:
        g, ch = self.g, self.ch
        if g.rng.random() > self.pol.market:
            return
        for k, q in needs.items():
            it = g.cat.items[k]
            missing = q - ch.pack.get(k, 0)
            if missing <= 0 or not it.tradable or self._can_make(k):
                continue
            ceiling = g.p.c.value if it.npc_band else 3.0
            pay_mult = min(ceiling, g.m(k) * 1.1) if k in g.order_items else ceiling * 0.9
            if self._market_buy(k, missing, pay_mult):
                continue
            if (self.pol.optimize and g.market.open_orders(ch, k) == 0 and missing * it.E >= MIN_LISTING_E
                    and g.burn_marks(ch, g.p.listing_marks, "listing")):
                g.market.place(ch, k, True, ch.v * it.E * g.rng.uniform(0.7, pay_mult), missing, g.t)

    def _market_day(self, needs: dict[str, int]) -> None:
        """The quest asks for one sale and one purchase; Keepers do the smallest trade that counts."""
        g, ch = self.g, self.ch
        if ch.sell_fills == ch.market_day_snap[1]:
            spare = [k for k, q in ch.pack.items() if q - needs.get(k, 0) > 0 and g.cat.items[k].tradable]
            for k in sorted(spare, key=g.E):
                bid = g.market.book(k).best_bid()
                if bid and bid >= ch.v * g.E(k) * g.p.f.value:
                    if g.market.place(ch, k, False, bid, 1, g.t, ioc=True):
                        break
            else:
                if spare and g.market.open_orders(ch, spare[0]) == 0 and g.burn_marks(ch, g.p.listing_marks, "listing"):
                    k = min(spare, key=g.E)
                    g.market.place(ch, k, False, ch.v * g.E(k) * 1.0, 1, g.t)
        if ch.buy_fills == ch.market_day_snap[0]:
            asks = [(b.best_ask() / g.E(k), k) for k, b in g.market.books.items() if b.best_ask() and g.cat.items[k].tradable]
            for ratio, k in sorted(asks):
                if ratio <= ch.v * g.p.c.value and g.market.place(ch, k, True, g.market.book(k).best_ask(), 1, g.t, ioc=True):
                    break

    def _npc_invest(self) -> None:
        """Upgrades and tools are worth paying the NPC ceiling for when the market can't supply them."""
        g, ch = self.g, self.ch
        for k, q in self.invest.items():
            missing = q - ch.pack.get(k, 0)
            it = g.cat.items[k]
            if missing <= 0 or not it.npc_band or self._can_make(k):
                continue
            if ch.marks - g.p.c.value * it.E * missing >= 60:
                g.npc_buy(ch, k, missing)

    def _can_make(self, item: str) -> bool:
        g, ch = self.g, self.ch
        it = g.cat.items[item]
        if it.cls == "T0":
            return it.profession == ch.prof and g.gather_unlocked(ch, item)
        r = g.cat.recipe_for.get(item)
        return bool(r and r.key in ch.known and g.can_craft_station(ch, r)
                    and all(self._can_make(k) or ch.has(k, q) for k, q in r.inputs))

    def _sell(self, needs: dict[str, int]) -> None:
        g, ch = self.g, self.ch
        if g.rng.random() > self.pol.market:
            return
        for k, q in list(ch.pack.items()):
            it = g.cat.items[k]
            if q <= 0 or not it.tradable or k in self.withhold:
                continue
            keep = needs.get(k, 0) + (2 if it.food else 0)
            spare = q - keep
            if spare <= 0:
                continue
            if k in self.dump:
                g.market.place(ch, k, False, ch.v * it.E * self.dump[k], spare, g.t)
                continue
            if g.market.open_orders(ch, k):
                continue
            bid = g.market.book(k).best_bid()
            floor = ch.v * it.E * max(g.p.f.value * 1.2, 0.5)
            if bid and bid >= floor:
                g.market.place(ch, k, False, bid, spare, g.t, ioc=True)
            elif spare * it.E >= MIN_LISTING_E or it.cls in ("T3", "DECOR", "TOOL"):
                if g.burn_marks(ch, g.p.listing_marks, "listing"):
                    g.market.place(ch, k, False, ch.v * it.E * g.rng.uniform(0.9, 1.6), spare, g.t)

    def _relieve_pack(self, needs: dict[str, int]) -> None:
        """Overloaded packs block work: sell spare to the NPC collector, then stash, then dump cheapest."""
        g, ch = self.g, self.ch
        if not g.overloaded(ch):
            return
        spare = sorted(((k, q - needs.get(k, 0)) for k, q in ch.pack.items()
                        if q - needs.get(k, 0) > 0 and g.cat.items[k].npc_band), key=lambda kv: g.E(kv[0]))
        for k, q in spare:
            g.npc_sell(ch, k, q)
            if not g.overloaded(ch):
                return
        if g.storage_capacity(ch) > g.storage_used(ch):
            g.stash(ch, [(k, q) for k, q in spare])
        while g.overloaded(ch):
            junk = [(k, q) for k, q in ch.pack.items() if q > 0 and g.cat.items[k].cls in ("T0", "T1")]
            if not junk:
                break
            k, q = min(junk, key=lambda kv: g.E(kv[0]) * kv[1])
            g.burn_items(ch, k, q, "discarded")

    def _raise_marks(self, needs: dict[str, int]) -> None:
        """Session Plan rule: when Marks run low, sell spare goods to the NPC collector."""
        g, ch = self.g, self.ch
        for k, q in sorted(ch.pack.items(), key=lambda kv: -g.E(kv[0])):
            spare = q - needs.get(k, 0)
            if spare > 0 and g.cat.items[k].npc_band:
                g.npc_sell(ch, k, spare)
            if ch.marks >= 15:
                return

    def _probe_arbitrage(self) -> None:
        """Exploiter: try every Marks→items→Marks route the rules allow and record any that profits."""
        g, ch = self.g, self.ch
        for o in ch.board:
            if o.event:
                continue
            it = g.cat.items[o.item]
            if it.npc_band:
                cost = g.p.c.value * it.E * o.qty
                if g.order_payment(o) > cost:
                    g.violations.append(f"day {g.day}: NPC buy→deliver {o.item} pays {g.order_payment(o):.1f} > cost {cost:.1f}")
            r = g.cat.recipe_for.get(o.item)
            if r and all(g.cat.items[k].npc_band for k, _ in r.inputs):
                cost = sum(g.p.c.value * g.E(k) * q for k, q in r.inputs) / r.out_qty * o.qty
                ember = r.energy / r.out_qty * o.qty
                profit = g.order_payment(o) - cost
                # Spending Ember to craft is only an exploit if it beats gathering, which pays ≈ m×b per Ember.
                if profit > 0 and profit / ember > g.p.m_max * g.p.b_max:
                    g.violations.append(f"day {g.day}: NPC buy→craft→deliver {o.item}: {profit / ember:.2f} Marks/Ember")
                if profit > 0:
                    g.ember_routes.add(o.item)
        for k in ("iron_ore", "plank", "cut_stone", "flour"):
            it = g.cat.items[k]
            if g.p.f.value * it.E > g.p.c.value * it.E:
                g.violations.append(f"day {g.day}: floor above ceiling for {k}")

    # ------------------------------------------------------------------ production
    def _plant(self, needs: dict[str, int]) -> None:
        g, ch = self.g, self.ch
        if ch.prof == "farmer" and ch.has("golden_seed"):
            for i, s in enumerate(ch.slots):
                if s.item is None and g.plant_golden_seed(ch, i):
                    break
        options = [it.key for it in g.cat.raw_items(ch.prof) if g.gather_unlocked(ch, it.key)]
        if ch.tutorial_done_t < 0:
            # Tock's first Session Plan sows every slot with the starter crop: harvest, first order and workshop need it
            tut = next(q for q in g.cat.quests["quests"] if q["key"] == "tut_notice_board")
            options = [tut["firstOrder"][ch.prof][0]]
        if not options:
            return
        deficit = {k: needs.get(k, 0) - ch.pack.get(k, 0) for k in options}
        for i, s in enumerate(ch.slots):
            if s.item is not None:
                continue
            item = self._choose(options, deficit)
            if not g.start(ch, i, item):
                cheaper = sorted(options, key=g.E)
                if not any(g.start(ch, i, k) for k in cheaper):
                    break
            else:
                deficit[item] = deficit.get(item, 0) - 2

    def _choose(self, options: list[str], deficit: dict[str, int]) -> str:
        g, ch = self.g, self.ch
        short = [k for k in options if deficit.get(k, 0) > 0]
        if short:
            return max(short, key=lambda k: deficit[k] * g.E(k))
        scores = []
        for k in options:
            s = g.m(k)
            r_out = [r.out for r in g.cat.recipes.values() if r.station == "processing" and r.profession == ch.prof
                     and any(ik == k for ik, _ in r.inputs) and r.key in ch.known]
            if r_out:
                s = max(s, max(g.m(o) for o in r_out))
            last = g.market.book(k).last_price
            if last and ch.rank >= g.p.market_rank:
                s = max(s, last / (ch.v * g.E(k)))
            scores.append(s)
        if self.pol.optimize:
            return options[max(range(len(options)), key=scores.__getitem__)]
        return g.rng.choices(options, [s * s for s in scores])[0]
