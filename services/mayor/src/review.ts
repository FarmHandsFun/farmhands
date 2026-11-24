// The owner's review of the Mayor (PRD OP-3): what it wrote and proposed lately, the Guard's mode, and the exact
// guardian commands to freeze it or undo a parameter. Read-only: it prints commands, it never sends.
//
//   node src/review.ts --env staging [--days 3]
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import * as abis from "@farmhands/cli/abis";
import { events } from "@farmhands/cli/catalog";
import { clientFor, loadEnv } from "@farmhands/cli/env";
import { PARAMS } from "./guard.ts";

const { values: o } = parseArgs({ options: { env: { type: "string", default: "staging" }, days: { type: "string", default: "3" } } });
const env = loadEnv(o.env!);
const read = clientFor(env);
const dir = join(process.env.MAYOR_DATA_DIR ?? join(import.meta.dirname, "../data"), env.name);
const cfg = { abi: abis.EconomyConfigAbi, address: env.addresses.EconomyConfig } as const;
const text = (hash: string) => {
  const f = join(dir, "content", `${hash}.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null;
};

const [mode, frozen, scheduled, ...params] = await Promise.all([
  read.readContract({ ...cfg, functionName: "guardMode" }),
  read.readContract({ ...cfg, functionName: "aiFrozen" }),
  read.readContract({ ...cfg, functionName: "scheduled" }),
  ...PARAMS.map((_, i) => read.readContract({ ...cfg, functionName: "bounded", args: [i] })),
]);
const [evId, startsAt, endsAt] = (scheduled as readonly number[]).map(Number);
console.log(`Mayor on ${env.name}: Guard ${Number(mode) === 1 ? "LIVE" : "SHADOW"}${frozen ? ", AI FROZEN" : ""}`);
console.log(`Event: ${evId ? `${events[evId! - 1]} ${new Date(startsAt! * 1000).toISOString()} → ${new Date(endsAt! * 1000).toISOString()}` : "none"}`);
console.log(`Parameters: ${PARAMS.map((p, i) => `${p} ${(params[i] as any).value}${(params[i] as any).lastEpoch ? ` (was ${(params[i] as any).prev})` : ""}`).join(", ")}`);

const files = existsSync(dir) ? readdirSync(dir).filter((f) => /^\d+\.json$/.test(f)).sort().slice(-Number(o.days)) : [];
for (const f of files) {
  const s = JSON.parse(readFileSync(join(dir, f), "utf8"));
  console.log(`\n== day ${s.day} (${new Date(s.day * 86_400_000).toISOString().slice(0, 10)})`);
  for (const e of s.errands) console.log(`  errand ${e.questId}: ${e.title} — ${text(e.hash)?.dialogue ?? "(text missing)"}`);
  if (s.pool) console.log(`  pool: ${s.pool.join(", ")}`);
  if (typeof s.decree === "string" && s.decree.startsWith("0x")) {
    const d = text(s.decree);
    console.log(`  decree: ${d?.summary ?? "(text missing)"}`);
    for (const p of d?.params ?? []) console.log(`    ${p.param} → ${p.value}: ${p.reason}`);
    for (const w of d?.weights ?? []) console.log(`    weight ${w.item} → ${w.weightBps}: ${w.reason}`);
    if (d?.medianRank) console.log(`    medianRank → ${d.medianRank} (measured)`);
  } else if (s.decree) console.log(`  decree: ${s.decree}`);
  if (typeof s.event === "number") console.log(`  event: ${events[s.event - 1]}`);
  if (typeof s.bounty === "number") console.log(`  bounty: quest ${s.bounty}`);
  for (const n of s.notes ?? []) console.log(`  note: ${n}`);
}

const c = env.addresses.EconomyConfig;
console.log(`
Guardian commands (owner keystore; review, then send yourself):
  freeze the AI:     cast send ${c} "freezeAI(bool)" true --account <owner> --rpc-url <rpc>
  undo a parameter:  cast send ${c} "veto(uint8)" <${PARAMS.map((p, i) => `${i}=${p}`).join(" ")}> --account <owner> --rpc-url <rpc>   (only while frozen)
  unfreeze:          cast send ${c} "freezeAI(bool)" false --account <owner> --rpc-url <rpc>
  Guard live/shadow: cast send ${c} "setGuardMode(uint8)" <1 live | 0 shadow> --account <owner> --rpc-url <rpc>
A quest the Mayor wrote can't be deleted (the quest book is append-only). To keep one out of future pools, add its id
to ${join(dir, "excluded.json")} (a JSON list, e.g. [26]); an errand already accepted still runs out after its time limit.`);
