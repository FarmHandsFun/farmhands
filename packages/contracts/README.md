# Farmhands contracts

Solidity contracts for Farmhands on BNB Chain, built with Foundry.

| Contract | Upgradeable | Purpose |
|---|---|---|
| `ItemRegistry` | No (append-only) | Item catalog. Items can be added, never edited or removed. |
| `GameItems` | No | All items, Marks, Pack accounting, storage, and Market Row (on-chain order book with escrow). |

More contracts (`CharacterRegistry`, `EconomyConfig`, `GameActions`, `QuestBoard`, `ProjectBoard`, `RandomnessRouter`) are in progress.

## Owner powers (`GameItems`)
- `FEE_ADMIN_ROLE` (timelock): set the market fee, never above the immutable 2.5% cap, and the fee recipient.
- `GUARDIAN_ROLE`: pause **new** orders in an emergency. `cancel` and `withdraw` always work.
- `MINTER_ROLE` (game contracts): mint and burn items for game actions. Cannot touch market escrow.
- Item transfers and approvals are disabled for everyone. Items move only through game actions and the market.

## Develop
```bash
./scripts/deps.sh        # fetch pinned dependencies into lib/
forge build --sizes
forge test               # unit, fuzz (10k runs), stateful invariants
forge coverage --ir-minimum --report summary
slither . --filter-paths "lib|test"
```
