// Assertions for scripts/e2e.sh: every public endpoint, against what the seed did on-chain.
const B = "http://127.0.0.1:42069";
let failed = 0;
const get = async (path) => {
  const r = await fetch(B + path);
  const text = await r.text();
  // red line #9: no player address ever leaves the API. /api/governance and /api/timelock show who holds power
  // (owner, Mayor, timelock, contracts) and queued calldata, which are public on-chain by design.
  const governance = path.startsWith("/api/timelock") || path.startsWith("/api/governance");
  if (!governance && /0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/.test(text)) check(false, `${path} leaks an address`);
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
check(wren.reputation.tradesFilled >= 1 && wren.reputation.questsDone >= 1 && Array.isArray(wren.reputation.chapters),
  "reputation counts wren's trades and finished quests");
check((await get("/api/farmhand/nobody.ai")).status === 404, "unknown name: 404");

const ready = (await get("/api/farmhand/wren.ai/ready")).body;
check(ready.slots.length === 6 && typeof ready.ember === "number", "ready: 6 slots and live Ember");
check(ready.orders.length >= 1 && ready.nextSessionAt >= ready.now, "ready: orders and a next session time");

const plan = (await get("/api/farmhand/wren.ai/plan-context")).body;
check([1, 2, 3, 4, 5].every((q) => plan.quests.done.includes(q)), "plan-context: Tock's five tutorial quests done");
check(plan.packSlots.capacity === 16 && plan.tools[0].key === "copper_hoe", "plan-context: Pack and tools");
check(BigInt(plan.costs.vrfFeeWei) > 0n, "plan-context: VRF fee at the current gas price");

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
check((await fetch(B + "/ready")).status === 200, "/ready for Uptime Kuma");

// ---- full coverage: governance, the Mayor, daily economy, catalog sync, recipes, story quests, activity
const govRes = (await get("/api/governance")).body;
check(govRes.roles.some((r) => r.contract === "GameItems" && r.role === "MINTER_ROLE" && r.holder === "GameActions"), "governance: who holds MINTER");
check(govRes.roles.every((r) => !(r.role === "MINTER_ROLE" && r.holder === "owner")), "governance: no person holds MINTER");
check(govRes.events.some((e) => e.kind === "role_granted" && e.contract === "CharacterRegistry" && e.data.role === "WRITER_ROLE" && e.data.by === "Timelock"), "governance: the timelocked WRITER grant");
check(["paused", "unpaused"].every((k) => govRes.events.some((e) => e.kind === k && e.contract === "Board")), "governance: the guardian's pause and unpause");

const mayor = (await get("/api/mayor")).body;
check(mayor.quests.length === 1 && mayor.quests[0].kind === 3, "mayor: the errand it wrote (catalog quests are not labelled mayor)");
check(mayor.errandPools.length === 1 && mayor.decrees.some((d) => d.kind === "param"), "mayor: today's errand pool and its decree");
check(JSON.stringify(plan.quests.errandOffers) === JSON.stringify(mayor.errandPools[0].questIds), "plan-context: today's offers come from the Mayor's pool");

const days = (await get("/api/stats/daily")).body;
const minted = days.reduce((a, d) => a + BigInt(d.marksMinted), 0n);
const burned = days.reduce((a, d) => a + BigInt(d.marksBurned), 0n);
check(minted - burned === BigInt(marks.total), "daily stats: minted − burned = Marks supply");
check(days.some((d) => d.sinks.Shop && d.sinks.MarketListing && d.faucets.Board), "daily stats: Shop and listing sinks, Board faucet");
check(days.some((d) => d.active === 2 && d.trades >= 2), "daily stats: active Keepers and trades");

const plan2 = (await get("/api/farmhand/wren.ai/plan-context")).body;
check(plan2.learnedRecipes.includes(4), "plan-context: learned recipes (Dye)");
check(plan2.quests.story.length >= 1 && plan2.quests.story[0].questId === 6, "plan-context: next story quest is Market Day");

const acts = new Set((await get("/api/farmhand/wren.ai/activity?limit=200")).body.map((a) => a.kind));
check(["ate", "npc_buy", "roll_queued"].every((k) => acts.has(k)), "activity: meals, NPC buys, VRF rolls");
check((await get("/api/projects")).body.bundles[0].donated[0] === "1000", "projects: bundle donations tracked");

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
