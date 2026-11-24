// The CLI end to end against the local chain: plan sessions for wren, read every transaction back, send them as the
// Keeper (standing in for `baw contract-call execute`), and check the chain did what the plan said. Also: crafting
// for an order, a meal, a settled rare-drop roll, Market Row both ways, a new claim, RPC rotation, and the CLI
// working with the indexer switched off (it reads the chain only).
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const RPC = "http://127.0.0.1:8545";
const KEYS = {
  wren: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d", // anvil #1
  juniper: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a", // anvil #2
  hollis: "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6", // anvil #3
};
const root = join(import.meta.dirname, "../../..");
const dep = JSON.parse(readFileSync(join(root, "packages/contracts/deployments/local.json"), "utf8"));
const cli = join(root, "packages/sdk/src/cli.ts");
const tmp = join(import.meta.dirname, "../.ponder/e2e-cli");
mkdirSync(tmp, { recursive: true });

const run = (args, env = {}) => execFileSync("node", [cli, ...args, "--env", "local"], { encoding: "utf8", env: { ...process.env, ...env }, stdio: "pipe" });
const fh = (...a) => run(a);
const json = (...a) => JSON.parse(run([...a, "--json"]));
const cast = (...a) => execFileSync("cast", a, { encoding: "utf8" }).trim();
const addr = Object.fromEntries(Object.entries(KEYS).map(([k, v]) => [k, cast("wallet", "address", v)]));

let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
};
const fails = (args) => {
  try {
    run(args);
    return false;
  } catch {
    return true;
  }
};
const advance = (s) => {
  cast("rpc", "evm_increaseTime", String(s), "--rpc-url", RPC);
  cast("rpc", "evm_mine", "--rpc-url", RPC);
};
/** Sends one encoded step as `who`, after checking decode reads it back the same way. */
function send(who, s) {
  const text = fh("decode", s.to, s.data, "--value", s.value).trim();
  check(text.endsWith(s.text), `${who} decodes: ${text.slice(0, 100)}`);
  cast("send", s.to, s.data, "--value", s.value, "--private-key", KEYS[who], "--rpc-url", RPC);
}
/** A whole session: plan, show it, send every step. */
function session(who, label, extra = []) {
  const plan = json("plan", `${who}.ai`, "--from", addr[who], ...extra);
  console.log(`\n${label}\n${fh("plan", `${who}.ai`, "--from", addr[who], ...extra)}`);
  for (const s of plan.steps) send(who, s);
  return plan;
}
/** Gives items as the game would (impersonating a minting module), to stage a scene. */
function give(who, item, qty) {
  cast("rpc", "anvil_impersonateAccount", dep.GameActions, "--rpc-url", RPC);
  cast("rpc", "anvil_setBalance", dep.GameActions, "0xDE0B6B3A7640000", "--rpc-url", RPC);
  cast("send", dep.GameItems, "mint(address,uint16,uint256)", addr[who], String(item), String(qty), "--from", dep.GameActions, "--unlocked", "--rpc-url", RPC);
}
const status = (who) => json("status", `${who}.ai`);

// ---- 1. plant, then a day later harvest with the rare-drop fee attached
const first = session("wren", "session 1: plant");
check(first.steps.some((s) => s.action === "work"), "plants the empty slots");
check(status("wren").slots.every((s) => s.item !== 0), "no slot left empty");
advance(86_400);
const second = session("wren", "session 2: harvest");
const work = second.steps.find((s) => s.action === "work");
check(work && BigInt(work.value) > 0n && work.args.every((a) => a.includes(":cs:")), "collects and replants every slot, roll fee attached");
const after = status("wren");
check(after.slots.every((s) => s.item !== 0 && s.readyAt > after.now), "every slot growing again");
check(after.rollsWaiting === 1, "the harvest queued a rare-drop roll");
check(!json("plan", "wren.ai", "--from", addr.wren).steps.some((s) => s.action === "work" || s.action === "submit"), "a plan right after has no work and no idle submits");

// ---- 2. the roll is answered: with nothing to harvest, the plan settles it on its own (the rare find check)
const pending = cast("call", dep.Drops, "pending(uint32)((uint256,address,uint8,uint8,uint32,uint32)[4])", String(after.id), "--rpc-url", RPC);
const requestId = pending.match(/\((\d+),/)[1];
const wrapper = cast("call", dep.RandomnessRouter, "wrapper()(address)", "--rpc-url", RPC);
cast("rpc", "anvil_impersonateAccount", wrapper, "--rpc-url", RPC);
cast("rpc", "anvil_setBalance", wrapper, "0xDE0B6B3A7640000", "--rpc-url", RPC);
cast("send", dep.RandomnessRouter, "rawFulfillRandomWords(uint256,uint256[])", requestId, "[12345]", "--from", wrapper, "--unlocked", "--rpc-url", RPC);
const settle = json("plan", "wren.ai", "--from", addr.wren).steps.find((s) => s.action === "settle");
check(!!settle, "an answered roll with no harvest gets a settle step");
if (settle) send("wren", settle);
check(status("wren").rollsToSettle === 0, "settled");

// ---- 3. an order the Pack can't fill yet: crafted from what it holds, then delivered
const order = status("wren").orders.find((o) => !o.event);
const recipeOut = JSON.parse(execFileSync("node", ["-e", `import("${join(root, "packages/sdk/src/catalog.ts")}").then(c=>console.log(JSON.stringify(c.recipes.find(r=>r.output===${order.item})??null)))`], { encoding: "utf8" }));
if (recipeOut && recipeOut.station === 1 && recipeOut.source === 0) {
  recipeOut.inItems.forEach((it, k) => it && give("wren", it, recipeOut.inQty[k] * Math.ceil(order.qty / recipeOut.outQty)));
} else give("wren", order.item, order.qty);
const orderPlan = session("wren", "session 3: an order");
check(orderPlan.steps.some((s) => s.action === "deliver" && s.args[0] === String(order.slot)), `delivers order slot ${order.slot}`);
check(!recipeOut || recipeOut.station !== 1 || recipeOut.source !== 0 || orderPlan.steps.some((s) => s.action === "craft"), "crafts the missing goods first");
check(!status("wren").orders.some((o) => o.slot === order.slot && o.item === order.item && o.qty === order.qty), "the order is gone from the board");

// ---- 3b. a better tool in the Pack is equipped; a craft runs on chain (Flour at the mill, a Farmer's station)
give("wren", 39, 1); // Iron Hoe
const equip = session("wren", "session 4: a better tool").steps.find((s) => s.action === "equip");
check(!!equip && status("wren").tools[0].item === 39, "equips the Iron Hoe over the Copper one");
give("wren", 2, 3);
const flour = status("wren").pack[20] ?? 0;
send("wren", json("encode", "craft", "flour", "1"));
check((status("wren").pack[20] ?? 0) === flour + 1, "crafted 1 Flour from 3 Wheat");

// ---- 4. a meal, encoded by hand (the planner only eats when Ember runs short)
give("wren", 49, 1);
const before = status("wren");
send("wren", json("encode", "eat", "bread", "1"));
const fed = status("wren");
check((fed.pack[49] ?? 0) === before.pack[49] - 1 && fed.foodLeft < before.foodLeft, "ate one Bread within today's food");

// ---- 5. Market Row both ways: juniper asks, wren buys at the quote, both withdraw
give("juniper", 2, 5);
send("juniper", json("encode", "limit", "wheat", "ask", "0.0001", "5"));
const quote = json("quote", "wheat", "buy");
check(quote.best === "100000000000000", "the quote sees juniper's ask");
const buy = json("encode", "buy", "wheat", "5", quote.limitBnb.replace(" BNB", ""));
check(BigInt(buy.value) === BigInt(quote.limit) * 5n, "a buy carries exactly its budget");
const wheatBefore = status("wren").pack[2] ?? 0;
send("wren", buy);
check((status("wren").pack[2] ?? 0) === wheatBefore + 5, "wren got the 5 Wheat");
for (const who of ["juniper", "wren"]) {
  const s = status(who);
  check(BigInt(s.claimableWei) > 0n, `${who} has proceeds or change to withdraw`);
  const p = json("plan", `${who}.ai`, "--from", addr[who]);
  check(p.notes.some((n) => /withdraw/.test(n)) && !p.steps.some((x) => x.action === "withdraw"), `${who}'s plan mentions withdraw but never includes it`);
  send(who, json("encode", "withdraw"));
  check(status(who).claimableWei === "0", `${who} withdrew`);
}

// ---- 6. a new Keeper claims through the CLI
check(fails(["status", "hollis.ai"]), "hollis has no farmhand yet");
send("hollis", json("encode", "claim", "miner"));
check(status("hollis").profession === 2, "hollis.ai is a Miner");

// ---- 7. standing approval (SK-5): only with real estimates, never the market
const policy = join(tmp, "policy.json");
writeFileSync(policy, JSON.stringify({ actions: ["work", "deliver", "eat", "submit", "settle", "craft"], maxBnbPerSession: "0.01" }));
advance(86_400);
check(json("plan", "wren.ai", "--from", addr.wren, "--policy", policy).autoApprovable, "the Keeper's own policy covers a routine session");
check(!json("plan", "wren.ai", "--policy", policy).autoApprovable, "without --from (no real gas estimate): ask again");
writeFileSync(policy, JSON.stringify({ actions: ["work"], maxBnbPerSession: "0" }));
check(!json("plan", "wren.ai", "--from", addr.wren, "--policy", policy).autoApprovable, "over its cost limit: ask again");

// ---- 8. strategy (SK-4): a kept item is never delivered or crafted away
const strategy = join(tmp, "strategy.json");
writeFileSync(strategy, JSON.stringify({ keep: { wheat: 10_000 }, craft: false }));
const kept = json("plan", "wren.ai", "--from", addr.wren, "--strategy", strategy);
check(!kept.steps.some((s) => (s.action === "deliver" && s.args[1] === "2") || s.action === "craft"), "keeps the Wheat the Keeper reserved");

// ---- 9. refusals, RPC rotation, no indexer needed
check(fails(["decode", "0x000000000000000000000000000000000000dEaD", "0x"]), "a transaction to any other contract is refused");
check(fails(["plan", "wren.ai", "--from", addr.juniper]), "a plan from a wallet that doesn't own the farmhand is refused");
check(run(["status", "wren.ai", "--json"], { FARMHANDS_RPC: `http://127.0.0.1:1,${RPC}` }).includes('"name": "wren.ai"'), "a dead RPC first in the list falls through to the next");
check(!JSON.stringify(status("wren")).includes(addr.wren.slice(2).toLowerCase()), "status never prints the wallet");

// ---- 10. info commands: every price they print is what the chain then charges
const shopInfo = json("shop", "wren.ai");
const wheat = shopInfo.npc.find((x) => x.item === "Wheat");
let marks = status("wren").pack[1];
send("wren", json("encode", "npc-buy", "wheat", "2"));
check(BigInt(marks - status("wren").pack[1]) === BigInt(wheat.buyMilliMarks) * 2n, "shop's NPC price is what npc-buy charges");
send("wren", json("encode", "npc-sell", "wheat", "1"));
check(BigInt(shopInfo.collectorLeftMilliMarks) - BigInt(json("shop", "wren.ai").collectorLeftMilliMarks) === BigInt(wheat.sellMilliMarks), "the collector's daily room shrinks by the sale");
const pim = shopInfo.pim[0];
give("wren", 1, 200_000);
marks = status("wren").pack[1];
send("wren", json("encode", "pim-buy", pim.item));
check(BigInt(marks - status("wren").pack[1]) === BigInt(pim.priceMilliMarks), `Pim's price for ${pim.item} is what pim-buy charges`);
check(json("shop", "wren.ai").pim[0].bought === true, "shop shows it bought this week");
const up = json("upgrades", "wren.ai");
check(up.work === null || up.work.needs.some((n) => n.what === "Farm Rank"), "upgrades lists the next work slot upgrade's needs");
check(json("quest", "act1").steps.length === 5 && /Mayor Bramble/.test(json("quest", "act1").steps[0]), "quest shows act 1's five steps, NPCs by name");
const proj = json("project", "wren.ai");
check(proj.open === false || (typeof proj.bundle === "string" && proj.needs.length > 0), "project shows the open bundle and what it needs");
check(fails(["quest", "9999"]), "an unknown quest is an error, not a blank page");

console.log(failed ? `\n${failed} CLI check(s) failed` : "\nall CLI checks passed");
process.exit(failed ? 1 : 0);
