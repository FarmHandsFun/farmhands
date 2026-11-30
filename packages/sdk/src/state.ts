import { encodeFunctionData, decodeFunctionResult, keccak256, maxUint256, toBytes, zeroAddress, type Address } from "viem";
import * as abis from "./generated/abis.ts";
import { items, quests, recipes } from "./catalog.ts";
import { clientFor, type Env } from "./env.ts";
import { mayorTexts, type MayorText } from "./mayor.ts";

/** Everything the planner needs about one Keeper, read straight from the chain (the source of truth): no API, so a
 *  session works whenever the chain does. Plain data, so the planner can be tested without a network. */
export interface State {
  name: string;
  id: number;
  owner: Address;
  now: number;
  profession: number;
  rank: number;
  levels: number[]; // per profession 1..3
  // XP and the next thresholds (milli-XP): orders not yet stored are drawn from the current Rank and level, so a
  // level-up mid-session redraws them and a planned delivery would no longer match (Board.deliver reverts)
  xp: { farm: number; prof: number; nextRank: number; nextLevel: number };
  ember: number; // whole Ember (may be fractional)
  foodLeft: number; // Ember food may still restore today
  workSlots: number;
  slots: { slot: number; item: number; readyAt: number; yieldMilli: number; used?: boolean }[]; // used: first cycle spent
  tools: { item: number; durability: number; maxDurability: number }[]; // per profession 1..3
  pack: Record<number, number>; // item => units in the Pack (Marks in milli-Marks)
  packSlots: { used: number; capacity: number };
  storage: { used: number; capacity: number };
  orders: { slot: number; item: number; qty: number; event: boolean }[];
  rollsToSettle: number;
  rollsWaiting: number;
  known: number[]; // recipes learned (quest, bundle, scroll, event); START/RANK/PROF_LEVEL ones are implied
  activeProject: number;
  quests: { id: number; kind: string; active: boolean; done: boolean; ready: number; expired: boolean }[];
  logCount: number;
  errandOffers: number[];
  texts?: Record<number, MayorText>; // the Mayor's titles and dialogue for its own quests, when the API has them
  bountyOffers?: number[]; // the Mayor's bounties this farmhand may still take
  tiersToClaim: number[]; // finished projects with a tier reached and not claimed
  bundlesToClaim: number[];
  claimableWei: string; // Market Row proceeds waiting for withdraw
  costs: { vrfFeeWei: string; gasPriceWei: string; repairMilliMarks: number };
}

const BRONZE = 200_000n;
const SILVER = 1_000_000n;
const GOLD = 5_000_000n;
const FOOD_CAP = 45_000;
const STORY: number[] = quests.filter((q) => q.kind === "TUTORIAL" || q.kind === "MAIN").map((q) => q.id);

export const handleOf = (name: string) => name.toLowerCase().replace(/\.ai$/, "");

export async function readState(env: Env, name: string): Promise<State> {
  const c = clientFor(env);
  const a = env.addresses;
  // cast: a table-driven helper over many ABIs; every call site names a real view
  const r = (abi: readonly unknown[], address: Address, functionName: string, args: readonly unknown[] = []) =>
    c.readContract({ abi, address, functionName, args } as any) as Promise<any>;
  const handle = handleOf(name);
  const id = Number(await r(abis.CharacterRegistryAbi, a.CharacterRegistry, "charOfName", [keccak256(toBytes(handle))]));
  if (id === 0) throw new Error(`no such farmhand "${handle}.ai" (claim one first: farmhands encode claim <profession>)`);

  const [owner, ch, rank, state, emberMilli, board, pending, block, gasPrice, questCount, logCount, offers] = await Promise.all([
    r(abis.CharacterRegistryAbi, a.CharacterRegistry, "ownerOf", [id]),
    r(abis.CharacterRegistryAbi, a.CharacterRegistry, "character", [id]),
    r(abis.CharacterRegistryAbi, a.CharacterRegistry, "farmRank", [id]),
    r(abis.GameActionsAbi, a.GameActions, "charState", [id]),
    r(abis.GameActionsAbi, a.GameActions, "emberOf", [id]),
    r(abis.BoardAbi, a.Board, "boardOf", [id]),
    r(abis.DropsAbi, a.Drops, "pending", [id]),
    c.getBlock(),
    c.getGasPrice(),
    r(abis.QuestBookAbi, a.QuestBook, "questCount"),
    r(abis.QuestBoardAbi, a.QuestBoard, "logCount", [id]),
    r(abis.QuestBookAbi, a.QuestBook, "offers", [id]),
  ]);
  const now = Number(block.timestamp);
  const prof = Number(ch.profession);
  const allQuests = Array.from({ length: Number(questCount) }, (_, i) => i + 1);
  // the VRF fee is priced at tx.gasprice; an eth_call with a gas price needs a funded sender, given here for this
  // read only (state override, nothing touches the chain)
  const quoteCall = c
    .call({
      account: zeroAddress, to: a.RandomnessRouter, gasPrice, stateOverride: [{ address: zeroAddress, balance: maxUint256 }],
      data: encodeFunctionData({ abi: abis.RandomnessRouterAbi, functionName: "quote" }),
    })
    .then((x) => decodeFunctionResult({ abi: abis.RandomnessRouterAbi, functionName: "quote", data: x.data! }));

  const [levels, slots, tools, packRows, packSlotsUsed, capacity, farm, storageCap, known, progress, ready, activeProject,
    activeBundle, repairFee, claimable, vrfFee, words] = await Promise.all([
    Promise.all([1, 2, 3].map((p) => r(abis.CharacterRegistryAbi, a.CharacterRegistry, "profLevel", [id, p]))),
    Promise.all(Array.from({ length: Number(state.workSlots) }, (_, i) => r(abis.GameActionsAbi, a.GameActions, "slotOf", [id, i]))),
    Promise.all([1, 2, 3].map((p) => r(abis.GameActionsAbi, a.GameActions, "toolOf", [id, p]))),
    Promise.all(items.map((it) => r(abis.GameItemsAbi, a.GameItems, "packOf", [owner, it.id]))),
    r(abis.GameItemsAbi, a.GameItems, "slotsUsed", [owner]),
    r(abis.GameActionsAbi, a.GameActions, "packCapacity", [state.packTier]),
    r(abis.HomesteadAbi, a.Homestead, "farm", [id]),
    r(abis.HomesteadAbi, a.Homestead, "storageCapacity", [id]),
    Promise.all(recipes.map((x) => r(abis.CharacterRegistryAbi, a.CharacterRegistry, "knows", [id, x.id]))),
    // shortcut: one progress read per quest ever made; batch by quest log once the Mayor has written thousands
    Promise.all(allQuests.map((q) => r(abis.QuestBoardAbi, a.QuestBoard, "progress", [id, q]))),
    Promise.all(allQuests.map((q) => r(abis.QuestBoardAbi, a.QuestBoard, "readySteps", [id, q]))),
    r(abis.ProjectBoardAbi, a.ProjectBoard, "activeProject"),
    r(abis.ProjectBoardAbi, a.ProjectBoard, "activeBundle"),
    r(abis.EconomyConfigAbi, a.EconomyConfig, "repairFee"),
    r(abis.GameItemsAbi, a.GameItems, "claimable", [owner]),
    quoteCall,
    Promise.all((pending as any[]).map((p) => (Number(p.collects) ? r(abis.RandomnessRouterAbi, p.router, "wordOf", [p.requestId]) : 0n))),
  ]);
  const [nextRank, nextLevel] = await Promise.all([
    r(abis.CharacterRegistryAbi, a.CharacterRegistry, "rankThreshold", [Number(rank) + 1]),
    r(abis.CharacterRegistryAbi, a.CharacterRegistry, "profThreshold", [Number(levels[prof - 1]) + 1]),
  ]);
  const projects = Array.from({ length: Number(activeProject) }, (_, i) => i);
  const bundles = Array.from({ length: Number(activeBundle) }, (_, i) => i);
  const [contributed, claimed, bDone, bGave, bClaimed] = await Promise.all([
    Promise.all(projects.map((p) => r(abis.ProjectBoardAbi, a.ProjectBoard, "contributedE", [p, id]))),
    Promise.all(projects.map((p) => r(abis.ProjectBoardAbi, a.ProjectBoard, "tierClaimed", [p, id]))),
    Promise.all(bundles.map((b) => r(abis.ProjectBoardAbi, a.ProjectBoard, "bundleCompletedAt", [b]))),
    Promise.all(bundles.map((b) => r(abis.ProjectBoardAbi, a.ProjectBoard, "bundleContributedE", [b, id]))),
    Promise.all(bundles.map((b) => r(abis.ProjectBoardAbi, a.ProjectBoard, "bundleClaimed", [b, id]))),
  ]);
  const tier = (e: bigint) => (e >= GOLD ? 3 : e >= SILVER ? 2 : e >= BRONZE ? 1 : 0);
  const today = Math.floor(now / 86_400);
  const pack: Record<number, number> = {};
  items.forEach((it, i) => {
    if (packRows[i] > 0n) pack[it.id] = Number(packRows[i]);
  });
  const kindOf = (q: number) => quests.find((x) => x.id === q)?.kind ?? "MAYOR";
  const offerIds = (offers as number[]).map(Number).filter((q) => q !== 0);
  // the Mayor's bounties are not offered like errands: find the open ones among its latest quests
  // shortcut: reads the last 50 quests past the catalog; a bounty is created weekly, so it is always among them
  const catalogLast = Math.max(...quests.map((x) => x.id));
  const latest = allQuests.filter((q) => q > catalogLast).slice(-50);
  const defs = await Promise.all(latest.map((q) => r(abis.QuestBookAbi, a.QuestBook, "quest", [q])));
  const bountyOffers = latest.filter((q, i) => {
    const d = defs[i];
    return Number(d.kind) === 2 && Number(d.minRank) <= Number(rank) && (Number(d.validUntil) === 0 || Number(d.validUntil) >= now)
      && !progress[q - 1].done && !progress[q - 1].active;
  });
  // an errand past its time limit stays in the log (and blocks a place in it) until it is abandoned
  const activeIds = allQuests.filter((q, i) => progress[i].active);
  const activeDefs = await Promise.all(activeIds.map((q) => r(abis.QuestBookAbi, a.QuestBook, "quest", [q])));
  const expired = new Set(activeIds.filter((q, i) => {
    const d = Number(activeDefs[i].durationSec);
    return d !== 0 && Number(progress[q - 1].acceptedAt) + d < now;
  }));
  const texts = await mayorTexts(env, [...offerIds, ...bountyOffers, ...allQuests.filter((q, i) => progress[i].active)]);
  return {
    name: `${handle}.ai`,
    id,
    owner,
    now,
    profession: prof,
    rank: Number(rank),
    levels: levels.map(Number),
    xp: { farm: Number(ch.farmXp), prof: Number(ch.profXp[prof - 1]), nextRank: Number(nextRank), nextLevel: Number(nextLevel) },
    ember: Number(emberMilli) / 1000,
    foodLeft: (Number(state.foodDay) === today ? FOOD_CAP - Number(state.foodToday) : FOOD_CAP) / 1000,
    workSlots: Number(state.workSlots),
    slots: slots.map((s: any, i: number) => ({ slot: i, item: Number(s.item), readyAt: Number(s.readyAt), yieldMilli: Number(s.yieldMilli), used: Boolean(s.used) })),
    tools: tools.map((t: any) => ({ item: Number(t.item), durability: Number(t.durability), maxDurability: Number(t.maxDurability) })),
    pack,
    packSlots: { used: Number(packSlotsUsed), capacity: Number(capacity) },
    storage: { used: Number(farm.storageUsed), capacity: Number(storageCap) },
    orders: (board as any[])
      .map((o, slot) => ({ slot, item: Number(o.item), qty: Number(o.qty), event: slot >= 7 }))
      .filter((o) => o.item !== 0),
    rollsToSettle: (words as bigint[]).filter((w) => w !== 0n).length,
    rollsWaiting: (pending as any[]).filter((p, i) => Number(p.collects) && words[i] === 0n).length,
    known: recipes.filter((_, i) => known[i]).map((x) => x.id),
    activeProject: Number(activeProject),
    quests: allQuests
      .map((q, i) => ({ id: q, kind: kindOf(q), active: progress[i].active, done: progress[i].done, ready: Number(ready[i]), expired: expired.has(q) }))
      .filter((q) => q.active || q.ready > 0 || (STORY.includes(q.id) && !q.done)),
    logCount: Number(logCount),
    errandOffers: offerIds,
    bountyOffers,
    texts,
    tiersToClaim: projects.filter((p) => tier(contributed[p]) > Number(claimed[p])),
    bundlesToClaim: bundles.filter((b) => bDone[b] !== 0 && bGave[b] > 0n && !bClaimed[b]),
    claimableWei: claimable.toString(),
    costs: { vrfFeeWei: vrfFee.toString(), gasPriceWei: gasPrice.toString(), repairMilliMarks: Number(repairFee) },
  };
}
