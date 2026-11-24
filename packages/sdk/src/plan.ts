import { readFileSync } from "node:fs";
import type { Address } from "viem";
import * as abis from "./generated/abis.ts";
import { itemName, items, PROFESSIONS, questTitle } from "./catalog.ts";
import { decode } from "./decode.ts";
import { bnb, encode, type Tx } from "./encode.ts";
import { api, clientFor, type Env } from "./env.ts";

export interface Step extends Tx {
  action: string;
  args: string[];
  text: string;
  ember: number; // Ember this step spends (−) or restores (+)
}

export interface Plan {
  name: string;
  id: number;
  header: string[];
  steps: Step[];
  emberAfter: number;
  costWei: string; // gas estimate + VRF fee
  notes: string[];
  nextSessionAt: number;
  autoApprovable: boolean; // the Keeper's own standing-approval policy covers every step
}

/** A standing approval the Keeper wrote themselves (SK-5). Market orders are never covered, whatever it says. */
export interface Policy {
  actions: string[]; // e.g. ["work", "deliver", "eat", "submit", "settle"]
  maxBnbPerSession: string;
}
const NEVER_AUTO = new Set(["limit", "buy", "sell", "cancel", "withdraw", "donate", "deliver-any", "switch-profession", "discard", "npc-sell"]);

const GAS: Record<string, bigint> = { work: 450_000n, deliver: 250_000n, eat: 90_000n, submit: 150_000n, settle: 200_000n };
const VRF_HEADROOM = 125n; // % of the quoted VRF fee sent: the quote moves with gas price, any excess is refunded
const FOODS = items.filter((i) => i.cls === "FOOD").map((i) => i.id);
const MARKS = 1;
const stackOf = (id: number) => items.find((i) => i.id === id)?.stack ?? 0;

/** Builds this session's plan from the live state: collect and replant ready slots, deliver orders the Pack can
 *  fill, eat when Ember runs short, check quests, and settle rare-drop rolls. Nothing here signs or sends. */
export async function plan(env: Env, name: string, opts: { policy?: string; from?: Address } = {}): Promise<Plan> {
  const { policy: policyFile, from } = opts;
  const pc = await api(env, `/api/farmhand/${encodeURIComponent(name)}/plan-context`);
  const client = clientFor(env);
  const prof = pc.profession as number;
  const steps: Step[] = [];
  const notes: string[] = [];
  const pack = new Map<number, number>(pc.pack.map((b: any) => [b.item, Number(b.pack)]));
  let ember = Number(pc.ember);

  const energy = new Map<number, number>();
  const eOf = async (id: number) => {
    if (!energy.has(id)) {
      const it = await client.readContract({ abi: abis.ItemRegistryAbi, address: env.addresses.ItemRegistry, functionName: "item", args: [id] });
      energy.set(id, Number(it.energyMilli) / 1000);
    }
    return energy.get(id)!;
  };
  const add = async (action: string, args: string[], spend: number, extra: { value?: string } = {}) => {
    const tx = await encode(env, action, args, extra);
    steps.push({ ...tx, action, args, ember: spend, text: decode(env, tx.to, tx.data, tx.value).text });
  };

  // ---- work batch: collect every ready slot, replant it (and empty slots) with what grew there, within Ember
  const mine = (id: number) => items.find((i) => i.id === id)?.profession === PROFESSIONS[prof - 1];
  const starter = items.find((i) => i.cls === "T0" && mine(i.id))!.id; // free seed: always plantable
  let marksLeft = pack.get(MARKS) ?? 0; // milli-Marks, spent slot by slot below
  const seed = new Map<number, number>();
  const cropFor = async (s: any) => {
    if (s.item === 0 || !mine(s.item)) return starter;
    if (!seed.has(s.item)) {
      const d = await client.readContract({ abi: abis.ItemRegistryAbi, address: env.addresses.ItemRegistry, functionName: "details", args: [s.item] });
      seed.set(s.item, Number(d.seedMilliMarks) * 2); // ×2: the Guard's sink scale tops out at 2.0
    }
    return s.item;
  };
  const ready = pc.slots.filter((s: any) => s.ready);
  const harvest = new Map(pack);
  for (const s of ready) harvest.set(s.item, (harvest.get(s.item) ?? 0) + Math.floor(s.yieldMilli / 1000));
  // GameActions refuses a start while the Pack is over capacity, and one refusal reverts the whole batch
  const slotsAfter = pc.packSlots.used + [...harvest].reduce((n, [id, q]) => {
    const st = stackOf(id);
    return n + (st ? Math.ceil(q / st) - Math.ceil((pack.get(id) ?? 0) / st) : 0);
  }, 0);
  const canStart = slotsAfter <= pc.packSlots.capacity;
  if (!canStart) notes.push(`The harvest fills the Pack (${slotsAfter}/${pc.packSlots.capacity}): collecting only. Sell, donate or store, then replant.`);
  const plots = [...ready, ...pc.slots.filter((s: any) => s.item === 0)];
  const crops = await Promise.all(plots.map(cropFor));
  const costs = await Promise.all(crops.map(async (c) => (await eOf(c)) * 2));
  const starterCost = (await eOf(starter)) * 2;
  // eat first when Ember can't cover the replanting (GameActions stops early instead of wasting food)
  const want = canStart ? costs.reduce((a, c) => a + c, 0) : 0;
  const food = FOODS.find((f) => (pack.get(f) ?? 0) > 0);
  if (food && want > ember) {
    const d = await client.readContract({ abi: abis.ItemRegistryAbi, address: env.addresses.ItemRegistry, functionName: "details", args: [food] });
    const each = ((await eOf(food)) * Number(d.restoreBps)) / 10_000;
    const qty = Math.min(pack.get(food)!, Math.ceil((want - ember) / each));
    await add("eat", [String(food), String(qty)], 0);
    const gain = Math.min(qty * each, 45, 100 - ember); // 45 Ember of food a day at most
    steps.at(-1)!.ember = gain;
    ember += gain;
    pack.set(food, pack.get(food)! - qty);
  }
  const ops: string[] = [];
  let need = 0;
  plots.forEach((s: any, i: number) => {
    // a crop whose seed the Marks can't cover falls back to the free starter crop (one short seed reverts the batch)
    if ((seed.get(crops[i]!) ?? 0) > marksLeft) [crops[i], costs[i]] = [starter, starterCost];
    const start = canStart && ember - need >= costs[i]!;
    if (start) {
      need += costs[i]!;
      marksLeft -= seed.get(crops[i]!) ?? 0;
    }
    if (s.ready) ops.push(start ? `${s.slot}:cs:${crops[i]}` : `${s.slot}:c`);
    else if (start) ops.push(`${s.slot}:s:${crops[i]}`);
  });
  for (const [id, q] of harvest) pack.set(id, q);
  if (ops.length) {
    const vrf = (BigInt(pc.costs.vrfFeeWei) * VRF_HEADROOM) / 100n;
    await add("work", ops, -need, ready.length ? { value: vrf.toString() } : {});
    ember -= need;
  }
  const collects = ready.length;

  // ---- orders the Pack can fill once the harvest is in
  for (const o of pc.orders) {
    if ((pack.get(o.item) ?? 0) < o.qty) continue;
    pack.set(o.item, pack.get(o.item)! - o.qty);
    await add("deliver", [String(o.slot), String(o.item), String(o.qty)], 0);
  }

  // ---- quests: only submits the chain accepts right now (simulated from the Keeper's wallet when given)
  const questIds: number[] = [...pc.quests.story.map((q: any) => q.questId), ...pc.quests.active.map((q: any) => q.questId)];
  if (!from && questIds.length) notes.push("Quests not checked: pass --from <your wallet> to simulate submits.");
  for (const q of from ? questIds : []) {
    const ok = await client
      .simulateContract({ account: from, abi: abis.QuestBoardAbi, address: env.addresses.QuestBoard, functionName: "submit", args: [q] })
      .then(() => true, () => false);
    if (ok) await add("submit", [String(q)], 0);
  }
  if (pc.quests.errandOffers.length) {
    notes.push(`Errands offered today: ${pc.quests.errandOffers.map((q: number) => `"${questTitle(q)}" (${q})`).join(", ")}. Accept one with: encode accept <id>.`);
  }

  // ---- rare finds: a work call settles them itself; otherwise settle on its own (cek rare find)
  if (pc.rollsToSettle > 0 && !collects) await add("settle", [String(pc.id)], 0);
  if (pc.rollsToSettle > 0) notes.push(`${pc.rollsToSettle} rare-drop roll(s) ready: their finds land in this session.`);

  const gas = steps.reduce((g, s) => g + (GAS[s.action] ?? 200_000n), 0n);
  const cost = gas * BigInt(pc.costs.gasPriceWei) + steps.reduce((v, s) => v + BigInt(s.value), 0n);
  const policy: Policy | undefined = policyFile ? JSON.parse(readFileSync(policyFile, "utf8")) : undefined;
  const auto = !!policy && steps.length > 0 && steps.every((s) => !NEVER_AUTO.has(s.action) && policy.actions.includes(s.action))
    && cost <= BigInt(Math.round(Number(policy.maxBnbPerSession) * 1e18));
  const tool = pc.tools[prof - 1];
  return {
    name: pc.name,
    id: pc.id,
    header: [
      `SESSION PLAN — ${pc.name} (${PROFESSIONS[prof - 1]} Lv ${pc.levels[prof - 1]}, Rank ${pc.rank}${tool.item ? `, ${itemName(tool.item)} ${tool.durability}/${tool.maxDurability}` : ", no tool"})`,
      `Ember: ${Number(pc.ember).toFixed(0)}/100   Pack: ${pc.packSlots.used}/${pc.packSlots.capacity}${pc.packSlots.used > pc.packSlots.capacity ? " (overloaded)" : ""}   Ready: ${pc.readySlots}/${pc.slots.length}   Orders: ${pc.orders.length}`,
    ],
    steps,
    emberAfter: ember,
    costWei: cost.toString(),
    notes,
    nextSessionAt: pc.nextSessionAt,
    autoApprovable: auto,
  };
}

export function renderPlan(p: Plan): string {
  const lines = [...p.header, ""];
  p.steps.forEach((s, i) => {
    const e = s.ember ? `${s.ember > 0 ? "+" : "−"}${Math.abs(s.ember).toFixed(0)} Ember` : "";
    lines.push(`Tx ${i + 1} — ${s.contract}.${s.fn}`, `  ${s.text}${e ? `   ${e}` : ""}`);
  });
  if (!p.steps.length) lines.push("Nothing to do right now.");
  const next = new Date(p.nextSessionAt * 1000).toISOString().slice(11, 16);
  lines.push(
    "",
    `Ember after: ${p.emberAfter.toFixed(0)}/100   Cost: ~${bnb(p.costWei)} (gas + rare-drop roll)`,
    ...p.notes.map((n) => `Note: ${n}`),
    `Next session: ~${next} UTC`,
    p.autoApprovable ? "Covered by your standing approval." : "Proceed? (yes / change)",
  );
  return lines.join("\n");
}
