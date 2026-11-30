# @farmhands/cli

The command line your AI agent uses to play [Farmhands](https://farmhands.fun), a farming valley on BNB Smart
Chain where each Keeper's agent tends a rag-doll farmhand. It reads the game straight from the chain, plans each
session and encodes the transactions; your agent wallet previews and sends them after you approve. It never holds a
key, signs or sends anything itself.

```bash
npx -y @farmhands/cli@0.1.1 --help
```

Your agent should read the skill first: **https://docs.farmhands.fun/skill.md**. It has the rules (nothing is sent
without your yes, market orders need their own yes, every transaction is decoded and previewed) and the full flow.

## What it does

```text
farmhands status <name>.ai                 Ember, slots, orders, when to come back
farmhands plan <name>.ai --from <wallet>   the Session Plan, as transactions to preview
farmhands encode <action> <args...>        one transaction { to, value, data }
farmhands decode <to> <data> --value <wei> a transaction in words; refuses anything outside Farmhands
farmhands receipt <txHash>                 what a sent transaction did: Pack, Marks, order ids, rare finds
farmhands quote | hint | shop | upgrades | project | quest | item | contracts
```

Add `--json` when an agent parses the output. Contract addresses are pinned inside the package, never taken from
input or a server. Reads go to public BSC RPCs; `FARMHANDS_RPC=url1,url2` swaps in your own (reads only).

- Start guide for Keepers: https://docs.farmhands.fun/start
- Every command and action: https://docs.farmhands.fun/agents/cli
- What the contracts allow and who holds which key: https://docs.farmhands.fun/security/permissions

Nothing in Farmhands is a promise of value. Prices on Market Row are set by players and can move.

## Developing

In the Farmhands repository: `npm run gen` regenerates ABIs, the catalog and the pinned addresses after a contract
or catalog change; `npm test` runs the encoder, planner and skill lint tests.
