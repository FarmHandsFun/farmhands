// The validator is the Mayor's fence before the contract's: every case here is something a model has written or
// could write, and must never reach the chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { check, content, poolFor, startGoods, toQuest, validate, type Errand } from "../src/errands.ts";

const good: Errand = {
  npc: "hesper", title: "Morning Loaves", dialogue: "The oven is warm and the bins are bare. Could you bring a little something?",
  factor: 1.1, durationHours: 48,
  steps: [{ kind: "deliver", farmer: { item: "wheat", qty: 10 }, miner: { item: "stone", qty: 10 }, woodcutter: { item: "wood", qty: 10 } }],
};
const step = (farmer: string, qty = 5, kind: "deliver" | "gather" = "deliver") =>
  ({ kind, farmer: { item: farmer, qty }, miner: { item: "stone", qty: 10 }, woodcutter: { item: "wood", qty: 10 } });

test("a new farmhand's goods: own crops and what start recipes make of them, nothing locked", () => {
  const farmer = startGoods(1);
  assert.ok(farmer.has("wheat") && farmer.has("flour") && farmer.has("bread"));
  assert.ok(!farmer.has("carrot"), "Carrot unlocks at Lv 3");
  assert.ok(!farmer.has("carrot_soup"), "the errand that asked a Lv 2 Farmer for Carrot Soup");
  assert.ok(!farmer.has("stone"), "another profession's goods");
  assert.ok(startGoods(2).has("cut_stone") && startGoods(3).has("plank"));
});

test("a sound errand passes and becomes a formula-only ERRAND", () => {
  assert.deepEqual(check(good), []);
  const { quest, steps } = toQuest(good, content(good, "m", 1).hash);
  assert.equal(quest.kind, 3);
  assert.equal(quest.factorBps, 11_000);
  assert.equal(quest.marksMilli, 0n);
  assert.equal(quest.xp, 0);
  assert.deepEqual(quest.rewardItems, [0, 0]);
  assert.equal(quest.durationSec, 48 * 3600);
  assert.deepEqual(steps[0]!.qty, [10, 10, 10]);
});

test("locked, foreign, unknown and oversized goods are refused", () => {
  assert.match(check({ ...good, steps: [step("carrot_soup", 1)] }).join(), /can't make carrot_soup/);
  assert.match(check({ ...good, steps: [step("stone")] }).join(), /can't make stone/);
  assert.match(check({ ...good, steps: [step("unobtainium")] }).join(), /unknown item/);
  assert.match(check({ ...good, steps: [step("bread", 99)] }).join(), /the most is 120E/);
  assert.match(check({ ...good, steps: [step("wheat", 1)] }).join(), /at least 20E/);
  assert.match(check({ ...good, steps: [step("flour", 5, "gather")] }).join(), /crafted, not gathered/);
});

test("words the valley never uses, links and handles are refused", () => {
  assert.match(check({ ...good, dialogue: "Bring wheat and earn a fortune!" }).join(), /never uses/);
  assert.match(check({ ...good, title: "Airdrop Bread" }).join(), /never uses/);
  assert.match(check({ ...good, dialogue: "See https://example.com for more bread." }).join(), /link/);
});

test("the schema refuses fixed rewards, out-of-range factors and unknown fields", () => {
  assert.equal(validate({ errands: [{ ...good, factor: 1.5 }] }).errands.length, 0);
  assert.equal(validate({ errands: [{ ...good, marks: 500 }] }).errands.length, 0, "no fixed Marks field");
  assert.equal(validate({ errands: [{ ...good, npc: "mayor_bramble" }] }).errands.length, 0);
  assert.equal(validate("not an object").errands.length, 0);
});

test("one bad errand doesn't sink the others; duplicates are dropped", () => {
  const r = validate({ errands: [good, { ...good, title: "Pie", steps: [step("carrot")] }, { ...good }] });
  assert.equal(r.errands.length, 1);
  assert.ok(r.issues.some((i) => /duplicate/.test(i)) && r.issues.some((i) => /carrot/.test(i)));
});

test("the content hash covers the words, so a changed dialogue is a different hash", () => {
  assert.notEqual(content(good, "m", 1).hash, content({ ...good, dialogue: good.dialogue + "!" }, "m", 1).hash);
});

test("the pool is the Mayor's own errands once it has enough; the profession-blind fallbacks only fill in", () => {
  const fallback = [11, 12, 13, 14];
  assert.deepEqual(poolFor([27, 26, 25, 24], fallback), [27, 26, 25, 24]);
  assert.deepEqual(poolFor([25, 24], fallback), [25, 24, 11, 12, 13, 14]);
  assert.deepEqual(poolFor([], fallback), fallback, "no errands from the model: the catalog's");
  assert.equal(poolFor(Array.from({ length: 30 }, (_, i) => 100 + i), fallback).length, 16);
});
