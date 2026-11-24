// One daily epoch: Quest Master writes the day's errands and publishes the errand pool; Economy Guard and NPC
// Director propose the day's decree (and the measured medianRank); on Mondays the Event Writer schedules the week's
// event. Safe to rerun: each step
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
import { itemName, projects, quests as catalogQuests } from "@farmhands/cli/catalog";
import { connect } from "./chain.ts";
import { bountyPrompt, content, errandPrompt, poolFor, toQuest, validate, type Errand } from "./errands.ts";
import { checkEvent, eventContent, eventPrompt, isMonday } from "./events.ts";
import { checkDecree, decreeContent, decreePrompt, medianRankTarget, PARAMS, type Bounded, type Stats } from "./guard.ts";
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

interface State {
  day: number; errands: { questId: number; hash: Hex; title: string }[]; pool?: number[]; notes: string[];
  decree?: Hex | "skipped"; event?: number | "skipped"; bounty?: number | "skipped";
}
const stateFile = join(dir, `${day}.json`);
const state: State = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : { day, errands: [], notes: [] };
const save = () => !DRY && writeFileSync(stateFile, JSON.stringify(state, null, 2));
const log = (s: string) => console.log(`[mayor ${env.name} day ${day}] ${s}`);

// earlier days' errands, newest first (the pool's memory and the "don't repeat" list)
const recent: State[] = readdirSync(dir).filter((f) => /^\d+\.json$/.test(f)).map((f) => Number(f.slice(0, -5)))
  .filter((d) => d < day && d >= day - RECENT_DAYS).sort((a, b) => b - a)
  .map((d) => JSON.parse(readFileSync(join(dir, `${d}.json`), "utf8")));

/** The Restoration Project open now, named, so the model never guesses which building the valley is fixing. */
async function openProject(): Promise<string> {
  const a = { abi: abis.ProjectBoardAbi, address: env.addresses.ProjectBoard } as const;
  const [p, b, chapter, count] = await Promise.all([
    read.readContract({ ...a, functionName: "activeProject" }),
    read.readContract({ ...a, functionName: "activeBundle" }),
    read.readContract({ ...a, functionName: "chapterStart" }),
    read.readContract({ ...a, functionName: "projectCount" }),
  ]);
  if (Number(chapter) === 0 || Number(p) >= Number(count)) return "";
  const [def, pdef] = await Promise.all([
    read.readContract({ ...a, functionName: "bundleDef", args: [b] }),
    read.readContract({ ...a, functionName: "projectDef", args: [p] }),
  ]);
  const proj = projects[Number(p)];
  const bundle = proj?.bundles[Number(b) - Number(pdef.firstBundle)] ?? "";
  const goods = (def.items as readonly number[]).filter((i) => i !== 0).map((i) => itemName(i));
  return `the ${proj?.name ?? "valley's project"}${bundle ? ` (its ${bundle})` : ""}, which needs ${goods.join(" and ")}`;
}

const system = readFileSync(join(import.meta.dirname, "../prompts/mayor.md"), "utf8");

/** Ask, validate, and on problems ask again with the validator's notes (TECHSPEC §14: two retries). */
async function ask<T>(prompt: string, judge: (raw: unknown) => { ok: T | null; issues: string[] }): Promise<{ ok: T | null; model: string }> {
  const llm = llmFromEnv();
  let notes = "";
  for (let i = 1; i <= ATTEMPTS; i++) {
    try {
      const { text, model } = await chat(llm, system, prompt + notes);
      const { ok, issues } = judge(extractJson(text));
      log(`  attempt ${i} (${model}): ${ok ? "usable" : "unusable"}, ${issues.length} problems`);
      issues.forEach((x) => log(`    ✗ ${x}`));
      if (ok) return { ok, model };
      notes = `\n\nYour last answer had these problems, fix them:\n${issues.slice(0, 20).map((x) => `- ${x}`).join("\n")}`;
    } catch (err) {
      log(`  attempt ${i}: ${(err as Error).message}`);
      notes = "\n\nYour last answer was not usable. Reply with one JSON object exactly in the format above.";
    }
  }
  return { ok: null, model: "" };
}

async function draftErrands(): Promise<{ errands: Errand[]; model: string }> {
  log("errands");
  const prompt = errandPrompt(NEW_PER_DAY, recent.flatMap((s) => s.errands.map((e) => e.title)), await openProject());
  // a draft is usable when at least half of the errands asked for pass; the bad ones are dropped, not sent
  const { ok, model } = await ask(prompt, (raw) => {
    const { errands, issues } = validate(raw);
    return { ok: errands.length >= Math.ceil(NEW_PER_DAY / 2) ? errands.slice(0, NEW_PER_DAY) : null, issues };
  });
  return { errands: ok ?? [], model };
}

async function send(functionName: string, args: readonly unknown[], on: "QuestBook" | "EconomyConfig" = "QuestBook") {
  const abi = on === "QuestBook" ? abis.QuestBookAbi : abis.EconomyConfigAbi;
  const { request, result } = await read.simulateContract({ abi, address: env.addresses[on], functionName, args, account: write!.account } as any);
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

// ---- 2. the pool: today's and recent days' errands, newest first; the catalog's only while the Mayor has few
if (!state.pool) {
  const fallback = catalogQuests.filter((q) => q.kind === "ERRAND").map((q) => q.id as number);
  // quests the owner took out after review (data/<env>/excluded.json) never come back into a pool
  const excluded = new Set<number>(existsSync(join(dir, "excluded.json")) ? JSON.parse(readFileSync(join(dir, "excluded.json"), "utf8")) : []);
  const mine = [...state.errands, ...recent.flatMap((s) => s.errands)].map((e) => e.questId).filter((q) => !excluded.has(q));
  const pool = poolFor(mine, fallback.filter((q) => !excluded.has(q)), POOL_MAX);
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

// ---- 3. the decree: Economy Guard parameters, NPC Director weights, the measured medianRank
const epoch = day;
if (!state.decree) {
  const stats: Stats | null = await fetch(process.env.MAYOR_STATS_URL ?? `${env.api}/api/stats/mayor`, { signal: AbortSignal.timeout(10_000) })
    .then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!stats) {
    log("decree skipped: no valley numbers (indexer unreachable); the Guard never guesses");
    state.decree = "skipped";
  } else {
    const cfg = { abi: abis.EconomyConfigAbi, address: env.addresses.EconomyConfig } as const;
    const params: Bounded[] = (await Promise.all(PARAMS.map((_, i) => read.readContract({ ...cfg, functionName: "bounded", args: [i] }))))
      .map((b: any) => ({ value: Number(b.value), min: Number(b.min), max: Number(b.max), lastEpoch: Number(b.lastEpoch) }));
    const pool = stats.boardPool.map((p) => p.item);
    const weights = new Map(await Promise.all(pool.map(async (id) => [id, Number(await read.readContract({ ...cfg, functionName: "orderWeight", args: [id] }))] as [number, number])));
    log("decree");
    const { ok: d, model } = await ask(decreePrompt(params, stats, weights), (raw) => {
      const r = checkDecree(raw, params, weights, epoch);
      return { ok: r.decree, issues: r.issues };
    });
    const median = medianRankTarget(params[PARAMS.indexOf("MEDIAN_RANK")]!, stats.medianRank, epoch);
    const decree = d ?? { summary: "No changes today.", params: [], weights: [] };
    const { content: c, hash } = decreeContent(decree, median, model || "none", day);
    const ps = [...decree.params.map((p) => [PARAMS.indexOf(p.param), p.value]), ...(median === null ? [] : [[PARAMS.indexOf("MEDIAN_RANK"), median]])];
    if (DRY) {
      log(`would propose ${ps.map(([p, v]) => `${PARAMS[p!]}=${v}`).join(", ") || "no parameters"}; weights ${decree.weights.map((w) => `${w.item}=${w.weightBps}`).join(", ") || "none"}`);
      log(`  "${decree.summary}"`);
    } else {
      writeFileSync(join(dir, "content", `${hash}.json`), JSON.stringify(c));
      if (ps.length) await send("propose", [ps.map((x) => x[0]), ps.map((x) => x[1]), hash], "EconomyConfig");
      if (decree.weights.length) await send("proposeOrderWeights", [decree.weights.map((w) => w.id), decree.weights.map((w) => w.weightBps), hash], "EconomyConfig");
      log(`decree ${hash}: ${ps.length} parameter(s), ${decree.weights.length} weight(s)`);
      state.decree = hash;
      save();
    }
  }
  if (state.decree === "skipped") save();
}

// ---- 4. Mondays: the week's event, when none is running or waiting
if (!state.event && isMonday(day)) {
  const cfg = { abi: abis.EconomyConfigAbi, address: env.addresses.EconomyConfig } as const;
  const [s, frozen, block] = await Promise.all([
    read.readContract({ ...cfg, functionName: "scheduled" }) as Promise<readonly [number, number, number]>,
    read.readContract({ ...cfg, functionName: "aiFrozen" }),
    read.getBlock(),
  ]);
  const [lastId, , endsAt] = s.map(Number);
  if (frozen || (lastId !== 0 && Number(block.timestamp) < endsAt!)) {
    log(frozen ? "event skipped: the AI is frozen" : "event skipped: one is running or waiting");
    state.event = "skipped";
  } else {
    log("event");
    const { ok: pick, model } = await ask(eventPrompt(lastId!), (raw) => {
      const r = checkEvent(raw, lastId!);
      return { ok: r.id ? r : null, issues: r.issues };
    });
    if (!pick) state.event = "skipped";
    else {
      const { content: c, hash } = eventContent(pick.id, pick.narrative, model, day);
      const startsAt = Number(block.timestamp) + 3600; // the first bell, an hour after the epoch
      if (DRY) log(`would schedule event ${pick.id} at ${startsAt}: "${pick.narrative}"`);
      else {
        writeFileSync(join(dir, "content", `${hash}.json`), JSON.stringify(c));
        await send("scheduleEvent", [pick.id, startsAt, hash], "EconomyConfig");
        state.event = pick.id;
        log(`scheduled event ${pick.id}`);
      }
    }
  }
  save();
}

// ---- 5. Mondays: the week's bounty, one bigger ask from the Mayor, open for seven days
if (!state.bounty && isMonday(day)) {
  log("bounty");
  const { ok, model } = await ask(bountyPrompt(recent.flatMap((s) => s.errands.map((e) => e.title)), await openProject()), (raw) => {
    const { errands, issues } = validate(raw, true);
    return { ok: errands[0] ?? null, issues };
  });
  if (!ok) state.bounty = "skipped";
  else {
    const until = Number((await read.getBlock()).timestamp) + 7 * 86_400;
    const { content: c, hash } = content(ok, model, day, "bounty");
    const { quest, steps } = toQuest(ok, hash, until);
    if (DRY) log(`would create bounty "${ok.title}" until ${until}: "${ok.dialogue}"`);
    else {
      writeFileSync(join(dir, "content", `${hash}.json`), JSON.stringify(c));
      const { receipt } = await send("createQuest", [quest, steps]);
      const [created] = parseEventLogs({ abi: abis.QuestBookAbi, logs: receipt.logs, eventName: "QuestCreated" });
      state.bounty = Number(created!.args.questId);
      log(`created bounty ${state.bounty}: ${ok.title}`);
    }
  }
  save();
}

if (process.env.MAYOR_HEARTBEAT_URL && !DRY) await fetch(process.env.MAYOR_HEARTBEAT_URL).catch(() => {});
log("done");
