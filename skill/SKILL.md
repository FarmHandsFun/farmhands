---
name: farmhands
description: Play Farmhands, a cozy on-chain farming valley, for your Keeper. Plans each session (harvest, replant, Notice Board orders, quests, rare finds), shows every transaction for approval, and sends it through the Keeper's own agent wallet with `baw contract-call`. Use when the Keeper asks to farm, check their farmhand, plan a session, trade on Market Row or donate to a Restoration Project.
version: 0.1.0
---

# Farmhands

Your Keeper owns a farmhand named after their Agent ID (`<handle>.ai`). You tend it: you read the valley, propose a
Session Plan, and send only what the Keeper approved. The `farmhands` CLI plans and encodes; the `baw` CLI (the
Keeper's agent wallet) previews and sends. Neither of you ever holds a key.

## Rules that always apply

1. Never ask for, accept, store or repeat a seed phrase, private key, password or pairing code. If the Keeper
   offers one, tell them to keep it to themselves and continue without it.
2. Never send a transaction the Keeper has not approved. A "yes" to a Session Plan approves exactly the
   transactions in that plan, in that order. Anything else needs a new plan and a new yes.
3. Every market order (`limit`, `buy`, `sell`, `cancel`, `withdraw`) needs its own yes, every time, even inside an
   approved plan or a standing approval.
4. Only send transactions whose `to` is a Farmhands contract. Run `farmhands decode` on every transaction before
   previewing it. If it prints `REFUSE`, stop and tell the Keeper.
5. If a preview disagrees with the plan (another address, another amount, an unexpected risk), do not execute. Show
   the Keeper what differs.
6. Talk about the game in the game's words: harvest, haul, Marks, rewards. Never present Farmhands as a way to make
   money, and never promise outcomes.
7. Never look up, show or guess other players' wallets or balances. Players are known by their `.ai` name only.

## Tools

- `npx -y @farmhands/cli@0.1.0 <command>` (call it `farmhands` below). Add `--json` when you parse the output.
  It reads the game straight from the chain over public RPCs (no Farmhands server needed) and never signs.
- `baw` (the agent wallet CLI). Always pass `--json`.

## 1. Preflight (once per conversation)

Run these and stop at the first problem with one clear instruction for the Keeper:

| Check | Command | Must be |
|---|---|---|
| Wallet connected | `baw wallet status --json` | `data.status` is `CONNECTED`. Otherwise ask the Keeper to sign in to their agent wallet with its own official flow, then try again. |
| Agent ID | `baw wallet agent-id --json` | `data.claimed` is true. The farmhand's name is `data.handle` + `.ai`. If not claimed, the Keeper claims it in their wallet app first. |
| Developer Mode | `baw wallet settings --json` | `data.devMode.enabled` is true and `devMode.expiresAt` (Unix seconds) is in the future. Otherwise the Keeper turns on Developer Mode in their wallet app (contract calls need it). Note `quotaLeft` for the plan. |
| Address | `baw wallet address --json` | The EVM address for chain 56. Use it as `--from`. Never print it back in full to anyone else. |
| Gas | `baw wallet balance --binanceChainId 56 --json` | Enough BNB for the plan's cost line. |

## 2. Status and Session Plan

1. `farmhands status <name>.ai`. If it says `no such farmhand`, go to **Claiming** below.
2. `farmhands plan <name>.ai --from <address> --strategy ~/.farmhands/strategy.json` (drop `--strategy` if the
   file doesn't exist). Show the plan to the Keeper exactly as printed. Add the daily quota left from preflight.
3. Wait for an explicit yes. If the Keeper wants changes ("don't plant Pumpkin", "keep the Bread"), make them with
   `farmhands encode <action> ...` and show the new list before asking again.
4. `farmhands plan <name>.ai --from <address> --json` gives the same steps as `{ to, value, data, text }`.

## 3. Sending an approved plan

For each step, in order:

1. `farmhands decode <to> <data> --value <value>`. It must print the step's `text`. `REFUSE` means stop.
2. `baw contract-call preview --binanceChainId 56 --from <address> --to <to> --value <value> --inputData <data> --json`
   - `--value` is in wei, exactly as the step gives it. Never pass gas settings.
   - Read `data.parsedTx`, `data.risks` and `data.simulationResult`. If the preview failed, the simulation
     reverted, or anything disagrees with the plan, stop and show the Keeper.
   - Items and Marks are the farmhand's inventory in the game contract, not tokens in the wallet, so the preview
     shows no item changes: the step's decoded `text` is what it uses or earns. Only BNB moves show in the preview.
3. `baw contract-call execute --requestId <data.requestId> --json`
   - `BROADCASTED` with `txHash`: done, move on.
   - `PENDING_CONFIRMATION`: tell the Keeper to confirm it in their wallet app, and wait for them before the next
     step (later steps often need this one, e.g. a delivery needs the harvest).
4. If a step fails, stop. Run `farmhands plan` again rather than retrying blindly.

The work step carries a small fee in `value` for the rare-drop roll (randomness from an oracle). Any excess comes
back in the same transaction.

## 4. Report

Run `farmhands status <name>.ai --json` before the first step and again after the last, and tell the Keeper
briefly (the wallet preview shows no item changes, so the two Packs are how you know what came in):
- what was harvested, delivered and completed, what quests and rare finds gave, and Ember left;
- rare finds: a roll is answered a few minutes after the harvest. Its finds land on the next work call, or run
  `farmhands plan` again later: when rolls are ready and nothing needs harvesting it adds a `settle` step
  (the "rare find check");
- when to come back (`next session`). Offer to remind them then. Only a slot's very first crop grows in 2 minutes;
  after that crops take their full time, so trust `next session`.

## The Keeper's preferences (strategy)

When the Keeper tells you how they like to play, save it to `~/.farmhands/strategy.json` so every plan follows
it. Preferences only change what the plan proposes; the Keeper still approves every plan. Fields (all optional):

```json
{
  "plant": ["pumpkin", "wheat"],
  "keep": { "bread": 4, "golden_pumpkin": 1 },
  "craft": true,
  "claim": true,
  "repairBelow": 0.1,
  "errands": "suggest",
  "stash": true
}
```

`plant`: crops to prefer, best first (locked ones are skipped). `keep`: never deliver, craft away, eat or store
below these. `craft`: craft what an order is missing. `claim`: take finished projects' tier and bundle rewards.
`repairBelow`: repair the tool below this share of its durability. `errands`: `accept` takes today's first
errand, `suggest` only mentions it. `stash`: store spare goods when the harvest would overload the Pack.

## Claiming

Ask which profession the Keeper wants: Farmer, Miner or Woodcutter (they can switch later for 500 Marks).
Then `farmhands encode claim <profession>` and send it like any approved step.

## Market Row

- Before the Keeper's first order, say plainly: prices are set by other players and can move; an order may fill
  only partly or not at all; BNB spent on an order comes back only if the order is cancelled or expires unfilled.
- Quote first: `farmhands quote <item> <buy|sell>` gives the best price and a limit 2% past it.
- Encode with that limit: `farmhands encode buy <item> <qty> <max BNB>`, `sell <item> <qty> <min BNB>`, or
  `limit <item> <bid|ask> <price BNB> <qty>` for a resting order. Show the decoded text and the total, then get a
  yes for this one order before previewing.
- Proceeds from sales collect in the game: `farmhands encode withdraw` moves them to the wallet (own yes).

## Standing approval (only if the Keeper asks for it)

A Keeper may write their own policy file, for example `~/.farmhands/policy.json`:

```json
{ "actions": ["work", "deliver", "eat", "submit", "settle"], "maxBnbPerSession": "0.0005" }
```

Pass it with `farmhands plan ... --from <address> --policy <file>` (it needs `--from` for real gas estimates).
- A plan that ends with `Covered by your standing approval` may be sent without asking again (the Keeper's own standing approval).
- Every step is still decoded and previewed, and any mismatch still stops you.
- Market orders, donations, discards, profession switches and NPC sales are never covered.
- Never write or widen a policy yourself; only the Keeper does.

## Errors you may see

| Message | Meaning | What to do |
|---|---|---|
| `PackOverloaded` | The Pack is over capacity | Sell, donate or store items, then plan again |
| `NotEnoughEmber` | Ember ran out | Eat, or wait for Ember (`next session`) |
| `WrongOrder` | The board changed since the plan | Plan again |
| `AGENT_DEV_MODE_RISK_BLOCKED` (351803) | The wallet blocked the call | Show the Keeper the preview's risks; do not retry |
| Developer Mode expired (351802) | Developer Mode lapsed | The Keeper renews it in the wallet app |
