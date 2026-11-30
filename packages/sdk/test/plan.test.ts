// The planner, branch by branch, on hand-made chain states: every case here once produced (or could produce) a
// batch the contracts revert, or a wasted transaction.
import { test } from "node:test";
import assert from "node:assert/strict";
import { draft } from "../src/plan.ts";
import type { State } from "../src/state.ts";

const [WHEAT, BERRY, CARROT, FLOUR, BREAD, GOLDEN_SEED, GOLDEN_PUMPKIN, COPPER_HOE, IRON_HOE, KIT, COTTON] =
  [2, 3, 5, 20, 49, 69, 75, 36, 39, 48, 4];
const NOW = 1_800_000_000;

/** A Farmer at Rank 5, Lv 1, with six empty slots and a full Ember. */
function farmer(over: Partial<State> = {}): State {
  return {
    name: "wren.ai", id: 1, owner: "0x0000000000000000000000000000000000000001", now: NOW,
    profession: 1, rank: 5, levels: [1, 1, 1], xp: { farm: 0, prof: 0, nextRank: 1e12, nextLevel: 1e12 }, ember: 100, foodLeft: 45, workSlots: 6,
    slots: Array.from({ length: 6 }, (_, slot) => ({ slot, item: 0, readyAt: 0, yieldMilli: 0 })),
    tools: [{ item: COPPER_HOE, durability: 90, maxDurability: 100 }, { item: 0, durability: 0, maxDurability: 0 }, { item: 0, durability: 0, maxDurability: 0 }],
    pack: { 1: 100_000 }, packSlots: { used: 0, capacity: 16 }, storage: { used: 0, capacity: 0 },
    orders: [], rollsToSettle: 0, rollsWaiting: 0, known: [], activeProject: 0, quests: [], logCount: 0, errandOffers: [],
    tiersToClaim: [], bundlesToClaim: [], claimableWei: "0",
    costs: { vrfFeeWei: "16000000000000", gasPriceWei: "50000000", repairMilliMarks: 5_000 },
    ...over,
  };
}
const readySlot = (slot: number, item = WHEAT, yieldMilli = 2_000) => ({ slot, item, readyAt: NOW - 1, yieldMilli });
const step = (d: ReturnType<typeof draft>, action: string) => d.steps.find((s) => s.action === action);

test("empty slots get the starter crop within Ember, no roll fee without a harvest", () => {
  const d = draft(farmer({ ember: 20 })); // Wheat costs 6 Ember a slot: three fit
  const work = step(d, "work")!;
  assert.deepEqual(work.args, ["0:s:2", "1:s:2", "2:s:2"]);
  assert.equal(work.value, undefined);
  assert.equal(d.emberAfter, 2);
});

test("a harvest carries twice the quoted roll fee (refunded beyond the quote)", () => {
  const d = draft(farmer({ slots: [readySlot(0), readySlot(1)] }));
  assert.equal(step(d, "work")!.value, (16_000_000_000_000n * 2n).toString());
  assert.deepEqual(step(d, "work")!.args, ["0:cs:2", "1:cs:2"]);
});

test("a Golden Seed alone is collected without a roll fee (collected == 0 would revert UnexpectedValue)", () => {
  const d = draft(farmer({ slots: [{ slot: 0, item: GOLDEN_SEED, readyAt: NOW - 1, yieldMilli: 1_000 }] }));
  const work = step(d, "work")!;
  assert.equal(work.value, undefined);
  assert.deepEqual(work.args, ["0:cs:2"], "the slot is replanted with the starter crop, never a Golden Seed");
});

test("no meal when today's food is used up or Ember is full (eat() would revert NothingToRestore)", () => {
  const slots = Array.from({ length: 6 }, (_, i) => readySlot(i));
  assert.equal(step(draft(farmer({ slots, ember: 10, foodLeft: 0, pack: { 1: 1000, [BREAD]: 5 } })), "eat"), undefined);
  const many = Array.from({ length: 24 }, (_, i) => readySlot(i, CARROT)); // 192 Ember wanted, Ember already full
  assert.equal(step(draft(farmer({ slots: many, workSlots: 24, ember: 100, pack: { 1: 100_000, [BREAD]: 5 } })), "eat"), undefined);
});

test("eats only what the replanting needs, from what the Pack holds", () => {
  const slots = Array.from({ length: 6 }, (_, i) => readySlot(i));
  const d = draft(farmer({ slots, ember: 20, pack: { 1: 1000, [BREAD]: 5 } }));
  const eat = step(d, "eat")!;
  assert.ok(Number(eat.args[1]) >= 1 && Number(eat.args[1]) <= 5);
  assert.ok(d.steps.indexOf(eat) < d.steps.indexOf(step(d, "work")!), "eat runs before the work batch");
});

test("a harvest that would overload the Pack stores spare goods first, else only collects", () => {
  const slots = [readySlot(0, WHEAT, 99_000)]; // 99 Wheat: one more stack
  const full = { pack: { 1: 1000, [COTTON]: 50 }, packSlots: { used: 16, capacity: 16 } };
  const stored = draft(farmer({ slots, ...full, storage: { used: 0, capacity: 8 } }));
  assert.deepEqual(step(stored, "stash")!.args, [`${COTTON}:50`]);
  assert.deepEqual(step(stored, "work")!.args, ["0:cs:2"]);
  const noRoom = draft(farmer({ slots, ...full }));
  assert.equal(step(noRoom, "stash"), undefined);
  assert.deepEqual(step(noRoom, "work")!.args, ["0:c"], "collect only: a start would revert PackOverloaded");
  assert.match(noRoom.notes.join(" "), /collecting only/);
});

test("a crop whose seed the Marks can't cover becomes the free starter crop", () => {
  const d = draft(farmer({ slots: [readySlot(0, BERRY), readySlot(1, BERRY)], pack: { 1: 2_500 } })); // Berry: 1 Mark seed, ×2
  assert.deepEqual(step(d, "work")!.args, ["0:cs:3", "1:cs:2"], "one Berry seed affordable, then Wheat");
});

test("the Keeper's crop preference applies once it is unlocked", () => {
  assert.deepEqual(step(draft(farmer({ slots: [readySlot(0)] }), { plant: ["carrot"] }), "work")!.args, ["0:cs:2"], "Carrot needs Lv 3");
  const lv3 = farmer({ slots: [readySlot(0)], levels: [3, 1, 1] });
  assert.deepEqual(step(draft(lv3, { plant: ["carrot"] }), "work")!.args, ["0:cs:5"]);
});

test("crafts what an order is missing, then delivers it; keeps what the Keeper reserved", () => {
  const order = { slot: 0, item: FLOUR, qty: 2, event: false };
  const d = draft(farmer({ orders: [order], pack: { 1: 1000, [WHEAT]: 6 } }));
  assert.deepEqual(step(d, "craft")!.args, ["1", "2"]);
  assert.deepEqual(step(d, "deliver")!.args, ["0", String(FLOUR), "2"]);
  const kept = draft(farmer({ orders: [order], pack: { 1: 1000, [WHEAT]: 6 } }), { keep: { wheat: 6 } });
  assert.equal(step(kept, "craft"), undefined);
  assert.equal(step(kept, "deliver"), undefined);
});

test("submits only quests readySteps says would move", () => {
  const quests = [{ id: 6, kind: "TUTORIAL", active: false, done: false, ready: 0, expired: false }, { id: 7, kind: "MAIN", active: true, done: false, ready: 2, expired: false }];
  assert.deepEqual(draft(farmer({ quests })).steps.filter((s) => s.action === "submit").map((s) => s.args), [["7"]]);
});

test("an errand past its time limit is dropped, never submitted, and its place counts for a new one", () => {
  const quests = [{ id: 40, kind: "MAYOR", active: true, done: false, ready: 1, expired: true }];
  const d = draft(farmer({ quests, logCount: 5, errandOffers: [41] }), { errands: "accept" });
  assert.deepEqual(d.steps.filter((s) => s.action === "abandon").map((s) => s.args), [["40"]]);
  assert.equal(step(d, "submit"), undefined, "submit would revert Expired");
  assert.deepEqual(step(d, "accept")!.args, ["41"], "the dropped errand frees a place in the full log");
});

test("settles answered rolls only when no harvest does it already", () => {
  assert.deepEqual(step(draft(farmer({ rollsToSettle: 1 })), "settle")!.args, ["1"]);
  assert.equal(step(draft(farmer({ rollsToSettle: 1, slots: [readySlot(0)] })), "settle"), undefined);
});

test("equips a better tool from the Pack, or repairs a worn one with kits and the fee", () => {
  assert.deepEqual(step(draft(farmer({ pack: { 1: 10_000, [IRON_HOE]: 1 } })), "equip")!.args, [String(IRON_HOE)]);
  const worn = { tools: [{ item: COPPER_HOE, durability: 5, maxDurability: 100 }, farmer().tools[1]!, farmer().tools[2]!] };
  assert.deepEqual(step(draft(farmer({ ...worn, pack: { 1: 10_000, [KIT]: 1 } })), "repair")!.args, ["1"]);
  const poor = draft(farmer({ ...worn, pack: { 1: 10_000 } }));
  assert.equal(step(poor, "repair"), undefined);
  assert.match(poor.notes.join(" "), /worn/);
});

test("claims finished projects' tiers and bundle rewards, and errands only when asked", () => {
  const s = farmer({ tiersToClaim: [0], bundlesToClaim: [2], errandOffers: [14, 21] });
  assert.ok(step(draft(s), "claim-tier") && step(draft(s), "claim-bundle"));
  assert.equal(step(draft(s, { claim: false }), "claim-tier"), undefined);
  assert.equal(step(draft(s), "accept"), undefined);
  assert.deepEqual(step(draft(s, { errands: "accept" }), "accept")!.args, ["14"]);
  assert.equal(step(draft({ ...s, logCount: 5 }, { errands: "accept" }), "accept"), undefined, "quest log full");
});

test("a Golden Seed slot projects a Golden Pumpkin, not another Golden Seed", () => {
  // 9 Golden Pumpkins already make one stack of 10: the new one joins it, so the full Pack stays within capacity
  const d = draft(farmer({
    slots: [{ slot: 0, item: GOLDEN_SEED, readyAt: NOW - 1, yieldMilli: 1_000 }],
    pack: { 1: 100_000, [GOLDEN_PUMPKIN]: 9 }, packSlots: { used: 16, capacity: 16 },
  }));
  assert.ok(!d.notes.some((n) => /collecting only/.test(n)));
  assert.deepEqual(step(d, "work")!.args, ["0:cs:2"]);
});

test("a delivery that needs the harvest waits when the harvest may level up an unstored board", () => {
  // 10 Wheat ready, an order for 3 Wheat the Pack can't fill yet, and the harvest's XP crosses the next level
  const s = farmer({
    slots: [readySlot(0, WHEAT, 10_000)], orders: [{ slot: 1, item: WHEAT, qty: 3, event: false }],
    xp: { farm: 0, prof: 0, nextRank: 1e12, nextLevel: 1_000 },
  });
  const d = draft(s);
  assert.equal(step(d, "deliver"), undefined, "Board.deliver would revert WrongOrder after the level-up redraw");
  assert.match(d.notes.join(" "), /next session/);
  // no level-up coming: deliver right after the harvest
  assert.deepEqual(step(draft({ ...s, xp: { ...s.xp, nextLevel: 1e12 } }), "deliver")!.args, ["1", "2", "3"]);
  // an order the Pack fills now goes first and stores the board, so the harvest's order follows safely
  const two = draft({ ...s, orders: [{ slot: 0, item: BREAD, qty: 1, event: false }, ...s.orders], pack: { 1: 100_000, [BREAD]: 1 } });
  assert.deepEqual(two.steps.map((x) => x.action), ["deliver", "work", "deliver"]);
});

test("next session counts the crops this plan starts: a slot's first cycle is 2 minutes, then the crop's own", () => {
  const fresh = farmer({ slots: farmer().slots.map((x) => ({ ...x, used: false })) });
  assert.equal(draft(fresh).nextSessionAt, NOW + 120, "the tutorial harvest is right after planting");
  assert.equal(draft(farmer({ ember: 20, slots: [readySlot(0)].map((x) => ({ ...x, used: true })) })).nextSessionAt, NOW + 14_400, "Wheat: 4 hours");
  assert.equal(draft(farmer({ ember: 0, slots: [] })).nextSessionAt, NOW + 86_400, "nothing growing: when Ember is full");
});

test("the Mayor's open bounty is mentioned, never taken on its own", () => {
  const d = draft(farmer({ bountyOffers: [31], texts: { 31: { title: "Stones for the Barn", npc: "mayor_bramble", dialogue: "..." } } }), { errands: "accept" });
  assert.match(d.notes.join(" "), /bounty this week: "Stones for the Barn" \(31\)/);
  assert.equal(step(d, "accept"), undefined, "errands: accept takes errands, not the week's bounty");
});
