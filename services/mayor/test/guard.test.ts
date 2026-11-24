// The decree and the event pick are held to the fences EconomyConfig enforces when the Guard is live.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkDecree, medianRankTarget, PARAMS, type Bounded } from "../src/guard.ts";
import { checkEvent, isMonday } from "../src/events.ts";

const b = (value: number, min: number, max: number, lastEpoch = 0): Bounded => ({ value, min, max, lastEpoch });
const params = PARAMS.map((p) => (p === "MEDIAN_RANK" ? b(1, 1, 50) : p === "SINK_SCALE" ? b(10_000, 7_000, 20_000) : b(20_000, 20_000, 25_000)));
const weights = new Map([[2, 10_000], [20, 10_000]]); // Wheat, Flour on the board
const reason = "Marks are piling up faster than they leave the valley.";
const decree = (over: object = {}) => ({ summary: "A calm week in the valley.", params: [], weights: [], ...over });

test("a move inside the range and the daily step passes; outside either does not", () => {
  const ok = checkDecree(decree({ params: [{ param: "SINK_SCALE", value: 10_800, reason }] }), params, weights, 100);
  assert.equal(ok.decree!.params.length, 1);
  for (const [value, why] of [[11_500, /±10%/], [6_000, /outside/], [10_000, /no change/]] as const) {
    const r = checkDecree(decree({ params: [{ param: "SINK_SCALE", value, reason }] }), params, weights, 100);
    assert.equal(r.decree!.params.length, 0);
    assert.match(r.issues.join(), why);
  }
});

test("one change a day, never medianRank, never twice, at most two", () => {
  const changed = params.map((x, i) => (PARAMS[i] === "SINK_SCALE" ? { ...x, lastEpoch: 101 } : x));
  assert.match(checkDecree(decree({ params: [{ param: "SINK_SCALE", value: 10_500, reason }] }), changed, weights, 100).issues.join(), /already changed today/);
  assert.match(checkDecree(decree({ params: [{ param: "MEDIAN_RANK", value: 3, reason }] }), params, weights, 100).issues.join(), /measured/);
  const twice = checkDecree(decree({ params: [{ param: "SINK_SCALE", value: 10_500, reason }, { param: "SINK_SCALE", value: 10_600, reason }] }), params, weights, 100);
  assert.equal(twice.decree!.params.length, 1);
  assert.equal(checkDecree(decree({ params: [1, 2, 3].map(() => ({ param: "C", value: 21_000, reason })) }), params, weights, 100).decree, null);
});

test("Notice Board weights: board items only, inside ×0.25-×4 and the daily step", () => {
  const r = checkDecree(decree({ weights: [{ item: "wheat", weightBps: 10_900, reason }, { item: "stone", weightBps: 10_500, reason }, { item: "flour", weightBps: 12_000, reason }] }), params, weights, 100);
  assert.deepEqual(r.decree!.weights.map((w) => w.item), ["wheat"]);
  assert.match(r.issues.join(), /not a Notice Board item/);
  assert.match(r.issues.join(), /±10%/);
});

test("a decree with money talk or links is thrown out whole", () => {
  assert.equal(checkDecree(decree({ summary: "Now is the time to invest in wheat!" }), params, weights, 100).decree, null);
  assert.equal(checkDecree(decree({ params: [{ param: "C", value: 21_000, reason: "See https://example.com for why." }] }), params, weights, 100).decree, null);
});

test("medianRank follows the measured median, 3 at a time, inside its range", () => {
  assert.equal(medianRankTarget(b(1, 1, 50), 9, 100), 4);
  assert.equal(medianRankTarget(b(10, 1, 50), 8, 100), 8);
  assert.equal(medianRankTarget(b(5, 1, 50), 5, 100), null);
  assert.equal(medianRankTarget(b(5, 1, 50, 101), 9, 100), null, "already moved today");
});

test("the event pick: a catalog event, not last week's, in the valley's words", () => {
  assert.equal(checkEvent({ event: "Rainy Week", narrative: "Clouds roll over the hills and the wells fill again." }, 0).id, 1);
  assert.match(checkEvent({ event: "Moon Festival", narrative: "Lanterns over the river tonight, friends." }, 0).issues.join(), /not a catalog event/);
  assert.match(checkEvent({ event: "Rainy Week", narrative: "Clouds roll over the hills and the wells fill again." }, 1).issues.join(), /same event/);
  assert.match(checkEvent({ event: "Bloom Festival", narrative: "Flowers everywhere, a great time to gamble on seeds!" }, 0).issues.join(), /never uses/);
  assert.ok(isMonday(20_780) && !isMonday(20_779), "2026-11-23 was a Monday");
});
