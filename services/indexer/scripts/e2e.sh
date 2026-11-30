#!/usr/bin/env bash
# End-to-end: fresh anvil -> deploy -> two Keepers play (first session, Rank 5, Market Row, an event, a Decree,
# a timelock op, a rare drop) -> Ponder indexes -> every API endpoint is checked. Run: npm run e2e
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$(cd ../.. && pwd)
C="$ROOT/packages/contracts"
RPC=http://127.0.0.1:8545
OWNER_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
LOG=$(mktemp -d)
cleanup() { kill "${PONDER_PID:-}" "${ANVIL_PID:-}" 2>/dev/null || true; }
trap cleanup EXIT

# free the ports (by port, not by name: a name match can hit unrelated processes)
for port in 8545 42069 8787; do lsof -ti tcp:$port | xargs kill 2>/dev/null || true; done
anvil --port 8545 > "$LOG/anvil.log" 2>&1 & ANVIL_PID=$!
until cast block-number --rpc-url $RPC >/dev/null 2>&1; do kill -0 $ANVIL_PID 2>/dev/null || { cat "$LOG/anvil.log"; exit 1; }; done
bump() { cast rpc evm_increaseTime "$1" --rpc-url $RPC >/dev/null; cast rpc evm_mine --rpc-url $RPC >/dev/null; }
seed() { (cd "$C" && forge script script/SeedLocal.s.sol --sig "run(uint8)" "$1" --rpc-url $RPC --broadcast >"$LOG/seed$1.log" 2>&1) || { tail -30 "$LOG/seed$1.log"; exit 1; }; }

echo "deploy";  (cd "$C" && forge script script/DeployLocal.s.sol --rpc-url $RPC --broadcast --private-key $OWNER_KEY >"$LOG/deploy.log" 2>&1) || { tail -30 "$LOG/deploy.log"; exit 1; }
echo "seed 1-5"; seed 1; bump 130; seed 2; seed 3; bump 61; seed 4; bump 65; seed 5
rm -rf "$C"/broadcast/*/31337 # local runs only: deploy records of real chains stay

# rare drop: answer wren's VRF request (id 1) with a word whose first roll finds a Golden Seed, then settle
DEP="$C/deployments/local.json"
addr() { python3 -c "import json;print(json.load(open('$DEP'))['$1'])"; }
ROUTER=$(addr RandomnessRouter); WRAPPER=$(cast call "$ROUTER" "wrapper()(address)" --rpc-url $RPC)
roll() { python3 -c "print(int('$(cast keccak "$(cast abi-encode 'f(uint256,uint256,uint256)' "$1" 0 0)")', 16) % 1000000)"; } # 256-bit: not bash math
W=1; until [ "$(roll $W)" -lt 5000 ]; do W=$((W + 1)); done
cast rpc anvil_impersonateAccount "$WRAPPER" --rpc-url $RPC >/dev/null
cast rpc anvil_setBalance "$WRAPPER" 0xDE0B6B3A7640000 --rpc-url $RPC >/dev/null
cast send "$ROUTER" "rawFulfillRandomWords(uint256,uint256[])" 1 "[$W]" --from "$WRAPPER" --unlocked --rpc-url $RPC >/dev/null
cast send "$(addr Drops)" "settle(uint32)" 1 --private-key $OWNER_KEY --rpc-url $RPC >/dev/null
echo "rare drop settled (word $W)"

echo "index"
rm -rf .ponder
npx ponder dev --disable-ui > "$LOG/ponder.log" 2>&1 & PONDER_PID=$!
# ponder dev keeps running after a failed build (it waits for file changes), so watch the log too
ponder_ok() { kill -0 $PONDER_PID 2>/dev/null && ! grep -q "Build failed\|ERROR" "$LOG/ponder.log"; }
until curl -sf http://127.0.0.1:42069/ready >/dev/null 2>&1; do ponder_ok || { tail -30 "$LOG/ponder.log"; exit 1; }; done
# wait until the indexer has caught up with the chain head
synced() {
  local head; head=$(cast block-number --rpc-url $RPC)
  until [ "$(curl -s http://127.0.0.1:42069/status | python3 -c "import json,sys;print(json.load(sys.stdin)['valley']['block']['number'])" 2>/dev/null || echo 0)" -ge "$head" ]; do
    ponder_ok || { tail -30 "$LOG/ponder.log"; exit 1; }
  done
}
synced
node scripts/e2e-check.mjs

# the CLI reads the chain only: the indexer goes down first, then whole sessions run through it
echo "cli sessions (indexer stopped)"
kill "$PONDER_PID"; wait "$PONDER_PID" 2>/dev/null || true
# npx leaves ponder's own server running under it: free the port, or the Mayor content server below can't bind it
lsof -ti tcp:42069 | xargs kill 2>/dev/null || true
while lsof -ti tcp:42069 >/dev/null 2>&1; do sleep 0.2; done
bump 86400
node scripts/e2e-cli.mjs

# launch day: the guardian pauses every player action, then Launch.s.sol reopens them and starts the Chapter clock
echo "pause and launch"
run_script() { (cd "$C" && DEPLOY_ENV=local PAUSED="${2:-false}" forge script "script/$1" --rpc-url $RPC --broadcast --private-key $OWNER_KEY >"$LOG/$1.log" 2>&1) || { tail -30 "$LOG/$1.log"; exit 1; }; }
all_paused() { for m in GameActions Workshop Board Shop Homestead ProjectBoard QuestBoard; do cast call "$(addr $m)" "paused()(bool)" --rpc-url $RPC; done; cast call "$(addr GameItems)" "newOrdersPaused()(bool)" --rpc-url $RPC; }
run_script SetPaused.s.sol true
[ "$(all_paused | sort -u)" = "true" ] || { echo "FAIL not everything paused"; exit 1; }
run_script SetPaused.s.sol true # a rerun skips what is already paused
run_script Launch.s.sol
[ "$(all_paused | sort -u)" = "false" ] || { echo "FAIL not everything resumed"; exit 1; }
[ "$(cast call "$(addr ProjectBoard)" "chapterStart()(uint40)" --rpc-url $RPC | cut -d' ' -f1)" != "0" ] || { echo "FAIL chapters not started"; exit 1; }
rm -rf "$C"/broadcast/*/31337 # local runs only: deploy records of real chains stay
echo "pause and launch ok"

# the Mayor's daily epoch against a stand-in model: one errand dropped by the validator, two created, the pool
# published and offered to players; a second run sends nothing twice
echo "mayor epoch"
MAYOR="$ROOT/services/mayor"
node "$MAYOR/test/mock-llm.mjs" 8787 > "$LOG/mock-llm.log" 2>&1 & MOCK_PID=$!
trap 'kill "${PONDER_PID:-}" "${ANVIL_PID:-}" "${MOCK_PID:-}" 2>/dev/null || true' EXIT
printf 0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba > "$LOG/mayor.key"; chmod 600 "$LOG/mayor.key" # anvil #5
epoch() { LLM_BASE_URL=http://127.0.0.1:8787 LLM_API_KEY=x LLM_MODEL=mock MAYOR_KEY_FILE="$LOG/mayor.key" MAYOR_DATA_DIR="$LOG/mayor" MAYOR_STATS_URL=http://127.0.0.1:8787/stats node "$MAYOR/src/epoch.ts" --env local; }
until curl -s http://127.0.0.1:8787 >/dev/null 2>&1; do kill -0 $MOCK_PID 2>/dev/null || { cat "$LOG/mock-llm.log"; exit 1; }; done
epoch | tee "$LOG/epoch1.log"
grep -q "can't make carrot_soup" "$LOG/epoch1.log" || { echo "FAIL the validator let a locked good through"; exit 1; }
[ "$(grep -c 'created quest' "$LOG/epoch1.log")" = 2 ] || { echo "FAIL expected two new errands"; exit 1; }
grep -q "published pool" "$LOG/epoch1.log" || { echo "FAIL no pool"; exit 1; }
grep -q "DROP_SCALE → 20000: more than ±10%" "$LOG/epoch1.log" || { echo "FAIL the decree validator let a big move through"; exit 1; }
grep -q "decree 0x.*: 2 parameter(s), 1 weight(s)" "$LOG/epoch1.log" || { echo "FAIL expected SINK_SCALE and medianRank, and one weight"; exit 1; }
# SHADOW mode: the proposals are on chain, nothing applied
DH=$(grep -o 'decree 0x[0-9a-f]*' "$LOG/epoch1.log" | cut -d' ' -f2)
cast logs --rpc-url $RPC --from-block 0 --address "$(addr EconomyConfig)" "ParamProposed(uint8 indexed,uint32,uint32,bytes32,bool)" | grep -q "${DH#0x}" || { echo "FAIL the decree's proposals aren't on chain under its hash"; exit 1; }
[ -f "$LOG/mayor/local/content/$DH.json" ] || { echo "FAIL the decree's text isn't published"; exit 1; }
[ "$(cast call "$(addr EconomyConfig)" "param(uint8)(uint32)" 3 --rpc-url $RPC | cut -d' ' -f1)" = 10000 ] || { echo "FAIL shadow mode applied SINK_SCALE"; exit 1; }
NEW=$(grep -o 'created quest [0-9]*' "$LOG/epoch1.log" | head -1 | grep -o '[0-9]*$')
HASH=$(cast call "$(addr QuestBook)" "quest(uint16)((uint8,uint8,uint8,uint16,uint16,uint32,uint64,uint16[2],uint16[2],uint16,uint16,uint32,uint40,bytes32))" "$NEW" --rpc-url $RPC | grep -o '0x[0-9a-f]\{64\}')
[ -f "$LOG/mayor/local/content/$HASH.json" ] || { echo "FAIL quest $NEW's content hash has no published text"; exit 1; }
IDS=$(grep -o 'created quest [0-9]*' "$LOG/epoch1.log" | grep -o '[0-9]*$' | paste -sd'|' -)
OFFERED=0; for c in 1 2 3 4 5 6 7 8; do cast call "$(addr QuestBook)" "offers(uint32)(uint16[2])" $c --rpc-url $RPC | grep -qE "\b($IDS)\b" && OFFERED=1; done
[ $OFFERED = 1 ] || { echo "FAIL no player was offered the Mayor's errands"; exit 1; }
epoch | tee "$LOG/epoch2.log"
! grep -q "created quest\|published pool\|decree 0x" "$LOG/epoch2.log" || { echo "FAIL the second run sent again"; exit 1; }
# a Monday with the Guard LIVE: the decree is applied inside the fences, the week's event and bounty land
cast send "$(addr EconomyConfig)" "setGuardMode(uint8)" 1 --private-key $OWNER_KEY --rpc-url $RPC >/dev/null
NOW=$(cast block latest -f timestamp --rpc-url $RPC); D=$((NOW / 86400)); TO=$(( (D + 1 + (4 - (D + 1) % 7 + 7) % 7) * 86400 + 600 ))
cast rpc evm_setNextBlockTimestamp $TO --rpc-url $RPC >/dev/null; cast rpc evm_mine --rpc-url $RPC >/dev/null
epoch | tee "$LOG/epoch3.log"
[ "$(cast call "$(addr EconomyConfig)" "param(uint8)(uint32)" 3 --rpc-url $RPC | cut -d' ' -f1)" = 10500 ] || { echo "FAIL LIVE mode did not apply SINK_SCALE"; exit 1; }
[ "$(cast call "$(addr EconomyConfig)" "param(uint8)(uint32)" 6 --rpc-url $RPC | cut -d' ' -f1)" = 4 ] || { echo "FAIL medianRank did not move 3 toward the measured 5"; exit 1; }
[ "$(cast call "$(addr EconomyConfig)" "orderWeight(uint16)(uint32)" 2 --rpc-url $RPC | cut -d' ' -f1)" = 10800 ] || { echo "FAIL the Wheat weight was not applied"; exit 1; }
grep -q "scheduled event 2" "$LOG/epoch3.log" || { echo "FAIL the week's event was not scheduled"; exit 1; }
grep -q "created bounty" "$LOG/epoch3.log" || { echo "FAIL no bounty"; exit 1; }
BOUNTY=$(grep -o 'created bounty [0-9]*' "$LOG/epoch3.log" | grep -o '[0-9]*$')
node "$ROOT/packages/sdk/src/cli.ts" plan wren.ai --env local | grep -q "bounty this week: .*($BOUNTY)" || { echo "FAIL the plan doesn't mention the bounty"; exit 1; }

# the CLI shows the Mayor's words only when they hash to what the chain recorded (a stand-in for /api/content)
node -e '
const http = require("http"), fs = require("fs");
http.createServer((q, r) => { const f = process.argv[1] + "/" + q.url.split("/").pop() + ".json";
  fs.existsSync(f) ? r.end(fs.readFileSync(f)) : (r.statusCode = 404, r.end()); }).listen(42069);' "$LOG/mayor/local/content" & CONTENT_PID=$!
until curl -s http://127.0.0.1:42069 >/dev/null 2>&1; do sleep 0.2; done
SAYS=$(node "$ROOT/packages/sdk/src/cli.ts" quest "$NEW" --env local)
echo "$SAYS" | grep -q "^Oven Morning" && echo "$SAYS" | grep -q 'Hesper: "' || { echo "FAIL the CLI doesn't show the Mayor's title and words: $SAYS"; kill $CONTENT_PID; exit 1; }
printf '{"kind":"errand","title":"Swapped"}' > "$LOG/mayor/local/content/$HASH.json"
node "$ROOT/packages/sdk/src/cli.ts" quest "$NEW" --env local | grep -q "Swapped" && { echo "FAIL the CLI trusted text that doesn't match the chain"; kill $CONTENT_PID; exit 1; }
kill $CONTENT_PID
echo "mayor epoch ok"
