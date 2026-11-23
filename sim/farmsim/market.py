"""Price-time priority order book per item, settled in BNB (ECONOMY §10)."""
import bisect
import itertools
from dataclasses import dataclass

MAX_FILLS = 30
EXPIRY_H = 30 * 24
_ids = itertools.count(1)


@dataclass
class Order:
    id: int
    owner: object          # Char
    item: str
    is_bid: bool
    price: float           # BNB per unit
    qty: int
    t: float

    def key(self):
        return (-self.price, self.t, self.id) if self.is_bid else (self.price, self.t, self.id)


class Book:
    def __init__(self, item: str):
        self.item = item
        self.bids: list[Order] = []   # best first: price desc, then time
        self.asks: list[Order] = []   # best first: price asc, then time
        self.last_price: float | None = None

    def insert(self, o: Order) -> None:
        side = self.bids if o.is_bid else self.asks
        side.insert(bisect.bisect([x.key() for x in side], o.key()), o)

    def best_bid(self) -> float | None:
        return self.bids[0].price if self.bids else None

    def best_ask(self) -> float | None:
        return self.asks[0].price if self.asks else None

    def crossed(self) -> bool:
        return bool(self.bids and self.asks and self.bids[0].price >= self.asks[0].price)


class Market:
    """Escrow semantics: bids lock BNB, asks lock items. Fills pay the maker price (price improvement for taker)."""

    def __init__(self, fee: float):
        self.fee = fee
        self.books: dict[str, Book] = {}
        self.fees_collected = 0.0
        self.trades: list[tuple[float, str, float, int, float, float]] = []  # (t, item, price, qty, buyer_v, seller_v)

    def book(self, item: str) -> Book:
        b = self.books.get(item)
        if b is None:
            b = self.books[item] = Book(item)
        return b

    def open_orders(self, ch, item: str) -> int:
        b = self.book(item)
        return sum(1 for o in b.bids if o.owner is ch) + sum(1 for o in b.asks if o.owner is ch)

    def place(self, ch, item: str, is_bid: bool, price: float, qty: int, now: float, ioc: bool = False) -> int:
        """Returns quantity filled immediately. Remainder rests on the book unless ioc."""
        if qty <= 0 or price <= 0:
            return 0
        if is_bid:
            qty = min(qty, int(ch.bnb / price))
            if qty <= 0:
                return 0
            ch.bnb -= price * qty
        else:
            qty = min(qty, ch.pack.get(item, 0))
            if qty <= 0:
                return 0
            ch.take(item, qty)
        o = Order(next(_ids), ch, item, is_bid, price, qty, now)
        filled = self._match(o, now)
        if o.qty > 0:
            if ioc:
                self._refund(o)
            else:
                self.book(item).insert(o)
        return filled

    def _match(self, o: Order, now: float) -> int:
        b = self.book(o.item)
        opp = b.asks if o.is_bid else b.bids
        filled = fills = 0
        while o.qty > 0 and opp and fills < MAX_FILLS:
            m = opp[0]
            if not (m.price <= o.price if o.is_bid else m.price >= o.price):
                break
            if m.owner is o.owner:          # self-trade prevention: cancel own resting order
                self._refund(m)
                opp.pop(0)
                continue
            q = min(o.qty, m.qty)
            buyer, seller = (o.owner, m.owner) if o.is_bid else (m.owner, o.owner)
            proceeds = m.price * q
            fee = proceeds * self.fee
            seller.bnb += proceeds - fee
            seller.bnb_earned += proceeds - fee
            seller.sold[o.item] = seller.sold.get(o.item, 0) + q
            seller.sell_fills += 1
            buyer.buy_fills += 1
            self.fees_collected += fee
            buyer.give(o.item, q)
            buyer.sold[o.item] = buyer.sold.get(o.item, 0) - q   # net: flips don't count as income
            buyer.bnb_spent += proceeds
            if o.is_bid:
                buyer.bnb += (o.price - m.price) * q   # price improvement
            o.qty -= q
            m.qty -= q
            filled += q
            fills += 1
            b.last_price = m.price
            self.trades.append((now, o.item, m.price, q, buyer.v, seller.v))
            if m.qty == 0:
                opp.pop(0)
        return filled

    def _refund(self, o: Order) -> None:
        if o.is_bid:
            o.owner.bnb += o.price * o.qty
        else:
            o.owner.give(o.item, o.qty)
        o.qty = 0

    def cancel_owner(self, ch, item: str | None = None) -> None:
        for b in ([self.book(item)] if item else list(self.books.values())):
            for side in (b.bids, b.asks):
                mine = [o for o in side if o.owner is ch]
                for o in mine:
                    self._refund(o)
                side[:] = [o for o in side if o.owner is not ch]

    def expire_all(self, now: float) -> None:
        for b in self.books.values():
            for side in (b.bids, b.asks):
                old = [o for o in side if now - o.t > EXPIRY_H]
                for o in old:
                    self._refund(o)
                if old:
                    side[:] = [o for o in side if o.qty > 0]

    def escrow_items(self) -> dict[str, int]:
        return {k: sum(o.qty for o in b.asks) for k, b in self.books.items()}

    def escrow_bnb(self) -> float:
        return sum(o.price * o.qty for b in self.books.values() for o in b.bids)
