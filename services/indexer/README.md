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
npm run abis   # after any contract change: copies ABIs from packages/contracts/out
npm run dev
```

## Run on a network

| Env | Meaning |
|---|---|
| `DEPLOYMENT` | `packages/contracts/deployments/<chainId>.json` (addresses + start block) |
| `PONDER_RPC_URL` | one or more comma-separated RPC URLs (two providers for failover) |
| `DATABASE_URL` | Postgres; without it Ponder uses PGlite |
| `DATABASE_SCHEMA` | one schema per instance (`staging`, `mainnet`) |

`npm run start -- --schema mainnet`. Uptime Kuma watches `/ready` (Ponder built-in).

## API

`/api/farmhand/:name` · `/api/leaderboard/:type` (`chapter`, `alltime`, `profession`, `restoration`, `event`, `charm`) ·
`/api/market/:item` · `/api/supply` · `/api/timelock` · `/api/chronicle` · `/api/decrees` · `/api/projects` · `/meta/:id.json`

No endpoint returns an address or a BNB balance (red line #9); Keepers are found by their `.ai` name only.
