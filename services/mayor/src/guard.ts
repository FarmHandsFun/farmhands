// Economy Guard and NPC Director: the day's decree. The model reads seven days of valley numbers and proposes at
// most two parameter moves and five Notice Board weights, each with a reason; this file holds them to the same
// fences EconomyConfig enforces in LIVE mode (inside [min, max], ±10% a day, one change a day). medianRank is not
// the model's call: it is the valley's measured median Farm Rank, moved at most 3 a day.
// In SHADOW mode (the first mainnet week) the contract only records proposals, so they can be compared with the
// simulation before the Guard goes live.
import { keccak256, toBytes, type Hex } from "viem";
import { z } from "zod";
import { item as itemOf } from "@farmhands/cli/catalog";

// EconomyConfig.Param, in order
export const PARAMS = ["C", "F", "TAU_SCALE", "SINK_SCALE", "DROP_SCALE", "WATER_POWER", "MEDIAN_RANK", "QUEST_CAP"] as const;
const MEANS: Record<string, string> = {
  C: "NPC shop price multiplier on E (ceiling)", F: "NPC collector price multiplier on E (floor)",
  TAU_SCALE: "scales how much the Notice Board asks for", SINK_SCALE: "scales seed, reroll, repair, listing and decor fees",
  DROP_SCALE: "scales rare-drop chances", WATER_POWER: "Old Mill bonus for Flour and Plank",
  QUEST_CAP: "weekly quest Marks per farmhand, as a share of the Notice Board faucet",
};
const MAX_STEP_BPS = 1_000, MEDIAN_RANK_STEP = 3, WEIGHT_MIN = 2_500, WEIGHT_MAX = 40_000; // EconomyConfig
const BANNED = /\b(earn|earnings|profit|passive income|roi|invest|investment|jackpot|gamble|guaranteed|airdrop|token|crypto|wallet|bnb|binance)\b/i;

export interface Bounded { value: number; min: number; max: number; lastEpoch: number }
export interface Stats {
  day: number; activeLast7Days: number; medianRank: number;
  marks7d: { minted: string; burned: string };
  market7d: { item: number; fills: number; qty: number; avgPriceWei: string }[];
  boardPool: { item: number; weightBps: number; minRank: number }[];
}

const Proposal = z.object({ param: z.enum(PARAMS), value: z.number().int(), reason: z.string().min(10).max(300) }).strict();
const Weight = z.object({ item: z.string(), weightBps: z.number().int(), reason: z.string().min(10).max(300) }).strict();
export const Decree = z.object({
  summary: z.string().min(10).max(500),
  params: z.array(Proposal).max(2),
  weights: z.array(Weight).max(5),
}).strict();
export type Decree = z.infer<typeof Decree>;

const within = (from: number, to: number) => Math.abs(to - from) * 10_000 <= from * MAX_STEP_BPS;

/** Drops every proposal that EconomyConfig would refuse (or that the model has no business making). */
export function checkDecree(raw: unknown, params: Bounded[], weights: Map<number, number>, epoch: number) {
  const parsed = Decree.safeParse(raw);
  if (!parsed.success) return { decree: null, issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) };
  const d = parsed.data;
  const issues: string[] = [];
  for (const text of [d.summary, ...d.params.map((p) => p.reason), ...d.weights.map((w) => w.reason)]) {
    if (BANNED.test(text) || /https?:|www\.|@/.test(text)) issues.push(`"${text.slice(0, 60)}…" uses words or links the valley never uses`);
  }
  if (issues.length) return { decree: null, issues };
  const seen = new Set<string>();
  const ps = d.params.filter((p) => {
    const b = params[PARAMS.indexOf(p.param)]!;
    const bad = p.param === "MEDIAN_RANK" ? "medianRank is measured, not proposed"
      : seen.has(p.param) ? "proposed twice"
      : p.value < b.min || p.value > b.max ? `outside [${b.min}, ${b.max}]`
      : !within(b.value, p.value) ? `more than ±10% from ${b.value}`
      : b.lastEpoch === epoch + 1 ? "already changed today"
      : p.value === b.value ? "no change" : "";
    seen.add(p.param);
    if (bad) issues.push(`${p.param} → ${p.value}: ${bad}`);
    return !bad;
  });
  const ws = d.weights.flatMap((w) => {
    let id: number;
    try { id = itemOf(w.item).id; } catch { issues.push(`${w.item}: unknown item`); return []; }
    const now = weights.get(id);
    const bad = now === undefined ? "not a Notice Board item"
      : w.weightBps < WEIGHT_MIN || w.weightBps > WEIGHT_MAX ? `outside [${WEIGHT_MIN}, ${WEIGHT_MAX}]`
      : !within(now, w.weightBps) ? `more than ±10% from ${now}` : w.weightBps === now ? "no change" : "";
    if (bad) { issues.push(`${w.item} → ${w.weightBps}: ${bad}`); return []; }
    return [{ id, ...w }];
  });
  return { decree: { summary: d.summary, params: ps, weights: ws }, issues };
}

/** The measured median Farm Rank, as far as today's step allows. */
export function medianRankTarget(b: Bounded, measured: number, epoch: number): number | null {
  if (b.lastEpoch === epoch + 1) return null;
  const want = Math.min(Math.max(measured, b.min), b.max);
  const step = Math.max(-MEDIAN_RANK_STEP, Math.min(MEDIAN_RANK_STEP, want - b.value));
  return step === 0 ? null : b.value + step;
}

export function decreePrompt(params: Bounded[], stats: Stats, weights: Map<number, number>): string {
  const name = (id: number) => { try { return itemOf(id).key; } catch { return `item ${id}`; } };
  return [
    `Economy Guard and NPC Director: today's decree. You see only numbers. Keep the valley steady: Marks flowing in and out`,
    `in balance, Notice Board demand spread across goods, prices on Market Row sane. Changing nothing is a fine answer.`,
    `Parameters (value, allowed range, ×10000 = 1.0; at most ±10% from today's value):`,
    ...PARAMS.filter((p) => p !== "MEDIAN_RANK").map((p) => {
      const b = params[PARAMS.indexOf(p)]!;
      return `- ${p} = ${b.value} [${b.min}, ${b.max}]: ${MEANS[p]}`;
    }),
    `Last 7 days: ${stats.activeLast7Days} active farmhands, median Farm Rank ${stats.medianRank}, Marks minted ${Number(stats.marks7d.minted) / 1000}, burned ${Number(stats.marks7d.burned) / 1000}.`,
    `Market Row (item: fills, qty, average price in gwei): ${stats.market7d.map((m) => `${name(m.item)}: ${m.fills}, ${m.qty}, ${(Number(m.avgPriceWei) / 1e9).toFixed(0)}`).join("; ") || "no trades"}.`,
    `Notice Board weights (×10000 = normal, allowed ${WEIGHT_MIN}-${WEIGHT_MAX}, at most ±10% a day): ${[...weights].map(([id, w]) => `${name(id)} ${w}`).join(", ")}.`,
    `JSON only: {"summary":"one short paragraph for the Keepers, in the Mayor's voice","params":[{"param":"SINK_SCALE","value":10500,"reason":"..."}],"weights":[{"item":"<key>","weightBps":11000,"reason":"..."}]}`,
    `At most 2 params and 5 weights. Empty lists are fine.`,
  ].join("\n");
}

export function decreeContent(d: NonNullable<ReturnType<typeof checkDecree>["decree"]>, median: number | null, model: string, day: number) {
  const c = {
    kind: "decree", day, summary: d.summary, model,
    params: d.params.map((p) => ({ param: p.param, value: p.value, reason: p.reason })),
    weights: d.weights.map((w) => ({ item: w.item, weightBps: w.weightBps, reason: w.reason })),
    medianRank: median,
  };
  return { content: c, hash: keccak256(toBytes(JSON.stringify(c))) as Hex };
}
