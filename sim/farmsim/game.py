"""Game state and actions. Each action mirrors a contract function (TECHSPEC §5–§11) and books every Mark
minted or burned into a ledger, so faucets and sinks can be audited against the total supply."""
import math
import random
from collections import Counter, defaultdict
from dataclasses import dataclass, field

from . import rules
from .catalog import Catalog
from .market import Market
from .params import Params

PROFESSIONS = ("farmer", "miner", "woodcutter")
TOOL_TYPE = {"farmer": "hoe", "miner": "pickaxe", "woodcutter": "axe"}
PACK_TIERS = (16, 20, 24, 32)
ORDER_SLOTS_BY_RANK = ((10, 5), (5, 4), (1, 3))
UNCOUNTED = {"MARKS"}


@dataclass
class Slot:
    item: str | None = None
    ready_t: float = 0.0
    units: float = 0.0
    first_used: bool = False


@dataclass
class Tool:
    item: str
    durability: float
    max_durability: float


@dataclass
class NpcOrder:
    item: str
    qty: int
    b: float
    posted_t: float
    event: bool = False
    bulk: bool = False


@dataclass
class Errand:
    reqs: list[tuple[str, int]]
    marks: float
    xp: float
    expires_t: float


@dataclass
class Char:
    id: int
    kind: str
    prof: str
    joined_t: float
    v: float                          # BNB per E this Keeper is willing to pay (time value)
    bnb: float
    sessions_per_day: float
    active: bool = True
    marks: float = 0.0
    farm_xp: float = 0.0
    prof_xp: dict = field(default_factory=lambda: {p: 0.0 for p in PROFESSIONS})
    ember: float = 100.0
    ember_t: float = 0.0
    food_day: int = -1
    food_today: float = 0.0
    floor_day: int = -1
    floor_today: float = 0.0
    hearth_day: int = -1
    slots: list = field(default_factory=list)
    tools: dict = field(default_factory=dict)          # tool type -> Tool
    pack: dict = field(default_factory=lambda: defaultdict(int))
    stored: dict = field(default_factory=lambda: defaultdict(int))
    pack_tier: int = 0
    crates: int = 0
    gold_storage: int = 0
    decor: list = field(default_factory=list)          # placed decor keys
    carry: dict = field(default_factory=lambda: defaultdict(float))
    known: set = field(default_factory=set)
    board: list = field(default_factory=list)
    board_refill_t: float = 0.0
    order_bonus_slots: int = 0
    errands: list = field(default_factory=list)
    errand_day: int = -1
    quest_week: int = -1
    quest_marks_week: float = 0.0
    tickets: float = 0.0
    bnb_earned: float = 0.0
    bnb_spent: float = 0.0
    contributed: dict = field(default_factory=lambda: defaultdict(float))   # project -> E
    bundle_contrib: dict = field(default_factory=lambda: defaultdict(float))
    income_by_day: dict = field(default_factory=lambda: defaultdict(float))  # Marks + BNB/v, in E-units
    xp_by_day: dict = field(default_factory=lambda: defaultdict(float))
    last_session_t: float = -1.0

    # inventory helpers (GameItems pack bucket)
    def give(self, item: str, qty: float) -> None:
        if qty:
            self.pack[item] += qty

    def take(self, item: str, qty: int) -> None:
        have = self.pack.get(item, 0)
        if have < qty:
            raise ValueError(f"{self.id} lacks {qty} {item} (has {have})")
        self.pack[item] = have - qty

    def has(self, item: str, qty: int = 1) -> bool:
        return self.pack.get(item, 0) >= qty

    @property
    def rank(self) -> int:
        return rules.farm_rank(self.farm_xp)

    def level(self, prof: str | None = None) -> int:
        return rules.prof_level(self.prof_xp[prof or self.prof])

    _charm: float = 0.0
    hearth_batch: bool = False
    blocked: str = ""
    bulk_refill_t: float = 0.0
    pim_week: int = -1
    pim_bought: set = field(default_factory=set)
    quest_idx: int = 0                 # position in the main path (Founders' Path + week-1 bounty)
    quest_step: int = 0
    quest_snap: dict = field(default_factory=dict)
    acts_done: int = 0
    marks_week_ago: float = 0.0
    scripted: bool = False
    sold: dict = field(default_factory=dict)      # units sold on Market Row, for income in E
    buy_fills: int = 0                 # GameItems.buyFills / sellFills
    sell_fills: int = 0
    market_day: int = 0                # 0 not offered, 1 accepted, 2 done (GDD §4.3)
    market_day_snap: tuple = (0, 0)
    market_day_rank5_t: float = -1.0
    market_day_done_t: float = -1.0
    gather_count: dict = field(default_factory=lambda: defaultdict(int))
    craft_count: dict = field(default_factory=lambda: defaultdict(int))
    produced_by_day: dict = field(default_factory=lambda: defaultdict(float))   # E gathered + crafting energy
    orders_done: int = 0               # GameActions counters read by ORDER_DELIVER / EAT quest steps
    eat_count: dict = field(default_factory=lambda: defaultdict(int))
    tutorial_done_t: float = -1.0
    lb: dict = field(default_factory=lambda: defaultdict(float))       # Chapter -> leaderboard points (ECONOMY §12)
    lb_src: dict = field(default_factory=lambda: defaultdict(float))   # lifetime points by source
    lb_credit_by_day: dict = field(default_factory=lambda: defaultdict(float))   # E credited per day
    first_session_t: float = -1.0
    event_pts: float = 0.0
    whale: bool = False


class Game:
    def __init__(self, cat: Catalog, p: Params, seed: int = 1):
        self.cat = cat
        self.p = p
        self.rng = random.Random(seed)
        self.t = 0.0
        self.chars: list[Char] = []
        self.market = Market(p.market_fee)
        self.ledger = defaultdict(float)          # +faucet / -sink, Marks
        self.item_sink = defaultdict(float)       # E burned by category
        self.D = defaultdict(float)               # decayed delivery sum per item (units)
        self.D_t = 0.0
        self.order_items = self._order_items()
        self.tau = self._tau()
        self.active_today: set[int] = set()
        self.active_yesterday: set[int] = set()
        self.daily_active: list[int] = []
        self.order_marks_daily: list[float] = []
        self._orders_prev = 0.0
        self.event = None
        self.event_end_t = 0.0
        self.unlocks: set[str] = set()
        self.proj_idx = 0
        self.bundle_idx = 0
        self.bundle_required: dict[str, float] = {}
        self.bundle_donated: dict[str, float] = {}
        self.bundle_opened_t = 0.0
        self.bundle_catchup_used = False
        self.bundle_log: list[dict] = []
        self.kappa: dict[tuple[str, str, str], float] = {}
        self.donation_rate_log: list[dict] = []
        self.chapter_start_t = 0.0
        self.event_boards: list[dict] = []
        self.pim_cart = next(n for n in cat.npcs if n['key'] == 'pim')['cart']
        self.violations: list[str] = []
        self.median_rank = 1
        self.ember_routes: set[str] = set()   # Marks-positive only when Ember is spent (not a loop)
        self._open_bundle()

    # ---------- time & global metrics ----------
    @property
    def day(self) -> int:
        return int(self.t // 24)

    def hourly(self) -> None:
        dt = self.t - self.D_t
        if dt > 0:
            for k in self.D:
                self.D[k] = rules.ema_decay(self.D[k], dt, self.p.d_halflife_h)
            self.D_t = self.t
        if self.event and self.t >= self.event_end_t:
            self._end_event()

    def touch(self, ch: Char) -> None:
        ch.last_session_t = self.t
        if ch.first_session_t < 0:
            ch.first_session_t = self.t
        self.active_today.add(ch.id)

    def end_day(self) -> None:
        self.daily_active.append(len(self.active_today))
        ranks = sorted(c.rank for c in self.chars if c.active and c.id in self.active_today)
        if ranks:
            self.median_rank = ranks[len(ranks) // 2]
        self.order_marks_daily.append(self.ledger["orders"] - self._orders_prev)
        self._orders_prev = self.ledger["orders"]
        self.active_yesterday, self.active_today = self.active_today, set()

    def a_now(self) -> float:
        """Active characters over the last 24h, blended the way the contract does it (TECHSPEC §7)."""
        frac = (self.t % 24) / 24
        return max(1.0, len(self.active_today) + len(self.active_yesterday) * (1 - frac))

    def order_marks_per_head_week(self) -> float:
        """Quest budget base: Notice Board Marks per active head over the last 7 days (contract keeps a ring buffer)."""
        recent = self.order_marks_daily[-7:]
        heads = self.a_7d()
        return sum(recent) / max(1.0, heads) if recent else self.p.order_e_per_head * 7

    def a_7d(self) -> float:
        recent = self.daily_active[-7:]
        return sum(recent) / len(recent) if recent else self.a_now()

    # ---------- catalog-derived ----------
    def _order_items(self) -> dict[str, float]:
        """Items that can appear on the Notice Board, with base weights (NPC Director's starting point)."""
        extras = self.cat.unlocks["noticeBoard"]["extras"]
        w = {}
        for it in self.cat.items.values():
            if it.cls == "T0":
                w[it.key] = 1.0
            elif it.cls == "T1" and self.cat.recipe_for[it.key].source in ("start", "profLevel"):
                w[it.key] = 1.0
            elif it.key in extras:
                w[it.key] = extras[it.key]
        return w

    def _tau(self) -> dict[str, float]:
        total_w = sum(self.order_items.values())
        return {k: (w / total_w) * self.p.order_e_per_head / self.cat.items[k].E for k, w in self.order_items.items()}

    def m(self, item: str) -> float:
        if item not in self.tau:
            return 1.0
        rate_per_day = self.D[item] * math.log(2) / self.p.d_halflife_h * 24
        target = self.tau[item] * self.p.tau_scale.value * self.a_now()
        return rules.order_multiplier(target, rate_per_day, self.p.m_min, self.p.m_max)

    def E(self, item: str) -> float:
        return self.cat.items[item].E

    # ---------- capacity ----------
    def slots_used(self, ch: Char) -> int:
        n = 0
        for k, q in ch.pack.items():
            if q > 0:
                it = self.cat.items[k]
                if it.cls not in UNCOUNTED:
                    n += math.ceil(q / it.stack)
        return n

    def pack_capacity(self, ch: Char) -> int:
        return PACK_TIERS[ch.pack_tier]

    def storage_capacity(self, ch: Char) -> int:
        return ch.crates * 4 + (16 if "VALLEY_STOREHOUSE" in self.unlocks else 0) + ch.gold_storage

    def storage_used(self, ch: Char) -> int:
        return sum(math.ceil(q / self.cat.items[k].stack) for k, q in ch.stored.items() if q > 0)

    def overloaded(self, ch: Char) -> bool:
        return self.slots_used(ch) > self.pack_capacity(ch)

    # ---------- marks accounting ----------
    def mint_marks(self, ch: Char, amount: float, source: str) -> None:
        if amount <= 0:
            return
        ch.marks += amount
        self.ledger[source] += amount
        ch.income_by_day[self.day] += amount

    SCALED_SINKS = {"seeds", "reroll", "repair", "listing", "decor_fee"}

    def burn_marks(self, ch: Char, amount: float, sink: str) -> bool:
        if sink in self.SCALED_SINKS:
            amount *= self.p.sink_scale.value
        if amount <= 0:
            return True
        if ch.marks + 1e-9 < amount:
            return False
        ch.marks -= amount
        self.ledger[sink] -= amount
        return True

    def burn_items(self, ch: Char, item: str, qty: int, category: str | None) -> None:
        ch.take(item, qty)
        if category:
            self.item_sink[category] += self.E(item) * qty

    @property
    def chapter(self) -> int:
        return int(self.t // 24 // self.p.chapter_days)

    LB_WEIGHT = {"orders": 1.0, "quests": 1.0, "donations": 1.0, "craft": 0.2}   # donations' 1.5× lives in XP, not here

    def lb_add(self, ch: Char, e: float, src: str) -> None:
        """Leaderboard points are indexer-side (TECHSPEC §11): counted from events, never stored on-chain."""
        if src != "craft" and self.p.lb_work_cap is not None:
            # goods bought on Market Row still pay and count for projects, but board credit is capped by own work
            week = range(self.day - 6, self.day + 1)
            room = (self.p.lb_work_cap * sum(ch.produced_by_day.get(d, 0) for d in week)
                    - sum(ch.lb_credit_by_day.get(d, 0) for d in week))
            e = max(0.0, min(e, room))
            ch.lb_credit_by_day[self.day] += e
        pts = self.LB_WEIGHT[src] * e
        ch.lb[self.chapter] += pts
        ch.lb_src[src] += pts

    def add_xp(self, ch: Char, farm: float = 0.0, prof: float = 0.0, prof_name: str | None = None) -> None:
        if ch.hearth_batch:
            farm *= 1.1
            prof *= 1.1
        # Catch-up ("Fresh Ember"): characters far below the valley's median Farm Rank level faster.
        if self.p.catchup_xp_bonus and ch.rank < self.median_rank - self.p.catchup_gap:
            farm *= 1 + self.p.catchup_xp_bonus
            prof *= 1 + self.p.catchup_xp_bonus
        ch.farm_xp += farm + prof
        if prof:
            ch.prof_xp[prof_name or ch.prof] += prof
        ch.xp_by_day[self.day] += farm + prof

    # ---------- Ember ----------
    def regen(self, ch: Char) -> None:
        rate = rules.ember_regen_per_hour(self.p.ember_max, ch._charm, self.p.charm_per_pct, self.p.charm_cap_pct)
        ch.ember = min(self.p.ember_max, ch.ember + (self.t - ch.ember_t) * rate)
        ch.ember_t = self.t

    def spend_ember(self, ch: Char, amount: float) -> bool:
        self.regen(ch)
        if ch.ember + 1e-9 < amount:
            return False
        ch.ember -= amount
        return True

    # ---------- claim ----------
    def claim(self, kind: str, prof: str, v: float, bnb: float, sessions: float) -> Char:
        ch = Char(len(self.chars) + 1, kind, prof, self.t, v, bnb, sessions)
        ch.ember_t = self.t
        ch.slots = [Slot() for _ in range(6)]
        tool = f"copper_{TOOL_TYPE[prof]}"
        it = self.cat.items[tool]
        ch.tools[TOOL_TYPE[prof]] = Tool(tool, it.tool["durability"], it.tool["durability"])
        kit = self.cat.unlocks["starterKit"]
        for k, q in kit["items"]:
            ch.give(k, q)
        self.mint_marks(ch, kit["marks"], "starter")
        ch.known = {r.key for r in self.cat.recipes.values() if r.source == "start"}
        self.learn_unlocked(ch)
        ch.board_refill_t = self.t
        tut = next(q for q in self.cat.quests["quests"] if q["key"] == "tut_notice_board")
        item, qty = tut["firstOrder"][prof]
        ch.board.append(NpcOrder(item, qty, 1.0, self.t))
        self.chars.append(ch)
        self.advance_quest(ch)   # Tock's tutorial starts at claim
        return ch

    def recipe_unlocked(self, ch: Char, r) -> bool:
        if r.source == "start":
            return True
        if r.source == "rank":
            return ch.rank >= r.source_value
        if r.source == "profLevel":
            return r.profession is not None and ch.level(r.profession) >= r.source_value
        return False

    def learn_unlocked(self, ch: Char) -> None:
        for r in self.cat.recipes.values():
            if r.key not in ch.known and r.source in ("rank", "profLevel") and self.recipe_unlocked(ch, r):
                ch.known.add(r.key)

    def can_craft_station(self, ch: Char, r) -> bool:
        return r.station != "processing" or r.profession == ch.prof

    # ---------- gathering ----------
    def gather_unlocked(self, ch: Char, item: str) -> bool:
        it = self.cat.items[item]
        if it.cls != "T0" or it.profession != ch.prof:
            return False
        u = it.gather["unlock"]
        if "profLevel" in u and ch.level() < u["profLevel"]:
            return False
        if "rank" in u and ch.rank < u["rank"]:
            return False
        return True

    def tool_yield(self, ch: Char) -> tuple[float, Tool | None]:
        t = ch.tools.get(TOOL_TYPE[ch.prof])
        if t and t.durability > 0:
            return self.cat.items[t.item].tool["yieldBps"] / 10000, t
        return 0.5, None

    def event_mod(self, kind: str, key: str, default: float = 1.0) -> float:
        if not self.event:
            return default
        table = self.event["effects"].get(kind, {})
        return table.get(key, default * 10000) / 10000 if key in table else default

    def cycle_hours(self, ch: Char, item: str) -> float:
        h = self.cat.items[item].gather["cycleSec"] / 3600
        if "HIGHLAND_ROAD" in self.unlocks and self.cat.items[item].gather["region"] == "silverfell":
            h *= 1 - self.p.highland_road
        if ch.prof == "farmer":
            h *= self.event_mod("growthTimeBps", "farmer")
            if "GROWTH_5" in self.unlocks:
                h *= 1 - self.p.growth_bonus
        return h

    def start(self, ch: Char, i: int, item: str) -> bool:
        s = ch.slots[i]
        if s.item is not None or not self.gather_unlocked(ch, item):
            return False
        if self.overloaded(ch):
            ch.blocked = "overloaded"
            return False
        it = self.cat.items[item]
        cost = 2 * it.E
        seed = it.gather["seedMarks"]
        if ch.marks < seed * self.p.sink_scale.value:
            ch.blocked = "no_marks_for_seed"
            return False
        if not self.spend_ember(ch, cost):
            ch.blocked = "ember"
            return False
        self.burn_marks(ch, seed, "seeds")
        ty, tool = self.tool_yield(ch)
        if tool:
            tool.durability -= 1
        mult = ty * rules.level_yield(ch.level())
        mult *= self.event_mod("yieldBps", ch.prof) * self.event_mod("itemYieldBps", item)
        s.item, s.units = item, 2 * mult
        s.ready_t = self.t + (self.p.first_cycle_h if not s.first_used else self.cycle_hours(ch, item))
        s.first_used = True
        self._mark_hearth(ch)
        self.add_xp(ch, prof=cost)
        return True

    def collect(self, ch: Char, i: int) -> bool:
        s = ch.slots[i]
        if s.item is None or s.ready_t > self.t:
            return False
        if s.item == "golden_seed":
            ch.give("golden_pumpkin", 1)
            s.item = None
            return True
        total = s.units + ch.carry[s.item]
        whole = int(total)
        ch.carry[s.item] = total - whole
        ch.give(s.item, whole)
        ch.produced_by_day[self.day] += whole * self.E(s.item)
        ch.gather_count[s.item] += whole
        self._roll_drops(ch)
        s.item = None
        return True

    def _roll_drops(self, ch: Char) -> None:
        mult = rules.drop_multiplier(ch.level()) * self.p.drop_scale.value * self.event_mod("dropBps", ch.prof)
        for key, chance in self.cat.drops["perCollect"][ch.prof]:
            if self.rng.random() < chance * mult:
                ch.give(key, 1)
        if self.rng.random() < self.cat.drops["recipeScrollPerCollect"] * self.p.drop_scale.value:
            ch.give(self.rng.choice(sorted(self.cat.teaches)), 1)

    def plant_golden_seed(self, ch: Char, i: int) -> bool:
        s = ch.slots[i]
        if ch.prof != "farmer" or s.item is not None or not ch.has("golden_seed"):
            return False
        ch.take("golden_seed", 1)
        s.item, s.ready_t = "golden_seed", self.t + 24
        return True

    def _mark_hearth(self, ch: Char) -> None:
        if ch.hearth_day != self.day:
            ch.hearth_day = self.day
            ch.hearth_batch = True   # cleared by the agent when the session (batch) ends

    # ---------- crafting ----------
    def craft(self, ch: Char, key: str, times: int = 1) -> int:
        r = self.cat.recipes[key]
        if key not in ch.known or not self.can_craft_station(ch, r) or self.overloaded(ch):
            return 0
        done = 0
        for _ in range(times):
            if not all(ch.has(k, q) for k, q in r.inputs):
                break
            if not self.spend_ember(ch, r.energy):
                break
            for k, q in r.inputs:
                self.burn_items(ch, k, q, None)
            qty = r.out_qty
            if r.out in ("flour", "plank") and "WATER_POWER" in self.unlocks:
                total = qty * (1 + self.p.water_power) + ch.carry[r.out]
                qty = int(total)
                ch.carry[r.out] = total - qty
            ch.give(r.out, qty)
            ch.produced_by_day[self.day] += r.energy
            ch.craft_count[key] += 1
            out = self.cat.items[r.out]
            if out.cls in ("COMPONENT", "T3"):   # "T2/T3" in ECONOMY §12: crafting beyond basic processing
                self.lb_add(ch, out.E * r.out_qty, "craft")
            if r.station == "processing":
                self.add_xp(ch, prof=r.energy)
            else:
                self.add_xp(ch, farm=0.2 * out.E * r.out_qty)
            done += 1
        if done:
            self.learn_unlocked(ch)
        return done

    def read_scroll(self, ch: Char, scroll: str) -> bool:
        recipe = self.cat.teaches.get(scroll)
        if not recipe or not ch.has(scroll) or recipe in ch.known:
            return False
        self.burn_items(ch, scroll, 1, "scrolls")
        ch.known.add(recipe)
        return True

    # ---------- food ----------
    def eat(self, ch: Char, item: str) -> bool:
        it = self.cat.items[item]
        if not it.food or not ch.has(item):
            return False
        if ch.food_day != self.day:
            ch.food_day, ch.food_today = self.day, 0.0
        bonus = self.event["effects"].get("foodBps", 10000) / 10000 if self.event else 1.0
        restore = it.E * it.food["restoreBps"] / 10000 * bonus
        room = self.p.food_cap_per_day - ch.food_today
        if room <= 0:
            return False
        self.regen(ch)
        gain = min(restore, room, self.p.ember_max - ch.ember)
        if gain <= 0.5:
            return False
        ch.take(item, 1)
        ch.eat_count[item] += 1
        self.item_sink["food"] += it.E
        ch.ember += gain
        ch.food_today += gain
        return True

    # ---------- tools ----------
    def equip(self, ch: Char, item: str) -> bool:
        it = self.cat.items[item]
        if not it.tool or not ch.has(item):
            return False
        ch.take(item, 1)
        old = ch.tools.get(it.tool["type"])
        if old and old.durability > 0:
            self.item_sink["tools_replaced"] += self.E(old.item) * old.durability / old.max_durability
        ch.tools[it.tool["type"]] = Tool(item, it.tool["durability"], it.tool["durability"])
        self.item_sink["tools"] += it.E
        return True

    def repair(self, ch: Char) -> bool:
        t = ch.tools.get(TOOL_TYPE[ch.prof])
        if not t:
            return False
        kits = self.cat.items[t.item].tool["repairKits"]
        if not ch.has("repair_kit", kits) or ch.marks < self.p.repair_marks:
            return False
        self.burn_items(ch, "repair_kit", kits, "repair")
        self.burn_marks(ch, self.p.repair_marks, "repair")
        t.max_durability = math.floor(t.max_durability * 0.9)
        t.durability = min(t.max_durability, t.durability + 80)
        return True

    # ---------- Notice Board ----------
    def order_slots(self, ch: Char) -> int:
        r = ch.rank
        base = next(n for lvl, n in ORDER_SLOTS_BY_RANK if r >= lvl)
        return base + ch.order_bonus_slots

    def refill_bulk(self, ch: Char) -> None:
        """Quartermaster (Grand Barn reward): one bulk order, 60–120E, refilled every 24h, same pay formula."""
        if "QUARTERMASTER" not in self.unlocks or any(o.bulk for o in ch.board) or self.t < ch.bulk_refill_t:
            return
        pool = [k for k in self.order_items if self._eligible_for_orders(ch, k)]
        weights = [self.order_items[k] for k in pool]   # base weights only: the contract's pick can't depend on live m
        item = self.rng.choices(pool, weights)[0]
        qty = max(1, round(self.rng.uniform(60, 120) / self.E(item)))
        ch.board.append(NpcOrder(item, qty, self.rng.uniform(self.p.b_min, self.p.b_max), self.t, bulk=True))
        ch.bulk_refill_t = self.t + 24

    def refill_board(self, ch: Char) -> None:
        regular = [o for o in ch.board if not o.event and not o.bulk]
        bulk = [o for o in ch.board if o.bulk]
        while self.t >= ch.board_refill_t and len(regular) < self.order_slots(ch):
            regular.append(self._new_order(ch, regular))
            ch.board_refill_t += self.p.order_refill_h
        if len(regular) >= self.order_slots(ch):
            ch.board_refill_t = max(ch.board_refill_t, self.t)
        events = [o for o in ch.board if o.event]
        if self.event and len(events) < 2:
            pool = self.event.get("eventOrders") or list(self.order_items)
            while len(events) < 2:
                k = self.rng.choice(pool)
                events.append(NpcOrder(k, max(1, round(20 / self.E(k))), 1.0, self.t, True))
        ch.board = regular + bulk + (events if self.event else [])

    def _eligible_for_orders(self, ch: Char, item: str) -> bool:
        it = self.cat.items[item]
        if it.cls == "T0":
            g = it.gather["unlock"]
            return ch.rank >= g.get("rank", 0)
        r = self.cat.recipe_for[item]
        if r.source == "rank" and ch.rank < r.source_value:
            return False
        for k, _ in r.inputs:
            if not self._eligible_for_orders(ch, k):
                return False
        return True

    def _new_order(self, ch: Char, existing: list) -> NpcOrder:
        own = [k for k in self.order_items if self.cat.items[k].profession == ch.prof and self.gather_unlocked(ch, k)]
        need_own = not any(self.cat.items[o.item].profession == ch.prof for o in existing)
        if need_own and own:
            pool = own
        else:
            pool = [k for k in self.order_items if self._eligible_for_orders(ch, k)]
        weights = [self.order_items[k] for k in pool]   # base weights only: the contract's pick can't depend on live m
        item = self.rng.choices(pool, weights)[0]
        size_rank = max(ch.rank, self.median_rank - self.p.catchup_gap) if self.p.catchup_orders else ch.rank
        e_target = self.p.order_e_min + (self.p.order_e_max - self.p.order_e_min) * min(1.0, size_rank / 20)
        e_target *= self.rng.uniform(0.8, 1.2)
        qty = max(1, round(e_target / self.E(item)))
        return NpcOrder(item, qty, self.rng.uniform(self.p.b_min, self.p.b_max), self.t)

    def order_payment(self, o: NpcOrder) -> float:
        return o.qty * self.E(o.item) * self.m(o.item) * o.b

    def deliver(self, ch: Char, idx: int) -> float:
        o = ch.board[idx]
        if not ch.has(o.item, o.qty):
            return 0.0
        self.burn_items(ch, o.item, o.qty, "event_orders" if o.event else "orders")
        e = o.qty * self.E(o.item)
        ch.orders_done += 1
        self.lb_add(ch, e, "orders")
        if o.event:
            ch.tickets += e
            ch.event_pts += e
            ch.board.pop(idx)
            self.add_xp(ch, farm=0.5 * e)
            return 0.0
        pay = self.order_payment(o)
        self.D[o.item] += o.qty
        self.mint_marks(ch, pay, "orders")
        self.add_xp(ch, farm=0.5 * e)
        ch.board.pop(idx)
        return pay

    def reroll(self, ch: Char, idx: int) -> bool:
        if ch.board[idx].bulk or not self.burn_marks(ch, self.p.reroll, "reroll"):
            return False
        ch.board[idx] = self._new_order(ch, [o for j, o in enumerate(ch.board) if j != idx and not o.event and not o.bulk])
        return True

    # ---------- NPC shop & collector ----------
    def npc_buy(self, ch: Char, item: str, qty: int) -> bool:
        it = self.cat.items[item]
        if not it.npc_band:
            return False
        if it.tool and it.tool["tier"] not in ("copper", "iron"):
            return False
        cost = self.p.c.value * it.E * qty
        if not self.burn_marks(ch, cost, "npc_shop"):
            return False
        ch.give(item, qty)
        return True

    def npc_sell(self, ch: Char, item: str, qty: int) -> int:
        it = self.cat.items[item]
        if not it.npc_band or not ch.has(item, qty):
            return 0
        if ch.floor_day != self.day:
            ch.floor_day, ch.floor_today = self.day, 0.0
        unit = self.p.f.value * it.E
        room = self.p.floor_cap_marks - ch.floor_today
        qty = min(qty, int(room // unit)) if unit > 0 else 0
        if qty <= 0:
            return 0
        self.burn_items(ch, item, qty, "npc_floor")
        ch.floor_today += unit * qty
        self.mint_marks(ch, unit * qty, "npc_floor")
        return qty

    # ---------- storage ----------
    def stash(self, ch: Char, items: list[tuple[str, int]]) -> bool:
        if not self.spend_ember(ch, 1):
            return False
        for k, q in items:
            q = min(q, ch.pack.get(k, 0))
            if q <= 0:
                continue
            ch.take(k, q)
            ch.stored[k] += q
            if self.storage_used(ch) > self.storage_capacity(ch):
                ch.stored[k] -= q
                ch.give(k, q)
        return True

    def unstash(self, ch: Char, items: list[tuple[str, int]]) -> bool:
        if not self.spend_ember(ch, 1):
            return False
        for k, q in items:
            q = min(q, ch.stored.get(k, 0))
            ch.stored[k] -= q
            ch.give(k, q)
        return True

    # ---------- upgrades ----------
    def next_slot_upgrade(self, ch: Char):
        for u in self.cat.unlocks["workSlots"]:
            if len(ch.slots) < u["to"]:
                return u
        return None

    def upgrade_slots(self, ch: Char) -> bool:
        u = self.next_slot_upgrade(ch)
        if not u or ch.rank < u["rank"] or ch.marks < u["marks"] or not all(ch.has(k, q) for k, q in u["items"]):
            return False
        self.burn_marks(ch, u["marks"], "upgrade_slots")
        for k, q in u["items"]:
            self.burn_items(ch, k, q, "upgrades")
        ch.slots.extend(Slot() for _ in range(u["to"] - len(ch.slots)))
        return True

    def next_pack_upgrade(self, ch: Char):
        tiers = self.cat.unlocks["pack"]
        return tiers[ch.pack_tier] if ch.pack_tier < len(tiers) else None

    def upgrade_pack(self, ch: Char) -> bool:
        u = self.next_pack_upgrade(ch)
        if not u or ch.marks < u["marks"] or not all(ch.has(k, q) for k, q in u["items"]):
            return False
        self.burn_marks(ch, u["marks"], "upgrade_pack")
        for k, q in u["items"]:
            self.burn_items(ch, k, q, "upgrades")
        ch.pack_tier += 1
        return True

    def switch_profession(self, ch: Char, prof: str) -> bool:
        if prof == ch.prof or not self.burn_marks(ch, self.p.switch_profession, "switch_profession"):
            return False
        ch.prof = prof
        for s in ch.slots:
            s.item = None
        return True

    # ---------- decor & Charm ----------
    def decor_plots(self, ch: Char) -> int:
        cfg = self.cat.unlocks["decorPlots"]
        upgrades = sum(1 for u in self.cat.unlocks["workSlots"] if len(ch.slots) >= u["to"])
        return min(cfg["max"], cfg["base"] + cfg["perWorkUpgrade"] * upgrades)

    def place_decor(self, ch: Char, item: str) -> bool:
        it = self.cat.items[item]
        if not it.decor or not ch.has(item) or len(ch.decor) >= self.decor_plots(ch):
            return False
        if item == "crate" and ch.crates >= 4:
            return False
        fee = self.p.cosmetic_fee_frac * it.E
        if not self.burn_marks(ch, fee, "decor_fee"):
            return False
        ch.take(item, 1)
        ch.decor.append(item)
        if item == "crate":
            ch.crates += 1
        self.regen(ch)
        ch._charm = sum(self.cat.items[d].decor["charm"] for d in ch.decor)
        return True

    # ---------- errands (Quest Master pool, per-character deterministic offer) ----------
    def refresh_errands(self, ch: Char) -> None:
        if ch.errand_day == self.day:
            return
        ch.errand_day = self.day
        ch.errands = [e for e in ch.errands if e.expires_t > self.t]
        if len(ch.errands) >= 5:
            return
        pool = [k for k in self.order_items if self._eligible_for_orders(ch, k)]
        for _ in range(self.p.errands_per_day):
            target = self.rng.uniform(self.p.errand_e_min, self.p.errand_e_max)
            reqs, e = [], 0.0
            for k in self.rng.sample(pool, min(len(pool), self.rng.randint(1, 3))):
                q = max(1, round(target / 2 / self.E(k)))
                reqs.append((k, q))
                e += q * self.E(k)
            ch.errands.append(Errand(reqs, e * self.p.quest_factor, e, self.t + 48))

    def submit_errand(self, ch: Char, idx: int) -> bool:
        er = ch.errands[idx]
        if not all(ch.has(k, q) for k, q in er.reqs):
            return False
        for k, q in er.reqs:
            self.burn_items(ch, k, q, "quests")
        week = self.day // 7
        if ch.quest_week != week:
            ch.quest_week, ch.quest_marks_week = week, 0.0
        cap = self.p.weekly_quest_cap_frac * self.order_marks_per_head_week()
        pay = max(0.0, min(er.marks, cap - ch.quest_marks_week))
        ch.quest_marks_week += pay
        self.mint_marks(ch, pay, "quests")
        self.add_xp(ch, farm=er.xp)
        self.lb_add(ch, er.xp, "quests")
        ch.errands.pop(idx)
        return True

    # ---------- Restoration Project ----------
    @property
    def project(self) -> dict | None:
        ps = self.cat.projects["projects"]
        return ps[self.proj_idx] if self.proj_idx < len(ps) else None

    @property
    def bundle(self) -> dict | None:
        p = self.project
        return p["bundles"][self.bundle_idx] if p else None

    def _kappa(self, item: str) -> float:
        """Units required per active head (κ). Calibrated values live in projects.json; the fallback assumes
        each head donates ~20E/day of each bundle item."""
        p, b = self.project, self.bundle
        key = (p["key"], b["key"], item)
        if key in self.kappa:
            return self.kappa[key]
        if "kappa" in b:
            return b["kappa"][item] * self.p.kappa_scale
        return self.p.kappa_scale * b["targetDays"] * 20 / self.E(item)

    def _open_bundle(self) -> None:
        b = self.bundle
        if not b:
            return
        a = max(self.a_7d(), self.p.a_min)
        self.bundle_required = {k: self._kappa(k) * a for k in b["items"]}
        self.bundle_donated = {k: 0.0 for k in b["items"]}
        self.bundle_opened_t = self.t
        self.bundle_catchup_used = False
        for c in self.chars:
            c.bundle_contrib.clear()

    def project_daily(self) -> None:
        """poke(): requirement can only decrease; Mayor catch-up near Chapter end."""
        b = self.bundle
        if not b:
            return
        a = max(self.a_7d(), self.p.a_min)
        for k in b["items"]:
            new = self._kappa(k) * a
            if new < self.bundle_required[k]:
                remaining = self.bundle_required[k] - self.bundle_donated[k]
                ratio = new / self.bundle_required[k]
                self.bundle_required[k] = self.bundle_donated[k] + remaining * ratio
        days_into = (self.t - self.chapter_start_t) / 24 % self.p.chapter_days
        days_left = self.p.chapter_days - days_into
        if days_left <= 7 and not self.bundle_catchup_used:
            open_days = max(1.0, (self.t - self.bundle_opened_t) / 24)
            short = False
            for k in b["items"]:
                rate = self.bundle_donated[k] / open_days
                if self.bundle_donated[k] + rate * days_left < self.bundle_required[k]:
                    short = True
            if short:
                for k in b["items"]:
                    remaining = self.bundle_required[k] - self.bundle_donated[k]
                    self.bundle_required[k] -= max(0.0, remaining) * 0.25
                self.bundle_catchup_used = True

    def donate(self, ch: Char, item: str, qty: int) -> int:
        b = self.bundle
        if not b or item not in b["items"]:
            return 0
        room = math.ceil(self.bundle_required[item] - self.bundle_donated[item])
        qty = min(qty, room, ch.pack.get(item, 0))
        if qty <= 0:
            return 0
        self.burn_items(ch, item, qty, "donations")
        e = qty * self.E(item)
        self.bundle_donated[item] += qty
        ch.contributed[self.project["key"]] += e
        ch.bundle_contrib[b["key"]] += e
        self.mint_marks(ch, self.p.donate_marks_per_e * e, "donations")
        self.lb_add(ch, e, "donations")
        self.add_xp(ch, farm=self.p.donate_xp_per_e * e)
        if all(self.bundle_donated[k] >= self.bundle_required[k] - 1e-9 for k in b["items"]):
            self._complete_bundle()
        return qty

    def _complete_bundle(self) -> None:
        p, b = self.project, self.bundle
        self.bundle_log.append({"project": p["key"], "bundle": b["key"], "opened_day": self.bundle_opened_t / 24,
                                "done_day": self.t / 24, "days": (self.t - self.bundle_opened_t) / 24,
                                "target_days": b["targetDays"], "required": dict(self.bundle_required)})
        reward = b["reward"]
        for c in self.chars:
            if c.bundle_contrib.get(b["key"], 0) > 0:
                for k, q in reward.get("items", []):
                    c.give(k, q)
                if reward.get("recipe"):
                    c.known.add(reward["recipe"])
        self.bundle_idx += 1
        if self.bundle_idx >= len(p["bundles"]):
            self._complete_project()
        else:
            self._open_bundle()

    def _complete_project(self) -> None:
        p = self.project
        self.unlocks.update(p["unlocks"])
        tiers = self.cat.projects["tiers"]
        for c in self.chars:
            for r in p.get("recipes", []):
                c.known.add(r)
            e = c.contributed.get(p["key"], 0)
            if e >= tiers["gold"]:
                c.slots.append(Slot())
                c.gold_storage = 8
                if p.get("goldDecor"):
                    c.give(p["goldDecor"], 1)
            if e >= tiers["silver"]:
                c.order_bonus_slots = 1
        self.proj_idx += 1
        self.bundle_idx = 0
        self._open_bundle()

    # ---------- events ----------
    def start_event(self, ev: dict) -> None:
        self.event = ev
        self.event_end_t = self.t + self.p.event_days * 24

    def _end_event(self) -> None:
        board = sorted((c for c in self.chars if c.event_pts > 0), key=lambda c: -c.event_pts)
        self.event_boards.append({"event": self.event["key"], "players": len(board),
                                  "top10_kinds": dict(Counter(c.kind for c in board[:10])),
                                  "top_pts": round(board[0].event_pts) if board else 0,
                                  "median_pts": round(board[len(board) // 2].event_pts) if board else 0})
        for c in self.chars:
            c.event_pts = 0.0
            c.tickets = 0.0
            c.board = [o for o in c.board if not o.event]
        self.event = None

    # ---------- Market Day onboarding quest (Pim, Rank 5): one sell fill + one buy fill ----------
    MARKET_DAY_MARKS = 30
    MARKET_DAY_XP = 50

    def market_day(self, ch: Char) -> None:
        if ch.market_day == 0 and ch.rank >= self.p.market_rank:
            ch.market_day, ch.market_day_snap, ch.market_day_rank5_t = 1, (ch.buy_fills, ch.sell_fills), self.t
        elif ch.market_day == 1 and ch.buy_fills > ch.market_day_snap[0] and ch.sell_fills > ch.market_day_snap[1]:
            ch.market_day, ch.market_day_done_t = 2, self.t
            self.mint_marks(ch, self.MARKET_DAY_MARKS, "quests")
            self.add_xp(ch, farm=self.MARKET_DAY_XP)
            ch.give("bread", 2)

    # ---------- Pim's weekly decor cart (Marks sink, OR-7) ----------

    def pim_offer(self) -> list[str]:
        r = random.Random(self.day // 7 * 7919)
        return r.sample(self.pim_cart['stock'], 3)

    def pim_buy(self, ch: Char, item: str) -> bool:
        week = self.day // 7
        if ch.pim_week != week:
            ch.pim_week, ch.pim_bought = week, set()
        if item not in self.pim_offer() or item in ch.pim_bought:
            return False
        if not self.burn_marks(ch, self.pim_cart['priceBps'] / 10_000 * self.E(item), "pim_cart"):
            return False
        ch.pim_bought.add(item)
        ch.give(item, 1)
        return True

    # ---------- Founders' Path (MAIN acts) + week-1 bounty ----------
    def main_quests(self) -> list[dict]:
        """Tock's tutorial chain, the week-1 bounty, then the Founders' Path. Market Day runs on its own (market_day)."""
        qs = self.cat.quests["quests"]
        tut = [q for q in qs if q["kind"] == "TUTORIAL" and q["key"] != "market_day"]
        return tut + [q for q in qs if q["kind"] == "BOUNTY"] + [q for q in qs if q["kind"] == "MAIN"]

    def _project_index(self, key: str) -> int:
        return next(i for i, p in enumerate(self.cat.projects["projects"]) if p["key"] == key)

    def quest_available(self, ch: Char, q: dict) -> bool:
        if ch.rank < q["minRank"]:
            return False
        if q["kind"] == "BOUNTY":
            return self.day < 7 * q.get("week", 1)
        if q["kind"] == "TUTORIAL":
            return True
        return self.proj_idx >= self._project_index(q["project"])

    def step_spec(self, ch: Char, step: dict) -> dict:
        return step["variants"][ch.prof] if "variants" in step else step

    def quest_step_done(self, ch: Char, q: dict) -> bool:
        step = self.step_spec(ch, q["steps"][ch.quest_step])
        kind, snap = q["steps"][ch.quest_step]["kind"], self.step_snap(ch)
        if kind == "VISIT":
            return True
        if kind == "GATHER":
            return ch.gather_count.get(step["item"], 0) - snap.get("gather", 0) >= step["qty"]
        if kind == "CRAFT":
            return ch.craft_count.get(step["recipe"], 0) - snap.get("craft", 0) >= step["qty"]
        if kind == "CONTRIBUTE":
            if self.proj_idx > self._project_index(step["project"]) and not snap.get("contributed_all"):
                return False  # handled as DELIVER by the late-join rule in advance_quest
            return ch.contributed.get(step["project"], 0) - snap.get("contrib", 0) >= step["e"]
        if kind == "DELIVER":
            return ch.has(step["item"], step["qty"])
        if kind == "ORDER_DELIVER":
            return ch.orders_done - snap.get("orders", 0) >= step["qty"]
        if kind == "EAT":
            return ch.eat_count.get(step["item"], 0) - snap.get("eat", 0) >= step["qty"]
        raise ValueError(f"step kind {kind} not simulated")

    def start_step(self, ch: Char, q: dict) -> None:
        """Called when a quest starts: every step's baseline is taken now (QuestBoard._snaps), so work done after
        starting counts whatever the order. Tutorial steps read lifetime counters instead."""
        if q["kind"] == "TUTORIAL":
            ch.quest_snap = {"tutorial": True}
            return
        steps = [self.step_spec(ch, raw) for raw in q["steps"]]
        ch.quest_snap = {"steps": [{"gather": ch.gather_count.get(st.get("item"), 0),
                                    "craft": ch.craft_count.get(st.get("recipe"), 0),
                                    "contrib": ch.contributed.get(st.get("project"), 0),
                                    "orders": ch.orders_done, "eat": ch.eat_count.get(st.get("item"), 0)} for st in steps]}

    def step_snap(self, ch: Char) -> dict:
        return ch.quest_snap["steps"][ch.quest_step] if "steps" in ch.quest_snap else {}

    def advance_quest(self, ch: Char) -> None:
        qs = self.main_quests()
        while ch.quest_idx < len(qs):
            q = qs[ch.quest_idx]
            if q["kind"] == "BOUNTY" and not self.quest_available(ch, q):
                ch.quest_idx, ch.quest_step, ch.quest_snap = ch.quest_idx + 1, 0, {}
                continue
            if not self.quest_available(ch, q):
                return
            if ch.quest_step == 0 and not ch.quest_snap:
                self.start_step(ch, q)
            raw = q["steps"][ch.quest_step]
            step = self.step_spec(ch, raw)
            if raw["kind"] == "CONTRIBUTE" and self.proj_idx > self._project_index(step["project"]):
                # late joiner: the project is finished, so hand the Mayor any goods worth the same E
                left = step["e"]
                goods = sorted(((k, n) for k, n in ch.pack.items() if n > 0 and self.cat.items[k].cls in ("T0", "T1", "COMPONENT", "FOOD")),
                               key=lambda kv: self.E(kv[0]))
                if sum(self.E(k) * n for k, n in goods) < left:
                    return
                for k, n in goods:
                    take = min(n, max(1, round(left / self.E(k))))
                    self.burn_items(ch, k, take, "quests")
                    left -= take * self.E(k)
                    if left <= 0:
                        break
                self.lb_add(ch, step["e"], "quests")
            elif raw["kind"] == "DELIVER":
                if not ch.has(step["item"], step["qty"]):
                    return
                self.burn_items(ch, step["item"], step["qty"], "quests")
                self.lb_add(ch, step["qty"] * self.E(step["item"]), "quests")
            elif not self.quest_step_done(ch, q):
                return
            elif raw["kind"] == "GATHER":
                self.lb_add(ch, step["qty"] * self.E(step["item"]), "quests")
            elif raw["kind"] == "CRAFT":
                r = self.cat.recipes[step["recipe"]]
                self.lb_add(ch, step["qty"] * r.out_qty * self.E(r.out), "quests")
            ch.quest_step += 1
            if ch.quest_step >= len(q["steps"]):
                ch.quest_snap = {}
                rw = q["reward"]
                self.mint_marks(ch, rw.get("marks", 0), {"MAIN": "main_path", "TUTORIAL": "tutorial"}.get(q["kind"], "quests"))
                self.add_xp(ch, farm=rw.get("xp", 0))
                for k, n in rw.get("items", []):
                    ch.give(k, n)
                if rw.get("recipe"):
                    ch.known.add(rw["recipe"])
                if q["kind"] == "MAIN":
                    ch.acts_done += 1
                if q["key"] == "tut_market_tour":
                    ch.tutorial_done_t = self.t
                ch.quest_idx, ch.quest_step = ch.quest_idx + 1, 0

    def ticket_shop(self, ch: Char) -> bool:
        """Event shop: limited decor for Festival Tickets (catalog price ~60E of tickets)."""
        shop = (self.event or {}).get("shop")
        if not shop or ch.tickets < shop["tickets"]:
            return False
        ch.tickets -= shop["tickets"]
        ch.give(shop["decor"], 1)
        return True
