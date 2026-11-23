import random

import pytest

from farmsim import rules
from farmsim.catalog import load
from farmsim.game import Game
from farmsim.market import Market
from farmsim.params import Bounded, Params


@pytest.fixture(scope="module")
def cat():
    return load()


def test_energy_content_matches_economy_doc(cat):
    assert cat.items["flour"].E == 10
    assert cat.items["bread"].E == 21                 # ECONOMY §3: Bread costs 21E
    assert cat.items["copper_ingot"].E == 14
    assert cat.items["nails"].E == pytest.approx(3.4)  # fractional: contracts must store E in milli-units
    assert cat.items["ruby"].E == pytest.approx(5 / 0.0033)


def test_food_never_restores_more_than_its_energy(cat):
    for it in cat.items.values():
        if it.food:
            assert it.food["restoreBps"] < 10000


def test_no_arbitrage_invariant_holds_at_every_bound():
    p = Params()
    for c in (p.c.lo, p.c.hi):
        assert c >= p.m_max * p.b_max + 0.2 - 1e-9


def test_every_order_route_loses_marks_without_ember(cat):
    """NPC buy → deliver can never profit: payment ≤ m_max·b_max·E < c·E."""
    p = Params()
    for it in cat.items.values():
        if it.npc_band:
            assert p.m_max * p.b_max * it.E < p.c.lo * it.E


def test_levels():
    assert rules.prof_level(0) == 1
    assert rules.prof_level(196) == 4 and rules.prof_level(197) == 5   # XP(5) = 6.7 × 5^2.1 ≈ 196.7
    assert rules.farm_rank(10 * 5 ** 2.1) == 5
    assert rules.level_yield(10) == pytest.approx(1.316, abs=1e-3)


def test_bounded_step_respects_bounds_and_step():
    b = Bounded(2.0, 2.0, 2.5)
    assert b.step(10) == pytest.approx(2.2)
    assert b.step(0) == pytest.approx(2.0)


def test_order_multiplier_clamps():
    assert rules.order_multiplier(100, 1, 0.6, 1.5) == 1.5
    assert rules.order_multiplier(1, 100, 0.6, 1.5) == 0.6
    assert rules.order_multiplier(4, 1, 0.1, 9) == pytest.approx(2.0)


class _Ch:
    def __init__(self, bnb=10.0):
        self.bnb, self.pack, self.v = bnb, {}, 1e-5
        self.bnb_earned = self.bnb_spent = 0.0
        self.sold = {}
        self.buy_fills = self.sell_fills = 0

    def give(self, k, q):
        self.pack[k] = self.pack.get(k, 0) + q

    def take(self, k, q):
        assert self.pack.get(k, 0) >= q
        self.pack[k] -= q


def test_market_invariants_under_random_flow():
    rng = random.Random(3)
    m = Market(0.025)
    chars = [_Ch() for _ in range(20)]
    for c in chars:
        c.give("ore", 1000)
    start_bnb = sum(c.bnb for c in chars)
    for t in range(5000):
        c = rng.choice(chars)
        price = round(rng.uniform(0.5, 1.5), 3)
        m.place(c, "ore", rng.random() < 0.5, price, rng.randint(1, 30), t, ioc=rng.random() < 0.3)
        b = m.book("ore")
        assert not b.crossed()
        assert [o.price for o in b.bids] == sorted((o.price for o in b.bids), reverse=True)
        assert [o.price for o in b.asks] == sorted(o.price for o in b.asks)
    held = sum(c.bnb for c in chars) + m.escrow_bnb() + m.fees_collected
    assert held == pytest.approx(start_bnb)
    items = sum(c.pack.get("ore", 0) for c in chars) + m.escrow_items().get("ore", 0)
    assert items == 20 * 1000


def test_cancel_and_expiry_refund_exactly():
    m = Market(0.025)
    a = _Ch()
    a.give("ore", 10)
    m.place(a, "ore", False, 1.0, 10, 0)
    m.place(a, "ore", True, 0.5, 4, 0)
    m.cancel_owner(a)
    assert a.pack["ore"] == 10 and a.bnb == pytest.approx(10.0)


def test_marks_ledger_balances_after_actions(cat):
    g = Game(cat, Params(), seed=2)
    ch = g.claim("casual", "miner", 1e-5, 0.1, 2)
    g.t = 1
    for i in range(6):
        g.start(ch, i, "stone")
    g.t = 30
    for i in range(6):
        g.collect(ch, i)
    g.npc_sell(ch, "stone", 5)
    assert sum(g.ledger.values()) == pytest.approx(ch.marks)


def test_farmer_with_zero_marks_can_still_plant_wheat(cat):
    g = Game(cat, Params(), seed=2)
    ch = g.claim("casual", "farmer", 1e-5, 0.1, 2)
    ch.marks = 0
    g.ledger.clear()
    assert g.start(ch, 0, "wheat")


@pytest.mark.parametrize("prof,base,recipe", [("farmer", "wheat", "flour"), ("miner", "stone", "cut_stone"),
                                              ("woodcutter", "wood", "plank")])
def test_tutorial_fits_in_the_first_session(cat, prof, base, recipe):
    """Tock's chain: harvest, first order, craft, eat, visit — all inside session 1 (first cycle is 2 minutes)."""
    g = Game(cat, Params(), 1)
    ch = g.claim("casual", prof, 2e-5, 0.02, 1)
    for i in range(len(ch.slots)):
        g.start(ch, i, base)
    g.t += g.p.first_cycle_h
    for i in range(len(ch.slots)):
        g.collect(ch, i)
    g.deliver(ch, 0)                    # Tock's fixed first order: 2 of the starter T0
    g.craft(ch, recipe)
    g.eat(ch, "bread")
    g.advance_quest(ch)
    assert ch.tutorial_done_t == g.t


def test_bought_goods_never_score_beyond_own_work(cat):
    g = Game(cat, Params(), 1)
    ch = g.claim("collector", "farmer", 2e-5, 10, 1)
    g.lb_add(ch, 500, "donations")      # nothing produced yet: goods bought on Market Row earn no board credit
    assert ch.lb[0] == 0
    ch.produced_by_day[0] = 100
    g.lb_add(ch, 500, "orders")
    assert ch.lb[0] == pytest.approx(100)
