// Quest Master: the model drafts the day's errands, this file decides what may go on chain. Every check here is
// at least as strict as QuestBook.createQuest (which checks again): formula rewards only, factor ≤ 1.2, ≤ 400E of
// goods, and on top of that goods a brand-new farmhand of each profession can make alone, so no errand asks a
// Rank 1 Keeper for something they can't reach yet.
import { keccak256, toBytes, type Hex } from "viem";
import { z } from "zod";
import { items, recipes } from "@farmhands/cli/catalog";

export const GIVERS = ["hesper", "dorrit", "wren", "sage_mallow"] as const;
const BOUNTY_GIVER = "mayor_bramble"; // the week's bounty is the Mayor's own ask
export const PROFS = ["farmer", "miner", "woodcutter"] as const;
const BOUNTY = 2, ERRAND = 3, GATHER = 0, DELIVER = 2;
// QuestBook allows 400E an errand; the Mayor keeps to 20-120E. The economy simulation (sim/, 1,000 players, 60 days)
// with 100-400E errands left Founders' Path act III reached by 75 farmhands instead of 407 and Silverfell's Bronze
// contributors at 68 instead of 291: big errands soak up the goods the story and the projects need
const ERRAND_MAX_MILLI_E = 120_000;
const ERRAND_MIN_MILLI_E = 20_000; // below this an errand isn't worth a Keeper's trip
// a bounty runs a week and pays once per farmhand (and only Σ E of goods pays: a CONTRIBUTE step adds nothing)
export const BOUNTY_LIMITS = { min: 60_000, max: 200_000 };
const ERRAND_LIMITS = { min: ERRAND_MIN_MILLI_E, max: ERRAND_MAX_MILLI_E };
const FACTOR_MIN = 0.8, FACTOR_MAX = 1.2; // QuestBook.FACTOR_MAX_BPS = 12_000
// the words the valley never uses (the same list the skill's SK-8 lint enforces)
const BANNED = /\b(earn|earnings|profit|passive income|yield farming|roi|invest|investment|cuan|jackpot|bet|gamble|gambling|lottery|guaranteed|airdrop|token|crypto|wallet|bnb|binance)\b/i;

const byKey = new Map(items.map((i) => [i.key as string, i]));

/** Goods a new farmhand of this profession (1-3) can make alone: its unlocked crops or ores, and whatever the
 *  start recipes turn them into, at its own station or the shared workbench. */
export function startGoods(prof: number): Set<string> {
  const have = new Set(items.filter((i) => i.profession === prof && i.unlockKind === 0 && i.cycleSec > 0).map((i) => i.key as string));
  const byId = new Map(items.map((i) => [i.id as number, i.key as string]));
  for (let grew = true; grew;) {
    grew = false;
    for (const r of recipes) {
      if (r.source !== 0 || (r.station === 0 && r.profession !== prof)) continue;
      const out = byId.get(r.output)!;
      if (have.has(out) || !r.inItems.every((it) => it === 0 || have.has(byId.get(it)!))) continue;
      have.add(out);
      grew = true;
    }
  }
  return have;
}
const START = PROFS.map((_, k) => startGoods(k + 1));

const Want = z.object({ item: z.string(), qty: z.number().int().min(1).max(99) }).strict();
const Step = z.object({ kind: z.enum(["deliver", "gather"]), farmer: Want, miner: Want, woodcutter: Want }).strict();
const Errand = z.object({
  npc: z.enum([...GIVERS, BOUNTY_GIVER]),
  title: z.string().min(3).max(60),
  dialogue: z.string().min(10).max(280),
  factor: z.number().min(FACTOR_MIN).max(FACTOR_MAX),
  durationHours: z.number().int().min(24).max(72),
  steps: z.array(Step).min(1).max(3),
}).strict();
export const Draft = z.object({ errands: z.array(Errand).min(1).max(8) }).strict();
export type Errand = z.infer<typeof Errand>;

/** Problems with one errand, in words the model can fix on a retry; empty when it may go on chain. */
export function check(e: Errand, bounty = false): string[] {
  const issues: string[] = [];
  const lim = bounty ? BOUNTY_LIMITS : ERRAND_LIMITS;
  if ((e.npc === BOUNTY_GIVER) !== bounty) issues.push(bounty ? "the week's bounty comes from mayor_bramble" : "mayor_bramble gives only the weekly bounty");
  for (const text of [e.title, e.dialogue]) {
    if (BANNED.test(text)) issues.push(`"${text}" uses a word the valley never uses`);
    if (/https?:|www\.|@/.test(text)) issues.push(`"${text}" has a link or handle`);
  }
  PROFS.forEach((p, k) => {
    let milliE = 0;
    for (const s of e.steps) {
      const want = s[p];
      const it = byKey.get(want.item);
      if (!it) issues.push(`${p}: unknown item "${want.item}"`);
      else if (!START[k]!.has(want.item)) issues.push(`${p}: a new ${p} can't make ${want.item} alone`);
      else if (s.kind === "gather" && it.cycleSec === 0) issues.push(`${p}: ${want.item} is crafted, not gathered (use deliver)`);
      else milliE += Number(it.energyMilli) * want.qty;
    }
    if (milliE > lim.max) issues.push(`${p}: asks ${milliE / 1000}E, the most is ${lim.max / 1000}E`);
    if (milliE > 0 && milliE < lim.min) issues.push(`${p}: asks only ${milliE / 1000}E, at least ${lim.min / 1000}E`);
  });
  return issues.map((i) => `${e.title}: ${i}`);
}

/** Validates a whole draft. Errands with problems are dropped; the rest are returned with the problems found. */
export function validate(raw: unknown, bounty = false): { errands: Errand[]; issues: string[] } {
  const parsed = Draft.safeParse(raw);
  if (!parsed.success) return { errands: [], issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) };
  const issues: string[] = [];
  const seen = new Set<string>();
  const errands = parsed.data.errands.filter((e) => {
    const found = check(e, bounty);
    if (seen.has(e.title.toLowerCase())) found.push(`${e.title}: duplicate title`);
    seen.add(e.title.toLowerCase());
    issues.push(...found);
    return found.length === 0;
  });
  return { errands, issues };
}

/** The off-chain words of an errand. Its hash goes on chain, so anyone can check the published text. */
export function content(e: Errand, model: string, day: number, kind: "errand" | "bounty" = "errand") {
  const c = { kind, day, npc: e.npc, title: e.title, dialogue: e.dialogue, model };
  return { content: c, hash: keccak256(toBytes(JSON.stringify(c))) as Hex };
}

/** QuestBook.createQuest arguments: formula rewards only, nothing fixed. A bounty has no time limit once taken
 *  but can be taken only until `bountyUntil` (a week). */
export function toQuest(e: Errand, contentHash: Hex, bountyUntil = 0) {
  const quest = {
    kind: bountyUntil ? BOUNTY : ERRAND, minRank: 1, week: 0, prereq: 0, factorBps: Math.round(e.factor * 10_000), xp: 0, marksMilli: 0n,
    rewardItems: [0, 0] as const, rewardQty: [0, 0] as const, rewardRecipe: 0, badge: 0,
    durationSec: bountyUntil ? 0 : e.durationHours * 3600, validUntil: bountyUntil, contentHash,
  };
  const steps = e.steps.map((s) => ({
    kind: s.kind === "gather" ? GATHER : DELIVER,
    ref: PROFS.map((p) => byKey.get(s[p].item)!.id) as [number, number, number],
    qty: PROFS.map((p) => s[p].qty) as [number, number, number],
  }));
  return { quest, steps };
}

/** The day's pool: the Mayor's own errands, newest first. The catalog's fallback errands ask every profession for
 *  the same good (a Farmer for Plank), so they only fill in while the Mayor has fewer than `min` of its own. */
export function poolFor(mine: number[], fallback: number[], max = 16, min = 4): number[] {
  const own = [...new Set(mine)];
  return (own.length >= min ? own : [...new Set([...own, ...fallback])]).slice(0, max);
}

/** The week's bounty: one bigger ask from the Mayor to every farmhand, in the errand format. */
export function bountyPrompt(recentTitles: string[], project: string): string {
  return errandPrompt(1, recentTitles, project)
    .replace(/^Write 1 errands for today\. Each errand is one NPC asking/, "Write this week's bounty: one ask from mayor_bramble to the whole valley, asking")
    .replace(`${ERRAND_MIN_MILLI_E / 1000}-${ERRAND_MAX_MILLI_E / 1000}E`, `${BOUNTY_LIMITS.min / 1000}-${BOUNTY_LIMITS.max / 1000}E`)
    .replace('"npc":"hesper|dorrit|wren|sage_mallow"', '"npc":"mayor_bramble"');
}

/** What the model is asked, with the goods each profession can actually make. Numbers only, never player text. */
export function errandPrompt(count: number, recentTitles: string[], project: string): string {
  const goods = PROFS.map((p, k) => `${p}: ${[...START[k]!].map((g) => `${g} (${Number(byKey.get(g)!.energyMilli) / 1000}E)`).join(", ")}`);
  return [
    `Write ${count} errands for today. Each errand is one NPC asking every profession for its own goods, in 1-3 steps.`,
    `Goods each profession can make (E per unit):`,
    ...goods.map((g) => `- ${g}`),
    `Rules: per profession the goods of one errand total ${ERRAND_MIN_MILLI_E / 1000}-${ERRAND_MAX_MILLI_E / 1000}E (qty × E). "gather" only for raw goods (crops, ores, logs); "deliver" for anything.`,
    `factor ${FACTOR_MIN}-${FACTOR_MAX} (bigger asks may pay up to ${FACTOR_MAX}); durationHours 24-72.`,
    project ? `The valley is restoring ${project}. Name only this project if an errand mentions the restoration; one errand may point Keepers toward its goods.` : "No Restoration Project is open yet: don't mention one.",
    recentTitles.length ? `Recent titles, don't repeat them: ${recentTitles.join("; ")}` : "",
    `JSON only: {"errands":[{"npc":"hesper|dorrit|wren|sage_mallow","title":"...","dialogue":"...","factor":1.0,"durationHours":48,"steps":[{"kind":"deliver","farmer":{"item":"<key>","qty":3},"miner":{"item":"<key>","qty":3},"woodcutter":{"item":"<key>","qty":3}}]}]}`,
  ].filter(Boolean).join("\n");
}
