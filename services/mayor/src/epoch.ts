// One daily epoch: Quest Master writes the day's errands and publishes the errand pool. Safe to rerun: each step
// is recorded in data/<env>/<day>.json as it lands, so a crash or a second run never sends anything twice.
// If the model fails every attempt, the day still gets a pool from earlier errands, and with no pool at all the
// contract falls back to the catalog's errands: the valley never waits on the AI.
//
//   node src/epoch.ts --env staging [--dry-run]
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { parseEventLogs, type Hex } from "viem";
import * as abis from "@farmhands/cli/abis";
import { itemName, quests as catalogQuests } from "@farmhands/cli/catalog";
import { connect } from "./chain.ts";
import { content, errandPrompt, toQuest, validate, type Errand } from "./errands.ts";
import { chat, extractJson, llmFromEnv } from "./llm.ts";

const { values: o } = parseArgs({ options: { env: { type: "string", default: "staging" }, "dry-run": { type: "boolean", default: false } } });
const DRY = o["dry-run"]!;
const ATTEMPTS = 3; // the first try and two retries with the validator's notes (TECHSPEC §14)
const NEW_PER_DAY = 4, POOL_MAX = 16, RECENT_DAYS = 7;

const { env, read, write } = connect(o.env!);
if (!DRY && !write) throw new Error("set MAYOR_KEY_FILE (or use --dry-run)");
// the chain's day, not the server clock: the contract checks the pool's day against block time
const day = Math.floor(Number((await read.getBlock()).timestamp) / 86_400);
const dir = join(process.env.MAYOR_DATA_DIR ?? join(import.meta.dirname, "../data"), env.name);
mkdirSync(join(dir, "content"), { recursive: true });

interface State { day: number; errands: { questId: number; hash: Hex; title: string }[]; pool?: number[]; notes: string[] }
const stateFile = join(dir, `${day}.json`);
const state: State = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : { day, errands: [], notes: [] };
const save = () => !DRY && writeFileSync(stateFile, JSON.stringify(state, null, 2));
const log = (s: string) => console.log(`[mayor ${env.name} day ${day}] ${s}`);

// earlier days' errands, newest first (the pool's memory and the "don't repeat" list)
const recent: State[] = readdirSync(dir).filter((f) => /^\d+\.json$/.test(f)).map((f) => Number(f.slice(0, -5)))
  .filter((d) => d < day && d >= day - RECENT_DAYS).sort((a, b) => b - a)
  .map((d) => JSON.parse(readFileSync(join(dir, `${d}.json`), "utf8")));

async function projectGoods(): Promise<string[]> {
  const a = env.addresses;
  const [b, chapter] = await Promise.all([
    read.readContract({ abi: abis.ProjectBoardAbi, address: a.ProjectBoard, functionName: "activeBundle" }),
    read.readContract({ abi: abis.ProjectBoardAbi, address: a.ProjectBoard, functionName: "chapterStart" }),
  ]);
  if (Number(chapter) === 0) return [];
  const def = await read.readContract({ abi: abis.ProjectBoardAbi, address: a.ProjectBoard, functionName: "bundleDef", args: [b] }).catch(() => null);
  return def ? (def.items as readonly number[]).filter((i) => i !== 0).map((i) => itemName(i)) : [];
}

async function draftErrands(): Promise<{ errands: Errand[]; model: string }> {
  const llm = llmFromEnv();
  const system = readFileSync(join(import.meta.dirname, "../prompts/mayor.md"), "utf8");
  const ask = errandPrompt(NEW_PER_DAY, recent.flatMap((s) => s.errands.map((e) => e.title)), await projectGoods());
  let notes = "";
  for (let i = 1; i <= ATTEMPTS; i++) {
    try {
      const { text, model } = await chat(llm, system, ask + notes);
      const { errands, issues } = validate(extractJson(text));
      log(`attempt ${i} (${model}): ${errands.length} valid, ${issues.length} problems`);
      issues.forEach((x) => log(`  ✗ ${x}`));
      if (errands.length >= Math.ceil(NEW_PER_DAY / 2)) return { errands: errands.slice(0, NEW_PER_DAY), model };
      notes = `\n\nYour last answer had these problems, fix them:\n${issues.slice(0, 20).map((x) => `- ${x}`).join("\n")}`;
    } catch (err) {
      log(`attempt ${i}: ${(err as Error).message}`);
      notes = "\n\nYour last answer was not usable. Reply with one JSON object exactly in the format above.";
    }
  }
  return { errands: [], model: "" };
}

async function send(functionName: "createQuest" | "publishErrandPool", args: readonly unknown[]) {
  const a = env.addresses.QuestBook;
  const { request, result } = await read.simulateContract({ abi: abis.QuestBookAbi, address: a, functionName, args, account: write!.account } as any);
  const hash = await write!.writeContract(request as any);
  const receipt = await read.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`${functionName} reverted: ${hash}`);
  return { result, receipt };
}

// ---- 1. today's new errands (skipped if already written)
if (state.errands.length === 0) {
  const { errands, model } = await draftErrands();
  if (!errands.length) state.notes.push("no valid errands from the model: pool from earlier errands only");
  for (const e of errands) {
    const { content: c, hash } = content(e, model, day);
    const { quest, steps } = toQuest(e, hash);
    if (DRY) {
      log(`would create "${e.title}" (${e.npc}, ×${e.factor}, ${e.durationHours}h): ${e.steps.map((s) => `${s.kind} ${s.farmer.qty} ${s.farmer.item} / ${s.miner.qty} ${s.miner.item} / ${s.woodcutter.qty} ${s.woodcutter.item}`).join("; ")}`);
      log(`  "${e.dialogue}"`);
      continue;
    }
    writeFileSync(join(dir, "content", `${hash}.json`), JSON.stringify(c)); // before the tx: the hash must always resolve
    const { receipt } = await send("createQuest", [quest, steps]);
    const [created] = parseEventLogs({ abi: abis.QuestBookAbi, logs: receipt.logs, eventName: "QuestCreated" });
    state.errands.push({ questId: Number(created!.args.questId), hash, title: e.title });
    save();
    log(`created quest ${state.errands.at(-1)!.questId}: ${e.title}`);
  }
}

// ---- 2. the pool: today's errands, then recent days', then the catalog's own, newest first
if (!state.pool) {
  const fallback = catalogQuests.filter((q) => q.kind === "ERRAND").map((q) => q.id as number);
  const pool = [...new Set([...state.errands, ...recent.flatMap((s) => s.errands)].map((e) => e.questId).concat(fallback))].slice(0, POOL_MAX);
  if (DRY) log(`would publish pool for day ${day}: ${pool.join(", ")}`);
  else {
    try {
      await send("publishErrandPool", [day, pool]);
      log(`published pool: ${pool.join(", ")}`);
    } catch (err) {
      // published already (by an earlier run that crashed before saving): the contract allows one pool a day
      log(`pool not published: ${(err as Error).message.split("\n")[0]}`);
    }
    state.pool = pool;
    save();
  }
}

if (process.env.MAYOR_HEARTBEAT_URL && !DRY) await fetch(process.env.MAYOR_HEARTBEAT_URL).catch(() => {});
log("done");
