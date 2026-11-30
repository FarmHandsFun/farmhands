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
- Items and Marks are each farmhand's inventory in `GameItems`, not wallet tokens (no ERC-1155 interface): they
  cannot be sent between wallets and have no approvals. They change only through game actions (`MINTER_ROLE`) and
  Market Row trades for BNB, and every change emits `InventoryChanged(by, from, to, item, amount)`. Granting
  `MINTER_ROLE` to a new game contract goes through the 48h timelock.

## Develop
```bash
./scripts/deps.sh        # fetch pinned dependencies into lib/ (each tag checked against its pinned commit)
forge build --sizes
forge test               # unit, fuzz (10k runs; 20k in CI), stateful invariants
FOUNDRY_DYNAMIC_TEST_LINKING=false halmos --contract GameItemsHalmos
slither . --fail-high    # settings in slither.config.json
node scripts/storage-layout.mjs check   # upgrades may only append state; `write` after a reviewed change
```

## Slither: triaged detectors
CI fails on any high finding except these three, each read line by line in the pre-mainnet audits:

| Detector | Why it is not a bug here |
|---|---|
| `weak-prng` | Notice Board orders, errand offers and Pim's cart use hash-based picks on purpose: guessing them only tells a Keeper which order comes next. Rare drops use VRF. |
| `uninitialized-state` | `ItemRegistry._drops` and `Drops._pending` are mappings that start empty and are filled by their own functions. |
| `arbitrary-send-eth` | `Drops.onCollect` refunds unspent BNB to the Keeper who sent it, last, behind `nonReentrant`. |
