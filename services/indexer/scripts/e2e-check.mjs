// Assertions for scripts/e2e.sh: every public endpoint, against what the seed did on-chain.
const B = "http://127.0.0.1:42069";
let failed = 0;
const get = async (path) => {
  const r = await fetch(B + path);
  const text = await r.text();
  // red line #9: no address ever leaves the API (governance calldata in /api/timelock is public on-chain)
  if (!path.startsWith("/api/timelock") && /0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/.test(text)) check(false, `${path} leaks an address`);
  return { status: r.status, body: JSON.parse(text) };
};
function check(ok, what) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
}

const wren = (await get("/api/farmhand/Wren.ai")).body;
check(wren.name === "wren.ai" && wren.rank >= 5, "farmhand by name, any case, Rank 5 after the seed");
check(wren.items.some((i) => i.key === "golden_seed"), "the settled rare drop reached wren's Pack");
check(wren.badges.includes(9), "Lucky Find badge for the first rare");
check((await get("/api/farmhand/nobody.ai")).status === 404, "unknown name: 404");

const ready = (await get("/api/farmhand/wren.ai/ready")).body;
check(ready.slots.length === 6 && typeof ready.ember === "number", "ready: 6 slots and live Ember");
check(ready.orders.length >= 1 && ready.nextSessionAt >= ready.now, "ready: orders and a next session time");

const plan = (await get("/api/farmhand/wren.ai/plan-context")).body;
check([1, 2, 3, 4, 5].every((q) => plan.quests.done.includes(q)), "plan-context: Tock's five tutorial quests done");
check(plan.packSlots.capacity === 16 && plan.tools[0].key === "copper_hoe", "plan-context: Pack and tools");
check(BigInt(plan.costs.vrfFeeWei) > 0n && plan.quests.errandOffers.length === 2, "plan-context: VRF fee and 2 errand offers");

const chapter = (await get("/api/leaderboard/chapter")).body;
check(chapter.chapter === 0 && chapter.entries.length === 2, "chapter board (chapter 0 before the opening)");
const resto = (await get("/api/leaderboard/restoration?project=0")).body;
check(resto.entries[0]?.name === "juniper.ai", "restoration board: juniper gave to the Grand Barn");
for (const t of ["alltime", "profession", "charm", "event"]) {
  check((await get(`/api/leaderboard/${t}`)).status === 200, `leaderboard ${t}`);
}
check((await get("/api/leaderboard/event")).body.entries.length >= 1, "event board: Festival Tickets from an event order");

const stone = (await get("/api/market/8")).body;
check(stone.trades.length >= 1, "market: the stone trade");
check((await get("/api/market/8/candles")).body.length >= 1, "market: hourly candle");

const supply = (await get("/api/supply")).body;
const marks = supply.find((s) => s.key === "marks");
check(marks && marks.sources.Board && marks.sources.QuestBoard && marks.sources.GameActions, "supply: Marks by minting contract");
check(Number(supply.find((s) => s.key === "golden_seed")?.sources.Drops) >= 1, "supply: Golden Seeds came from Drops (one roll per collect)");

const ops = (await get("/api/timelock")).body;
check(ops.some((o) => o.status === "executed" && o.call === "CharacterRegistry.grantRole(bytes32,address)"), "timelock: executed op, readable");

const kinds = new Set((await get("/api/chronicle?limit=200")).body.map((e) => e.kind));
check(["claimed", "rare_find", "badge"].every((k) => kinds.has(k)), "chronicle: claims, the rare find, the badge");
check((await get("/api/decrees")).body.some((d) => d.applied === false), "decrees: the shadow proposal");
check((await get("/api/projects")).body.bundles.length >= 1, "projects: the open bundle");
check((await get("/api/neighborhood/0")).body.length === 2, "neighborhood 0: two farmhands");
check((await get("/meta/49.json")).body.name === "Bread", "item metadata");
check((await fetch(B + "/ready")).status === 200, "/ready for Uptime Kuma");

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
