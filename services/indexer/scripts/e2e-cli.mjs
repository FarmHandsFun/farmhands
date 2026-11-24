// The CLI end to end against the local chain and indexer: plan a session for wren, read every transaction back,
// send them as wren (standing in for `baw contract-call execute`), then check the chain did what the plan said.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const RPC = "http://127.0.0.1:8545";
const API = "http://127.0.0.1:42069";
const WREN_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"; // anvil #1
const cli = join(import.meta.dirname, "../../../packages/sdk/src/cli.ts");
const farmhands = (...a) => execFileSync("node", [cli, ...a, "--env", "local"], { encoding: "utf8" });
const cast = (...a) => execFileSync("cast", a, { encoding: "utf8" }).trim();
const wren = cast("wallet", "address", WREN_KEY);

let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
};
const get = async (path) => (await fetch(API + path)).json();
const synced = async () => {
  const head = Number(cast("block-number", "--rpc-url", RPC));
  while ((await get("/status")).valley.block.number < head) await new Promise((r) => setTimeout(r, 200));
};

// one session = plan, read every step back, send it; returns the plan
async function session(label) {
  const plan = JSON.parse(farmhands("plan", "wren.ai", "--from", wren, "--json"));
  console.log(`\n${label}\n${farmhands("plan", "wren.ai", "--from", wren)}`);
  check(plan.steps.every((s) => s.chainId === 31337), "every step is for the local chain");
  for (const s of plan.steps) {
    const text = farmhands("decode", s.to, s.data, "--value", s.value).trim();
    check(text.endsWith(s.text), `decodes: ${text.slice(0, 110)}`);
    cast("send", s.to, s.data, "--value", s.value, "--private-key", WREN_KEY, "--rpc-url", RPC);
  }
  await synced();
  return plan;
}
const day = async () => {
  cast("rpc", "evm_increaseTime", "86400", "--rpc-url", RPC);
  cast("rpc", "evm_mine", "--rpc-url", RPC);
  await synced();
};

const first = await session("session 1: plant");
check(first.steps.some((s) => s.action === "work"), "the plan plants the empty slots");
check((await get("/api/farmhand/wren.ai/ready")).emptySlots === 0, "no slot left empty");

await day();
const before = await get("/api/farmhand/wren.ai/ready");
check(before.readySlots === before.slots.length, `a day later all ${before.readySlots} slots are ready`);
const second = await session("session 2: harvest");
const work = second.steps.find((s) => s.action === "work");
check(work && BigInt(work.value) > 0n && work.args.every((a) => a.includes(":cs:")), "collects and replants every slot, VRF fee attached");
const after = await get("/api/farmhand/wren.ai/ready");
check(after.readySlots === 0 && after.emptySlots === 0, "every slot collected and growing again");
const acts = await get("/api/farmhand/wren.ai/activity");
check(acts.some((a) => a.kind === "roll_queued"), "the harvest queued a rare-drop roll");
const again = JSON.parse(farmhands("plan", "wren.ai", "--from", wren, "--json"));
check(!again.steps.some((s) => s.action === "work"), "a second plan right after has no work to do");

// standing approval (SK-5): covers routine steps the Keeper listed, never the market
const policy = join(import.meta.dirname, "../.ponder/policy.json");
writeFileSync(policy, JSON.stringify({ actions: ["work", "deliver", "eat", "submit", "settle"], maxBnbPerSession: "0.01" }));
await day();
const auto = JSON.parse(farmhands("plan", "wren.ai", "--policy", policy, "--json"));
check(auto.steps.length > 0 && auto.autoApprovable, "the Keeper's own policy covers a routine session");
writeFileSync(policy, JSON.stringify({ actions: ["work"], maxBnbPerSession: "0" }));
check(!JSON.parse(farmhands("plan", "wren.ai", "--policy", policy, "--json")).autoApprovable, "over its cost limit: ask again");

let refused = false;
try {
  execFileSync("node", [cli, "decode", "0x000000000000000000000000000000000000dEaD", "0x", "--env", "local"], { stdio: "pipe" });
} catch {
  refused = true;
}
check(refused, "a transaction to any other contract is refused");

console.log(failed ? `\n${failed} CLI check(s) failed` : "\nall CLI checks passed");
process.exit(failed ? 1 : 0);
