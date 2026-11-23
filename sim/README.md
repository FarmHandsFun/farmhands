# farmsim

Agent-based economy simulation for Farmhands. It reads the same catalog the contracts will use
(`packages/catalog/*.json`) and implements the rules in `docs/ECONOMY.md` action by action, the way the
contracts will (`farmsim/game.py` mirrors `TECHSPEC.md` §5–§11).

```bash
uv sync
uv run pytest -q                                              # unit + invariant tests
uv run python -m farmsim run --scenario base --players 1000 --days 90
uv run python -m farmsim suite --players 1000 --days 90 --seeds 2   # all scenarios, parallel
uv run python -m farmsim calibrate --players 1000 --days 120        # writes κ into projects.json
uv run python -m farmsim scale --sizes 100 1000 10000 --days 60
```

Results land in `results/*.json` (checks, faucet/sink breakdown, daily series).

## What is modelled
- Every Marks mint and burn goes through a ledger. Total supply is checked against it every day.
- Ember with lazy regen and Charm bonus. Food capped at +45/day, restoring 0.7×E.
- Slots with energy `2×E`, yield `2×tool×level` and fractional carry. Durability is snapshotted at
  START. The first cycle per slot is 2 minutes.
- Notice Board per character (5 slots, 4.8h refill, at least one own-profession item), dynamic `m_i`
  from EMA deliveries vs `τ_i × A`, and +2 event slots that pay Festival Tickets.
- NPC ceiling/floor with a 50 Marks/day floor cap. The arbitrage invariant is checked by the exploiter
  agent on every order it sees.
- Errands with a weekly per-character Marks budget at 25% of the actual board faucet per head.
- Restoration bundles with `κ × max(A_7d, 10)`, decrease-only requirements, catch-up, bundle rewards,
  contributor tiers and permanent unlocks (Storehouse, +5% growth, Quartermaster, water power).
- A CLOB per item in BNB: price-time priority, partial fills, IOC, self-trade prevention,
  price improvement, 2.5% fee, 30-day expiry and a 30-fill cap.
- Pack slots with stack sizes, overload blocking work, storage, and upgrades for Pack and slots.
- Tools tier ladder with repair kits and −10% max durability per repair. Rare drops, Recipe Scrolls,
  Golden Seed, gem tools.
- Economy Guard stand-in that only sees aggregates and moves bounded params ±10%/epoch. In
  `adversarial` mode it pushes every param to its limits.

## Player model
Each Keeper has a time value `v` (BNB they would pay to save 1 Ember of work, lognormal). Market
decisions compare prices with the NPC band in their own E-units, so the ceiling and floor bound
behaviour without any hard-coded prices. Policies: optimizer, casual, collector, contributor and
exploiter (`farmsim/agents.py`).

## Known limits
- Agents follow heuristics, not the real LLM agents players will run. κ and the Guard react to live
  data on mainnet, and the decrease-only and catch-up rules are the safety net if behaviour differs.
- BNB prices are only meaningful relative to `v`. Absolute volume numbers are illustrative.
- Runtime is about 0.5 s per 1,000 player-days. 100k players × 90 days takes about 2 hours per run.
  Per-head rules make the economy scale-invariant, and the `scale` command checks that directly up
  to 10k.
