# @farmhands/indexer

Ponder indexer and public read API for Farmhands (TECHSPEC §12). One instance per network.

## Run locally (anvil)

```bash
# 1. chain + contracts
anvil &
cd packages/contracts
forge script script/DeployLocal.s.sol --rpc-url http://127.0.0.1:8545 --broadcast \
  --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
# optional: two Keepers play a first session
forge script script/SeedLocal.s.sol --sig "run(uint8)" 1 --rpc-url http://127.0.0.1:8545 --broadcast
cast rpc evm_increaseTime 130 && cast rpc evm_mine
forge script script/SeedLocal.s.sol --sig "run(uint8)" 2 --rpc-url http://127.0.0.1:8545 --broadcast

# 2. indexer (PGlite, port 42069)
cd services/indexer
npm run gen --workspace @farmhands/cli   # after any contract change: ABIs come from packages/sdk
npm run dev
```

## End-to-end test

`npm run e2e` starts a fresh anvil, deploys, plays two Keepers through a first session, Rank 5, Market Row both ways,
a Harvest Moon Fair event order, a shadow Decree, a timelock op and a VRF rare drop, then indexes it all and checks
every endpoint (`scripts/e2e-check.mjs`), including that no response ever carries an address.

## Run on a network

| Env | Meaning |
|---|---|
| `DEPLOYMENT` | `packages/contracts/deployments/<env>.json` (addresses + start block) |
| `PONDER_RPC_URL` | one or more comma-separated RPC URLs (two providers for failover) |
| `DATABASE_URL` | Postgres; without it Ponder uses PGlite |
| `DATABASE_SCHEMA` | one schema per instance (`staging`, `mainnet`) |

`npm run start -- --schema mainnet`. Uptime Kuma watches `/ready` (Ponder built-in).

## API

- Keepers: `/api/farmhand/:name`, `/ready`, `/plan-context`, `/activity` · `/api/neighborhood/:id`
- Boards: `/api/leaderboard/:type` (`chapter`, `alltime`, `profession`, `restoration`, `event`, `charm`)
- Market: `/api/market/:item`, `/api/market/:item/candles`
- Valley: `/api/projects`, `/api/chronicle`, `/api/decrees`, `/api/stats/daily`
- Transparency (layer C): `/api/supply`, `/api/timelock`, `/api/governance` (role holders, upgrades, pauses, Guard
  switches), `/api/mayor` (the AI's quests, errand pools and decrees)
- `/meta/:id.json` (ERC-1155 metadata), `/ready` and `/status` (Ponder built-ins)

Every event the contracts emit is indexed except `GameItems.Withdrawn` (BNB, red line #9), `Homestead.Stored`
(same data as `GameItems.Stashed`) and slot/tool events (`Started` is only used for activity; slots, tools and
board orders are read live from the chain in `/ready` and `/plan-context`).

No endpoint returns an address or a BNB balance (red line #9); Keepers are found by their `.ai` name only.

## Dependency audit (2026-11-24)

`npm audit` lists advisories in Ponder's dependencies. `@hono/node-server` (the HTTP server) is pinned to 1.19.18
through a root `overrides`, which fixes its high-severity path bypasses. The rest do not reach this service:
GraphQL is never mounted (graphql-yoga, graphql-tools), SQL identifiers are static and user input only flows as
parameters (drizzle-orm < 0.45.2), zod only validates our own ABIs, and vite/glob/minimatch run at dev time only.
The remaining moderate `@hono/node-server` advisory concerns `serveStatic`, which this API does not use; its fix
needs 2.x, which Ponder 0.18 does not support. Re-check on every Ponder upgrade.
