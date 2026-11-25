#!/usr/bin/env bash
# A whole local valley for web work: anvil, the contracts, two seeded Keepers, a crowd of farmhands playing real
# sessions, a Mayor epoch (stand-in model), and the indexer API on :42069. Ctrl-C stops everything.
#
#   bash scripts/dev-valley.sh [crowd size]
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
C="$ROOT/packages/contracts"
RPC=http://127.0.0.1:8545
OWNER_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
LOG="$ROOT/.dev-valley"
mkdir -p "$LOG"
cleanup() { kill "${PONDER_PID:-}" "${ANVIL_PID:-}" "${MOCK_PID:-}" 2>/dev/null || true; }
trap cleanup EXIT
for port in 8545 42069 8787; do lsof -ti tcp:$port | xargs kill 2>/dev/null || true; done

anvil --port 8545 > "$LOG/anvil.log" 2>&1 & ANVIL_PID=$!
until cast block-number --rpc-url $RPC >/dev/null 2>&1; do sleep 0.2; done
bump() { cast rpc evm_increaseTime "$1" --rpc-url $RPC >/dev/null; cast rpc evm_mine --rpc-url $RPC >/dev/null; }
seed() { (cd "$C" && forge script script/SeedLocal.s.sol --sig "run(uint8)" "$1" --rpc-url $RPC --broadcast >"$LOG/seed$1.log" 2>&1); }

echo "deploy"; (cd "$C" && forge script script/DeployLocal.s.sol --rpc-url $RPC --broadcast --private-key $OWNER_KEY >"$LOG/deploy.log" 2>&1)
echo "seed";  seed 1; bump 130; seed 2; seed 3; bump 61; seed 4; bump 65; seed 5
rm -rf "$C"/broadcast/*/31337
echo "crowd"; node "$ROOT/services/indexer/scripts/crowd.mjs" "${1:-48}" 3
echo "market"; node "$ROOT/services/indexer/scripts/market.mjs" 14

echo "mayor"
rm -rf "$LOG/mayor" # a fresh chain needs a fresh epoch: an old day's file would make the Mayor skip today
node "$ROOT/services/mayor/test/mock-llm.mjs" 8787 > "$LOG/mock-llm.log" 2>&1 & MOCK_PID=$!
until curl -s http://127.0.0.1:8787 >/dev/null 2>&1; do sleep 0.2; done
printf 0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba > "$LOG/mayor.key"; chmod 600 "$LOG/mayor.key"
LLM_BASE_URL=http://127.0.0.1:8787 LLM_API_KEY=x LLM_MODEL=mock MAYOR_KEY_FILE="$LOG/mayor.key" MAYOR_DATA_DIR="$LOG/mayor" \
  MAYOR_STATS_URL=http://127.0.0.1:8787/stats node "$ROOT/services/mayor/src/epoch.ts" --env local | tail -3
kill $MOCK_PID

echo "indexer on http://127.0.0.1:42069 (Ctrl-C stops the valley)"
cd "$ROOT/services/indexer" && rm -rf .ponder
MAYOR_CONTENT_DIR="$LOG/mayor/local/content" npx ponder dev --disable-ui > "$LOG/ponder.log" 2>&1 & PONDER_PID=$!
wait $PONDER_PID
