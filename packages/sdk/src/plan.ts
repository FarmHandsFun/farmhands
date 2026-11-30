import { readFileSync } from "node:fs";
import type { Address } from "viem";
import { item as itemOf, itemName, items, PROFESSIONS, questTitle, recipes } from "./catalog.ts";
import { decode } from "./decode.ts";
import { bnb, encode, type Tx } from "./encode.ts";
import { clientFor, type Env } from "./env.ts";
import { readState, type State } from "./state.ts";

/** The Keeper's standing preferences (SK-4), kept by the agent as a local JSON file. Every field is optional. */
export interface Strategy {
  plant?: string[]; // crops to prefer for planting, best first (default: replant what grew, else what orders want)
  keep?: Record<string, number>; // never deliver, craft away, eat or store below these
  craft?: boolean; // craft what an order needs from what the Pack holds (default true)
  claim?: boolean; // claim finished projects' tiers and bundle rewards (default true)
  repairBelow?: number; // repair the active tool below this share of its durability (default 0.1)
  errands?: "accept" | "suggest"; // take today's first errand, or only mention it (default "suggest")
  stash?: boolean; // store spare goods when the harvest would overload the Pack (default true)
}

/** A standing approval the Keeper wrote themselves (SK-5). Market orders are never covered, whatever it says. */
export interface Policy {
  actions: string[]; // e.g. ["work", "deliver", "eat", "submit", "settle"]
  maxBnbPerSession: string;
}
const NEVER_AUTO = new Set(["limit", "buy", "sell", "cancel", "withdraw", "donate", "deliver-any", "switch-profession", "discard", "npc-sell"]);

export interface Draft {
  action: string;
  args: string[];
  ember: number; // Ember this step spends (−) or restores (+)
  value?: string;
}
export interface Step extends Tx, Omit<Draft, "value"> {
  text: string;
  gas: string;
}
export interface Plan {
  name: string;
  id: number;
  header: string[];
  steps: Step[];
  emberAfter: number;
  costWei: string; // gas + VRF fee
  notes: string[];
  nextSessionAt: number;
  autoApprovable: boolean; // the Keeper's own standing-approval policy covers every step
}

const byId = new Map<number, (typeof items)[number]>(items.map((i) => [i.id, i]));
const E = (id: number) => Number(byId.get(id)?.energyMilli ?? 0) / 1000;
const stackOf = (id: number) => byId.get(id)?.stack ?? 0;
const MARKS = 1;
const GOLDEN_SEED = itemOf("golden_seed").id;
const GOLDEN_PUMPKIN = itemOf("golden_pumpkin").id;
const REPAIR_KIT = items.find((i) => i.cls === "KIT")!.id;
const FOODS = items.filter((i) => i.cls === "FOOD").map((i) => i.id);
const VRF_HEADROOM = 2n; // the quote moves with the wallet's gas price; any excess is refunded in the same tx
const STORAGE_EMBER = 1;
const QUEST_LOG = 5;

/** This session's steps from the chain state, in the order they must run. Pure: no network, so it is unit tested
 *  branch by branch. */
export function draft(s: State, strategy: Strategy = {}): { steps: Draft[]; notes: string[]; emberAfter: number; nextSessionAt: number } {
  const steps: Draft[] = [];
  const notes: string[] = [];
  const prof = s.profession;
  const pack = new Map<number, number>(Object.entries(s.pack).map(([k, v]) => [Number(k), v] as [number, number]));
  const have = (id: number) => pack.get(id) ?? 0;
  const keep = new Map<number, number>(Object.entries(strategy.keep ?? {}).map(([k, v]) => [itemOf(k).id, v]));
  const spare = (id: number) => Math.max(0, have(id) - (keep.get(id) ?? 0));
  const take = (id: number, q: number) => pack.set(id, have(id) - q);
  const put = (id: number, q: number) => pack.set(id, have(id) + q);
  let ember = s.ember;

  // ---- 1. rewards waiting from finished projects (no Ember)
  if (strategy.claim !== false) {
    for (const p of s.tiersToClaim) steps.push({ action: "claim-tier", args: [String(p)], ember: 0 });
    for (const b of s.bundlesToClaim) steps.push({ action: "claim-bundle", args: [String(b)], ember: 0 });
  }

  // ---- 2. the active tool: equip a better one from the Pack, else repair a worn one
  const tool = s.tools[prof - 1]!;
  const yieldOf = (id: number) => byId.get(id)?.yieldBps ?? 0;
  const better = [...pack.keys()]
    .filter((id) => yieldOf(id) > 0 && byId.get(id)!.profession === prof && have(id) > 0)
    .sort((x, y) => yieldOf(y) - yieldOf(x))[0];
  const toolYield = tool.item && tool.durability > 0 ? yieldOf(tool.item) : 0;
  if (better && yieldOf(better) > toolYield) {
    steps.push({ action: "equip", args: [String(better)], ember: 0 });
    take(better, 1);
  } else if (tool.item && tool.durability <= tool.maxDurability * (strategy.repairBelow ?? 0.1)) {
    const kits = byId.get(tool.item)!.repairKits;
    if (have(REPAIR_KIT) >= kits && have(MARKS) >= s.costs.repairMilliMarks) {
      steps.push({ action: "repair", args: [String(prof)], ember: 0 });
      take(REPAIR_KIT, kits);
      take(MARKS, s.costs.repairMilliMarks);
    } else notes.push(`${itemName(tool.item)} is worn (${tool.durability}/${tool.maxDurability}): repairing takes ${kits} Repair Kit(s) and the fee.`);
  }

  // ---- 3. what the harvest brings, and room in the Pack for it
  const ready = s.slots.filter((x) => x.item !== 0 && x.readyAt <= s.now);
  const regular = ready.filter((x) => x.item !== GOLDEN_SEED); // a Golden Seed is collected without a rare-drop roll
  const gain = new Map<number, number>();
  for (const x of ready) {
    const [id, q] = x.item === GOLDEN_SEED ? [GOLDEN_PUMPKIN, 1] : [x.item, Math.floor(x.yieldMilli / 1000)];
    gain.set(id, (gain.get(id) ?? 0) + q);
  }
  const slotsFor = (id: number, q: number) => (stackOf(id) ? Math.ceil(q / stackOf(id)) : 0);
  let packUsed = s.packSlots.used;
  const slotsAfter = () => packUsed + [...gain].reduce((n, [id, q]) => n + slotsFor(id, have(id) + q) - slotsFor(id, have(id)), 0);
  // GameActions refuses a start (and Workshop a craft) while the Pack is over capacity: one refusal reverts the batch
  if (slotsAfter() > s.packSlots.capacity && strategy.stash !== false && ember >= STORAGE_EMBER) {
    const wanted = new Set([...s.orders.map((o) => o.item), ...keep.keys(), ...FOODS, MARKS]);
    let room = s.storage.capacity - s.storage.used;
    const moved: string[] = [];
    const candidates = [...pack.keys()]
      .filter((id) => !wanted.has(id) && stackOf(id) && have(id) > 0)
      .sort((x, y) => slotsFor(y, have(y)) - slotsFor(x, have(x)));
    for (const id of candidates) {
      if (slotsAfter() <= s.packSlots.capacity) break;
      const n = slotsFor(id, have(id));
      if (n > room) continue;
      moved.push(`${id}:${have(id)}`);
      room -= n;
      packUsed -= n;
      take(id, have(id));
    }
    if (moved.length) {
      steps.push({ action: "stash", args: moved, ember: -STORAGE_EMBER });
      ember -= STORAGE_EMBER;
    }
  }
  const canStart = slotsAfter() <= s.packSlots.capacity;
  if (!canStart) notes.push(`The harvest fills the Pack (${slotsAfter()}/${s.packSlots.capacity}): collecting only. Sell, donate or store, then replant.`);

  // ---- 4. crops: the Keeper's preference, else replant what grew, else what orders want, else the starter crop
  const unlocked = (id: number) => {
    const it = byId.get(id);
    if (!it || it.cls !== "T0" || it.profession !== prof) return false;
    return it.unlockKind === 0 || (it.unlockKind === 1 && s.levels[prof - 1]! >= it.unlockValue) || (it.unlockKind === 2 && s.rank >= it.unlockValue);
  };
  const starter = items.find((i) => i.cls === "T0" && i.profession === prof && i.unlockKind === 0 && i.seedMilliMarks === 0)!.id;
  const preferred = (strategy.plant ?? []).map((k) => itemOf(k).id).filter(unlocked);
  const ordered = s.orders.filter((o) => unlocked(o.item) && have(o.item) + (gain.get(o.item) ?? 0) < o.qty).map((o) => o.item);
  const seedCost = (id: number) => byId.get(id)!.seedMilliMarks * 2; // ×2: the Guard's sink scale tops out at 2.0
  const plots = [...ready, ...s.slots.filter((x) => x.item === 0)];
  const crops = plots.map((x) => [...preferred, ...(unlocked(x.item) ? [x.item] : []), ...ordered, starter][0]!);
  const want = canStart ? crops.reduce((n, c) => n + 2 * E(c), 0) : 0;

  // ---- 5. eat when Ember can't cover it, within today's food and the Ember maximum (else eat() reverts)
  const room = Math.min(s.foodLeft, 100 - ember);
  const food = FOODS.filter((f) => spare(f) > 0).sort((x, y) => E(x) - E(y))[0]; // the plainest food first
  if (food && want > ember && room >= 1) {
    const each = (E(food) * byId.get(food)!.restoreBps) / 10_000;
    const qty = Math.min(spare(food), Math.ceil((Math.min(want, 100) - ember) / each));
    const gained = Math.min(qty * each, room);
    steps.push({ action: "eat", args: [String(food), String(qty)], ember: gained });
    take(food, qty);
    ember += gained;
  }

  // ---- orders. Orders not stored yet are drawn from the current Rank and level: an XP gain that levels up
  // before a delivery redraws them and Board.deliver reverts (WrongOrder). The first delivery stores the whole
  // board, so deliveries go first, and a later one only when no level-up can come before it.
  const BONUS = 1.6; // the most XP can be multiplied (Fresh Ember +50%, Hearth +10%): plan for the worst case
  let farmXp = s.xp.farm;
  let profXp = s.xp.prof;
  let stored = false;
  const gainXp = (farm: number, profession = 0) => {
    farmXp += farm * BONUS;
    profXp += profession * BONUS;
  };
  const boardStable = () => stored || (farmXp < s.xp.nextRank && profXp < s.xp.nextLevel);
  const delivered = new Set<number>();
  const deliver = (o: (typeof s.orders)[number]) => {
    if (delivered.has(o.slot) || spare(o.item) < o.qty || !boardStable()) return false;
    steps.push({ action: "deliver", args: [String(o.slot), String(o.item), String(o.qty)], ember: 0 });
    take(o.item, o.qty);
    delivered.add(o.slot);
    stored = true;
    gainXp((E(o.item) * o.qty * 1000) / 2); // deliver: Farm Rank XP = E / 2
    return true;
  };
  const knows = (r: (typeof recipes)[number]) =>
    r.source === 0 || (r.source === 1 && s.rank >= r.sourceValue) || (r.source === 2 && s.levels[r.profession - 1]! >= r.sourceValue)
    || (r.source === 4 && r.sourceValue !== 0 && s.activeProject >= r.sourceValue) || s.known.includes(r.id);
  /** Crafts what an order is missing from what the Pack holds now (Workshop refuses while overloaded). */
  const craftFor = (o: (typeof s.orders)[number]) => {
    const short = o.qty - spare(o.item);
    const r = recipes.find((x) => x.output === o.item);
    if (!r || short <= 0 || strategy.craft === false || s.packSlots.used > s.packSlots.capacity || !knows(r)) return;
    if (r.station === 0 && r.profession !== prof) return; // a processing station belongs to one profession
    const times = Math.ceil(short / r.outQty);
    const inputs = r.inItems.map((id, k) => [id, r.inQty[k]! * times] as const).filter(([id]) => id !== 0);
    if (ember < r.energy * times || !inputs.every(([id, q]) => spare(id) >= q)) return;
    steps.push({ action: "craft", args: [String(r.id), String(times)], ember: -r.energy * times });
    ember -= r.energy * times;
    for (const [id, q] of inputs) take(id, q);
    put(o.item, r.outQty * times);
    if (r.station === 0) gainXp(r.energy * times * 1000, r.energy * times * 1000);
    else gainXp((E(o.item) * r.outQty * times * 1000) / 5); // workbench: Farm Rank XP = 0.2 × output E
  };
  for (const o of s.orders) deliver(o); // what the Pack fills already: stores the board before any XP
  for (const o of s.orders) if (!delivered.has(o.slot)) {
    craftFor(o);
    deliver(o);
  }

  // ---- 6. the work batch (a crop whose seed the Marks can't cover becomes the free starter crop)
  const ops: string[] = [];
  let need = 0;
  let marks = have(MARKS);
  plots.forEach((x, i) => {
    const crop = seedCost(crops[i]!) <= marks ? crops[i]! : starter;
    const start = canStart && ember - need >= 2 * E(crop);
    if (start) {
      need += 2 * E(crop);
      marks -= seedCost(crop);
    }
    if (x.item !== 0) ops.push(start ? `${x.slot}:cs:${crop}` : `${x.slot}:c`);
    else if (start) ops.push(`${x.slot}:s:${crop}`);
  });
  pack.set(MARKS, marks);
  for (const [id, q] of gain) put(id, q);
  if (ops.length) {
    const fee = regular.length ? (BigInt(s.costs.vrfFeeWei) * VRF_HEADROOM).toString() : undefined;
    steps.push({ action: "work", args: ops, ember: -need, ...(fee ? { value: fee } : {}) });
    ember -= need;
    gainXp(need * 1000, need * 1000); // work: profession and Farm Rank XP = Ember spent
  }
  for (const o of s.orders) {
    if (delivered.has(o.slot) || spare(o.item) < o.qty) continue;
    if (!deliver(o)) notes.push(`Order slot ${o.slot} (${o.qty} × ${itemName(o.item)}) can be filled after this harvest: next session (a level-up may redraw it).`);
  }

  // ---- 8. quests: errands, then submit only what would clear a step (QuestBoard.readySteps)
  const offer = s.errandOffers.find((q) => !s.quests.some((x) => x.id === q && x.active));
  // errands past their time limit can't be handed in and hold a place in the log: drop them first
  const stale = s.quests.filter((q) => q.expired);
  for (const q of stale) steps.push({ action: "abandon", args: [String(q.id)], ember: 0 });
  if (stale.length) notes.push(`${stale.length} errand(s) ran out of time: the plan drops them to free the quest log.`);
  if (offer && strategy.errands === "accept" && s.logCount - stale.length < QUEST_LOG) steps.push({ action: "accept", args: [String(offer)], ember: 0 });
  else if (s.errandOffers.length) {
    notes.push(`Errands today: ${s.errandOffers.map((q) => `"${s.texts?.[q]?.title ?? questTitle(q)}" (${q})`).join(", ")}. Take one with: encode accept <id>.`);
  }
  if (s.bountyOffers?.length) {
    notes.push(`The Mayor's bounty this week: ${s.bountyOffers.map((q) => `"${s.texts?.[q]?.title ?? questTitle(q)}" (${q})`).join(", ")}. See it with: quest <id>; take it with: encode accept <id>.`);
  }
  for (const q of s.quests) if (q.ready > 0 && !q.expired) steps.push({ action: "submit", args: [String(q.id)], ember: 0 });

  // ---- 9. rare finds: a work call with a harvest settles them itself; otherwise settle on its own
  if (s.rollsToSettle > 0 && !regular.length) steps.push({ action: "settle", args: [String(s.id)], ember: 0 });
  if (s.rollsToSettle > 0) notes.push(`${s.rollsToSettle} rare-drop roll(s) answered: their finds land this session.`);
  if (s.rollsWaiting > 0) notes.push(`${s.rollsWaiting} roll(s) still waiting for their random word: finds come next session.`);
  if (BigInt(s.claimableWei) > 0n) notes.push(`${bnb(s.claimableWei)} of Market Row proceeds wait: encode withdraw (needs its own yes).`);
  if (prof === 1 && have(GOLDEN_SEED) > 0) notes.push("A Golden Seed is in the Pack: encode golden-seed <slot> plants it on an empty slot (a day for a Golden Pumpkin).");
  // come back when the first crop is ready, counting what this plan starts (a slot's very first cycle is 2 minutes,
  // GameActions.FIRST_CYCLE; event and bonus speed-ups are left out, so this errs late), or when Ember is full
  const readyAt = new Map(s.slots.filter((x) => x.item !== 0).map((x) => [x.slot, x.readyAt]));
  for (const op of steps.find((x) => x.action === "work")?.args ?? []) {
    const [slot, act, crop] = op.split(":");
    if (!act!.includes("s")) readyAt.delete(Number(slot));
    else readyAt.set(Number(slot), s.now + (s.slots[Number(slot)]!.used === false ? 120 : itemOf(Number(crop)).cycleSec));
  }
  const growing = [...readyAt.values()].filter((t) => t > s.now);
  const nextSessionAt = Math.min(s.now + Math.ceil(((100 - ember) * 86_400) / 100), ...growing);
  return { steps, notes, emberAfter: ember, nextSessionAt };
}

// conservative gas when a step can't be estimated on its own (it depends on an earlier step, or no --from)
const GAS: Record<string, bigint> = { eat: 90_000n, deliver: 250_000n, craft: 250_000n, submit: 250_000n, settle: 600_000n, stash: 200_000n };
const workGas = (ops: number, rolls: number) => 150_000n + 80_000n * BigInt(ops) + 550_000n * BigInt(rolls);

/** The Session Plan: chain state -> steps -> transactions, each read back in words, with a gas estimate. */
export async function plan(env: Env, name: string, opts: { policy?: string; strategy?: string; from?: Address } = {}): Promise<Plan> {
  const s = await readState(env, name);
  if (opts.from && opts.from.toLowerCase() !== s.owner.toLowerCase()) throw new Error(`--from is not the wallet that owns ${s.name}`);
  const strategy: Strategy = opts.strategy ? JSON.parse(readFileSync(opts.strategy, "utf8")) : {};
  const d = draft(s, strategy);
  const client = clientFor(env);
  const steps: Step[] = [];
  for (const x of d.steps) {
    const tx = await encode(env, x.action, x.args, { value: x.value });
    const floor = x.action === "work" ? workGas(x.args.length, s.rollsToSettle) : (GAS[x.action] ?? 200_000n);
    // a step that runs on today's state estimates exactly; one that needs an earlier step falls back to the floor
    const est = opts.from
      ? await client.estimateGas({ account: opts.from, to: tx.to, data: tx.data, value: BigInt(tx.value) }).catch(() => 0n)
      : 0n;
    const gas = est > floor ? (est * 12n) / 10n : floor;
    steps.push({ ...tx, ...x, text: decode(env, tx.to, tx.data, tx.value).text, gas: gas.toString() });
  }
  const cost = steps.reduce((v, x) => v + BigInt(x.gas) * BigInt(s.costs.gasPriceWei) + BigInt(x.value ?? "0"), 0n);
  const policy: Policy | undefined = opts.policy ? JSON.parse(readFileSync(opts.policy, "utf8")) : undefined;
  // a standing approval needs real estimates (--from), and never covers the market or giving things away
  const auto = !!policy && !!opts.from && steps.length > 0
    && steps.every((x) => !NEVER_AUTO.has(x.action) && policy.actions.includes(x.action))
    && cost <= BigInt(Math.round(Number(policy.maxBnbPerSession) * 1e18));
  if (policy && !opts.from) d.notes.push("A standing approval needs --from (real gas estimates): asking as usual.");
  const prof = s.profession;
  const tool = s.tools[prof - 1]!;
  return {
    name: s.name,
    id: s.id,
    header: [
      `SESSION PLAN — ${s.name} (${PROFESSIONS[prof - 1]} Lv ${s.levels[prof - 1]}, Rank ${s.rank}${tool.item ? `, ${itemName(tool.item)} ${tool.durability}/${tool.maxDurability}` : ", no tool"})`,
      `Ember: ${s.ember.toFixed(0)}/100   Pack: ${s.packSlots.used}/${s.packSlots.capacity}${s.packSlots.used > s.packSlots.capacity ? " (overloaded)" : ""}   Ready: ${s.slots.filter((x) => x.item && x.readyAt <= s.now).length}/${s.slots.length}   Orders: ${s.orders.length}`,
    ],
    steps,
    emberAfter: d.emberAfter,
    costWei: cost.toString(),
    notes: d.notes,
    nextSessionAt: d.nextSessionAt,
    autoApprovable: auto,
  };
}

export function renderPlan(p: Plan): string {
  const lines = [...p.header, ""];
  p.steps.forEach((x, i) => {
    const e = x.ember ? `   ${x.ember > 0 ? "+" : "−"}${Math.abs(x.ember).toFixed(0)} Ember` : "";
    lines.push(`Tx ${i + 1} — ${x.contract}.${x.fn}`, `  ${x.text}${e}`);
  });
  if (!p.steps.length) lines.push("Nothing to do right now.");
  const next = new Date(p.nextSessionAt * 1000).toISOString().slice(11, 16);
  lines.push(
    "",
    `Ember after: ${p.emberAfter.toFixed(0)}/100   Cost: ~${bnb(p.costWei)} (${p.steps.some((x) => x.value !== "0") ? "gas + rare-drop roll, excess refunded" : "gas"})`,
    ...p.notes.map((n) => `Note: ${n}`),
    `Next session: ~${next} UTC`,
    p.autoApprovable ? "Covered by your standing approval." : "Proceed? (yes / change)",
  );
  return lines.join("\n");
}
