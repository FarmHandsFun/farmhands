import { Hono } from "hono";
import { db, publicClients } from "ponder:api";
import schema from "ponder:schema";
import { and, desc, eq, inArray, sql } from "ponder";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { itemInfo } from "../catalog";
import * as abis from "@farmhands/cli/abis";
import {
  decodeFunctionResult, encodeFunctionData, keccak256, maxUint256, toBytes, toFunctionSelector, zeroAddress, type AbiFunction, type Address,
} from "viem";

// Public read API (TECHSPEC §12). Never returns an address or a BNB balance (red line #9): characters are looked
// up by their .ai name only, and order books show prices and quantities, not who is behind them.
const app = new Hono();
// never echo internals: an RPC error message can carry addresses (red line #9); details go to the server log only
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "internal" }, 500);
});
const deployment = JSON.parse(
  readFileSync(process.env.DEPLOYMENT ?? "../../packages/contracts/deployments/local.json", "utf8"),
);

const cache = (seconds: number) => ({ "Cache-Control": `public, max-age=${seconds}` });
const json = (value: unknown) => JSON.parse(JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
const limitOf = (q: string | undefined) => Math.min(Math.max(Number(q ?? 50) || 50, 1), 200);
// "Wren.ai", "wren.ai" and "wren" are the same Keeper: handles are lowercase without the suffix (TECHSPEC §19 #7)
const handle = (raw: string) => raw.trim().toLowerCase().replace(/\.ai$/, "");

/** Chapter running now: 0 before the public opening (ProjectBoard.startChapters), then 1, 2, … every 30 days. */
async function currentChapter(): Promise<number> {
  const start = await publicClients.valley.readContract({
    abi: abis.ProjectBoardAbi,
    address: deployment.ProjectBoard as `0x${string}`,
    functionName: "chapterStart",
  });
  return start === 0 ? 0 : Math.floor((Date.now() / 1000 - start) / (30 * 86_400)) + 1;
}

async function names(ids: number[]): Promise<Map<number, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: schema.character.id, name: schema.character.name })
    .from(schema.character)
    .where(sql`${schema.character.id} in ${ids}`);
  return new Map(rows.map((r) => [r.id, r.name]));
}

async function ranked<T extends { charId: number; points: bigint }>(rows: T[]) {
  const n = await names(rows.map((r) => r.charId));
  return rows.map((r, i) => ({ rank: i + 1, name: `${n.get(r.charId)}.ai`, points: r.points.toString() }));
}

app.get("/api/farmhand/:name", async (c) => {
  const ch = await charByName(c.req.param("name"));
  if (!ch) return c.json({ error: "no such farmhand" }, 404);
  const [items, badges, trades, given, quests, chapters] = await Promise.all([
    db.select().from(schema.balance).where(eq(schema.balance.charId, ch.id)),
    db.select().from(schema.badge).where(eq(schema.badge.charId, ch.id)),
    db.select({ n: sql<number>`count(*)` }).from(schema.trade)
      .where(sql`${schema.trade.makerId} = ${ch.id} or ${schema.trade.takerId} = ${ch.id}`),
    db.select().from(schema.contribution).where(eq(schema.contribution.charId, ch.id)),
    db.select({ n: sql<number>`count(*)` }).from(schema.questProgress)
      .where(and(eq(schema.questProgress.charId, ch.id), eq(schema.questProgress.status, "done"))),
    db.select({ chapter: schema.lbChapter.chapter }).from(schema.lbChapter)
      .where(and(eq(schema.lbChapter.charId, ch.id), sql`${schema.lbChapter.points} > 0`)),
  ]);
  return c.json(
    json({
      name: `${ch.name}.ai`,
      id: ch.id, // public on-chain (CharacterRegistry.charOfName), needed to settle rolls; never an address
      profession: ch.profession,
      rank: ch.rank,
      levels: ch.levels,
      farmXp: ch.farmXp,
      charm: ch.charm,
      neighborhood: Math.floor((ch.id - 1) / 100),
      createdAt: ch.createdAt,
      items: items
        .filter((b) => b.pack + b.stored > 0n)
        .map((b) => ({ item: b.item, key: itemInfo.get(b.item)?.key, pack: b.pack, stored: b.stored })),
      badges: badges.map((b) => b.badge),
      // reputation (PRD SOC-2): counted from on-chain events only, so another agent can read and trust it
      reputation: {
        tradesFilled: Number(trades[0]?.n ?? 0),
        questsDone: Number(quests[0]?.n ?? 0),
        contributedMilliE: given.reduce((s, g) => s + g.energy, 0n),
        projects: given.filter((g) => g.energy > 0n).map((g) => ({ project: g.project, energyMilli: g.energy })),
        chapters: chapters.map((r) => r.chapter).sort((a, b) => a - b),
      },
    }),
    200,
    cache(10),
  );
});

app.get("/api/leaderboard/:type", async (c) => {
  const type = c.req.param("type");
  const limit = limitOf(c.req.query("limit"));
  const chapter = c.req.query("chapter") !== undefined ? Number(c.req.query("chapter")) : await currentChapter();
  let rows: { charId: number; points: bigint }[];
  switch (type) {
    case "chapter":
      rows = await db.select().from(schema.lbChapter).where(eq(schema.lbChapter.chapter, chapter))
        .orderBy(desc(schema.lbChapter.points)).limit(limit);
      break;
    case "alltime":
      rows = await db.select().from(schema.lbAllTime).orderBy(desc(schema.lbAllTime.points)).limit(limit);
      break;
    case "profession":
      rows = await db.select().from(schema.lbProfession)
        .where(and(eq(schema.lbProfession.chapter, chapter), eq(schema.lbProfession.profession, Number(c.req.query("profession") ?? 1))))
        .orderBy(desc(schema.lbProfession.points)).limit(limit);
      break;
    case "restoration":
      rows = (await db.select().from(schema.contribution).where(eq(schema.contribution.project, Number(c.req.query("project") ?? 0)))
        .orderBy(desc(schema.contribution.energy)).limit(limit)).map((r) => ({ charId: r.charId, points: r.energy }));
      break;
    case "event": {
      const [latest] = await db.select().from(schema.valleyEvent).orderBy(desc(schema.valleyEvent.startsAt)).limit(1);
      const startsAt = c.req.query("startsAt") ? BigInt(c.req.query("startsAt")!) : latest?.startsAt;
      rows = startsAt === undefined ? [] : await db.select().from(schema.lbEvent).where(eq(schema.lbEvent.startsAt, startsAt))
        .orderBy(desc(schema.lbEvent.points)).limit(limit);
      break;
    }
    case "charm":
      rows = (await db.select().from(schema.character).orderBy(desc(schema.character.charm)).limit(limit))
        .map((r) => ({ charId: r.id, points: BigInt(r.charm) }));
      break;
    default:
      return c.json({ error: "type: chapter | alltime | profession | restoration | event | charm" }, 400);
  }
  return c.json({ type, chapter, entries: await ranked(rows) }, 200, cache(60));
});

/** The Notice Board, valley-wide: every good the NPCs order, what an order for it pays right now (the live
 *  multiplier m, which rises when few bring it and falls when many do), and what was delivered today and this week.
 *  Days are UTC days of chain time. */
app.get("/api/board", async (c) => {
  const client = publicClients.valley;
  const now = Number((await client.getBlock()).timestamp);
  const today = Math.floor(now / 86_400);
  const pool = await db.select().from(schema.poolItem).orderBy(schema.poolItem.item);
  const [mult, week] = await Promise.all([
    // plain parallel reads: a local chain has no Multicall3, and the pool is a few dozen goods behind a 30 s cache
    Promise.allSettled(pool.map((p) => client.readContract({ abi: abis.BoardAbi, address: deployment.Board as `0x${string}`, functionName: "multiplierBps", args: [p.item] }))),
    db.select().from(schema.delivery).where(sql`${schema.delivery.day} > ${today - 7}`),
  ]);
  const items = pool.map((p, i) => {
    const days = week.filter((d) => d.item === p.item);
    const on = days.find((d) => d.day === today);
    return {
      item: p.item, key: itemInfo.get(p.item)?.key, energyMilli: itemInfo.get(p.item)?.energyMilli, minRank: p.minRank, weightBps: p.weightBps,
      multiplierBps: mult[i]?.status === "fulfilled" ? Number(mult[i]!.value) : null,
      todayUnits: Number(on?.units ?? 0), todayOrders: on?.orders ?? 0,
      weekUnits: days.reduce((a, d) => a + Number(d.units), 0), weekMarks: days.reduce((a, d) => a + d.marks, 0n).toString(),
    };
  });
  return c.json(json({ now, day: today, items }), 200, cache(30));
});

/** Market Row at a glance: every item that has traded or has orders resting, with its last price, the change
 *  over the last day of chain time, the day's volume, the best bid and ask, and how many orders rest. */
app.get("/api/market", async (c) => {
  const now = Number((await publicClients.valley.getBlock()).timestamp);
  const dayAgo = BigInt(now - 86_400);
  const [last, day, opening, book] = await Promise.all([
    db.execute(sql`select distinct on (item) item, price from trade order by item, ts desc`),
    db.select({ item: schema.trade.item, units: sql<number>`sum(${schema.trade.qty})`, wei: sql<string>`sum(${schema.trade.price} * ${schema.trade.qty})`, count: sql<number>`count(*)` })
      .from(schema.trade).where(sql`${schema.trade.ts} >= ${dayAgo}`).groupBy(schema.trade.item),
    db.execute(sql`select distinct on (item) item, price from trade where ts < ${dayAgo} order by item, ts desc`),
    db.select({ item: schema.bookOrder.item, isBid: schema.bookOrder.isBid, best: sql<string>`case when ${schema.bookOrder.isBid} then max(${schema.bookOrder.price}) else min(${schema.bookOrder.price}) end`, orders: sql<number>`count(*)` })
      .from(schema.bookOrder).groupBy(schema.bookOrder.item, schema.bookOrder.isBid),
  ]);
  const rows = new Map<number, Record<string, unknown>>();
  const at = (item: number) => rows.get(item) ?? rows.set(item, { item, key: itemInfo.get(item)?.key, energyMilli: itemInfo.get(item)?.energyMilli, orders: 0 }).get(item)!;
  for (const r of last.rows as { item: number; price: string }[]) at(r.item).last = String(r.price);
  for (const r of opening.rows as { item: number; price: string }[]) at(r.item).dayOpen = String(r.price);
  for (const r of day) Object.assign(at(r.item), { dayUnits: Number(r.units), dayWei: String(r.wei), dayTrades: Number(r.count) });
  for (const r of book) {
    const row = at(r.item);
    row[r.isBid ? "bestBid" : "bestAsk"] = String(r.best);
    row.orders = Number(row.orders) + Number(r.orders);
  }
  return c.json(json({ now, items: [...rows.values()].sort((a, b) => Number(b.dayWei ?? 0) - Number(a.dayWei ?? 0)) }), 200, cache(10));
});

app.get("/api/market/:item", async (c) => {
  const item = Number(c.req.param("item"));
  const [bids, asks, trades] = await Promise.all([
    db.select({ price: schema.bookOrder.price, qty: sql<number>`sum(${schema.bookOrder.qty})` }).from(schema.bookOrder)
      .where(and(eq(schema.bookOrder.item, item), eq(schema.bookOrder.isBid, true)))
      .groupBy(schema.bookOrder.price).orderBy(desc(schema.bookOrder.price)).limit(10),
    db.select({ price: schema.bookOrder.price, qty: sql<number>`sum(${schema.bookOrder.qty})` }).from(schema.bookOrder)
      .where(and(eq(schema.bookOrder.item, item), eq(schema.bookOrder.isBid, false)))
      .groupBy(schema.bookOrder.price).orderBy(schema.bookOrder.price).limit(10),
    db.select({ price: schema.trade.price, qty: schema.trade.qty, ts: schema.trade.ts, makerId: schema.trade.makerId, takerId: schema.trade.takerId, takerIsBid: schema.trade.takerIsBid })
      .from(schema.trade).where(eq(schema.trade.item, item)).orderBy(desc(schema.trade.ts)).limit(30),
  ]);
  const info = itemInfo.get(item);
  // the tape names who sold and who bought, by .ai name only (never an address)
  const n = await names([...new Set(trades.flatMap((t) => [t.makerId, t.takerId]))]);
  const tape = trades.map(({ makerId, takerId, takerIsBid, ...t }) => ({
    ...t,
    buyer: `${n.get(takerIsBid ? takerId : makerId)}.ai`,
    seller: `${n.get(takerIsBid ? makerId : takerId)}.ai`,
    side: takerIsBid ? "buy" : "sell", // which side crossed the spread
  }));
  return c.json(json({ item, key: info?.key, energyMilli: info?.energyMilli, bids, asks, trades: tape }), 200, cache(3));
});

/** Layer C: what exists of every item and which contract minted it. */
app.get("/api/supply", async (c) => {
  const [rows, sources] = await Promise.all([db.select().from(schema.supply), db.select().from(schema.mintSource)]);
  const bySource = new Map<number, Record<string, string>>();
  for (const s of sources) bySource.set(s.item, { ...(bySource.get(s.item) ?? {}), [s.source]: s.amount.toString() });
  return c.json(
    json(rows.map((r) => ({ item: r.item, key: itemInfo.get(r.item)?.key, total: r.total, minted: r.minted, burned: r.burned, sources: bySource.get(r.item) ?? {} }))),
    200,
    cache(30),
  );
});

// selector -> "name(types)" over every game ABI, so a queued change reads as what it does
const functionNames = new Map<string, string>();
for (const abi of Object.values(abis)) {
  for (const f of abi as readonly { type: string }[]) {
    if (f.type !== "function") continue;
    const fn = f as AbiFunction;
    functionNames.set(toFunctionSelector(fn), `${fn.name}(${fn.inputs.map((i) => i.type).join(",")})`);
  }
}

/** Layer C: every change waiting in the 48h timelock, pending first, with the function it will call. */
app.get("/api/timelock", async (c) => {
  const ops = await db.select().from(schema.timelockOp).orderBy(desc(schema.timelockOp.readyAt)).limit(100);
  const out = ops
    .sort((a, b) => Number(a.status !== "scheduled") - Number(b.status !== "scheduled"))
    .map((o) => ({ ...o, call: `${o.target}.${functionNames.get(o.selector) ?? o.selector}` }));
  return c.json(json(out), 200, cache(30));
});

app.get("/api/chronicle", async (c) => {
  const rows = await db.select().from(schema.chronicle).orderBy(desc(schema.chronicle.ts)).limit(limitOf(c.req.query("limit")));
  const n = await names(rows.flatMap((r) => (r.charId === null ? [] : [r.charId])));
  return c.json(json(rows.map((r) => ({ ts: r.ts, kind: r.kind, name: r.charId === null ? null : `${n.get(r.charId)}.ai`, ...r.data }))), 200, cache(30));
});

app.get("/api/decrees", async (c) => {
  return c.json(json(await db.select().from(schema.decree).orderBy(desc(schema.decree.ts)).limit(50)), 200, cache(30));
});

app.get("/api/projects", async (c) => {
  const client = publicClients.valley;
  const address = deployment.ProjectBoard as `0x${string}`;
  const [active, live, bundles, done] = await Promise.all([
    client.readContract({ abi: abis.ProjectBoardAbi, address, functionName: "activeProject" }),
    client.readContract({ abi: abis.ProjectBoardAbi, address, functionName: "live" }),
    db.select().from(schema.bundle).orderBy(schema.bundle.idx),
    db.select().from(schema.projectState),
  ]);
  return c.json(json({ activeProject: active, openBundle: live, bundles, completed: done }), 200, cache(30));
});

// ------------------------------------------------------------------ live state for the Session Plan (TECHSPEC §12)

const at = (name: string) => deployment[name] as Address;
const read = <const abi extends readonly unknown[]>(abi: abi, name: string, functionName: string, args: readonly unknown[] = []) =>
  // cast: viem's generic readContract typing can't follow this table-driven helper
  publicClients.valley.readContract({ abi, address: at(name), functionName, args } as any) as Promise<any>;

async function charByName(raw: string) {
  const [ch] = await db.select().from(schema.character).where(eq(schema.character.name, handle(raw)));
  return ch;
}

/** What is ready right now: Ember, slots, orders, rare-drop rolls to settle, and when to come back. */
async function readiness(id: number) {
  const block = await publicClients.valley.getBlock();
  const now = Number(block.timestamp);
  const [state, ember, board, pending, pack, decor] = await Promise.all([
    read(abis.GameActionsAbi, "GameActions", "charState", [id]),
    read(abis.GameActionsAbi, "GameActions", "emberOf", [id]),
    read(abis.BoardAbi, "Board", "boardOf", [id]),
    read(abis.DropsAbi, "Drops", "pending", [id]),
    db.select().from(schema.balance).where(eq(schema.balance.charId, id)),
    read(abis.HomesteadAbi, "Homestead", "decorAt", [id]),
  ]);
  const have = new Map(pack.map((b) => [b.item, b.pack]));
  const slots = await Promise.all(
    Array.from({ length: Number(state.workSlots) }, (_, i) => read(abis.GameActionsAbi, "GameActions", "slotOf", [id, i])),
  );
  const slotView = slots.map((sl, i) => ({
    slot: i,
    item: Number(sl.item),
    key: itemInfo.get(Number(sl.item))?.key ?? null,
    readyAt: Number(sl.readyAt),
    yieldMilli: Number(sl.yieldMilli), // units × 1000 this slot gives when collected, fixed at planting
    ready: Number(sl.item) !== 0 && Number(sl.readyAt) <= now,
  }));
  const orders = (board as { item: number; qty: number; bBps: number; eventId: number }[])
    .map((o, slot) => ({ slot, item: Number(o.item), key: itemInfo.get(Number(o.item))?.key, qty: Number(o.qty), event: slot >= 7 }))
    .filter((o) => o.item !== 0)
    .map((o) => ({ ...o, canDeliver: (have.get(o.item) ?? 0n) >= BigInt(o.qty) }));
  let rollsToSettle = 0;
  for (const p of pending as { requestId: bigint; router: Address; collects: number }[]) {
    if (Number(p.collects) === 0) continue;
    const word = await publicClients.valley.readContract({ abi: rollAbi, address: p.router, functionName: "wordOf", args: [p.requestId] });
    if (word !== 0n) ++rollsToSettle;
  }
  const emberMilli = Number(ember);
  const charmBps = Math.min(Number(state.charm) * 10, 1_000);
  const fullAt = now + Math.ceil(((100_000 - emberMilli) * 86_400 * 10_000) / (100_000 * (10_000 + charmBps)));
  const growing = slotView.filter((s) => s.item !== 0 && !s.ready).map((s) => s.readyAt);
  return {
    now,
    ember: emberMilli / 1000,
    emberFullAt: fullAt,
    slots: slotView,
    readySlots: slotView.filter((s) => s.ready).length,
    emptySlots: slotView.filter((s) => s.item === 0).length,
    orders,
    rollsToSettle,
    nextSessionAt: Math.min(fullAt, ...(growing.length ? growing : [fullAt])),
    // decor placed on the farm's plots, for drawing it: plot index -> item
    decor: (decor as number[]).map((item, plot) => ({ plot, item: Number(item), key: itemInfo.get(Number(item))?.key ?? null })).filter((d) => d.item !== 0),
  };
}

const rollAbi = [
  { type: "function", name: "wordOf", stateMutability: "view", inputs: [{ type: "uint256" }], outputs: [{ type: "uint256" }] },
] as const;

app.get("/api/farmhand/:name/ready", async (c) => {
  const ch = await charByName(c.req.param("name"));
  if (!ch) return c.json({ error: "no such farmhand" }, 404);
  return c.json(json({ name: `${ch.name}.ai`, ...(await readiness(ch.id)) }), 200, cache(10));
});

/** Everything an agent needs to propose a Session Plan in one call: readiness, Pack, tools, quests and costs. */
app.get("/api/farmhand/:name/plan-context", async (c) => {
  const ch = await charByName(c.req.param("name"));
  if (!ch) return c.json({ error: "no such farmhand" }, 404);
  const [owner] = await db.select().from(schema.ownerMap).where(eq(schema.ownerMap.charId, ch.id)); // internal only
  const gasPrice = await publicClients.valley.getGasPrice();
  // quote() prices the VRF fee at tx.gasprice; an eth_call with a gas price needs a funded sender, so give the
  // simulated caller a balance for this read only (state override, nothing touches the chain)
  const quoteCall = await publicClients.valley.call({
    account: zeroAddress,
    to: at("RandomnessRouter"),
    data: encodeFunctionData({ abi: quoteAbi, functionName: "quote" }),
    gasPrice,
    stateOverride: [{ address: zeroAddress, balance: maxUint256 }],
  });
  const [ready, pack, quests, offers, tools, slotsUsed, state, rerollFee, repairFee, activeEvent] = await Promise.all([
    readiness(ch.id),
    db.select().from(schema.balance).where(eq(schema.balance.charId, ch.id)),
    db.select().from(schema.questProgress).where(eq(schema.questProgress.charId, ch.id)),
    read(abis.QuestBookAbi, "QuestBook", "offers", [ch.id]),
    Promise.all([1, 2, 3].map((p) => read(abis.GameActionsAbi, "GameActions", "toolOf", [ch.id, p]))),
    read(abis.GameItemsAbi, "GameItems", "slotsUsed", [owner!.address]),
    read(abis.GameActionsAbi, "GameActions", "charState", [ch.id]),
    read(abis.EconomyConfigAbi, "EconomyConfig", "rerollFee"),
    read(abis.EconomyConfigAbi, "EconomyConfig", "repairFee"),
    read(abis.EconomyConfigAbi, "EconomyConfig", "activeEvent"),
  ]);
  const [capacity, learned, storyDefs] = await Promise.all([
    read(abis.GameActionsAbi, "GameActions", "packCapacity", [state.packTier]),
    db.select().from(schema.knownRecipe).where(eq(schema.knownRecipe.charId, ch.id)),
    db.select().from(schema.questDef).where(inArray(schema.questDef.kind, [0, 1])).orderBy(schema.questDef.questId),
  ]);
  // tutorial and Founders' Path quests start themselves without an event, so their progress is read live
  const story = (
    await Promise.all(storyDefs.map(async (q) => ({ q, p: await read(abis.QuestBoardAbi, "QuestBoard", "progress", [ch.id, q.questId]) })))
  )
    .filter(({ p }) => !p.done)
    .slice(0, 3)
    .map(({ q, p }) => ({ questId: q.questId, kind: q.kind === 0 ? "tutorial" : "main", step: Number(p.step), started: p.active }));
  return c.json(
    json({
      name: `${ch.name}.ai`,
      id: ch.id, // public on-chain (CharacterRegistry.charOfName), needed to settle rolls; never an address
      profession: ch.profession,
      rank: ch.rank,
      levels: ch.levels,
      ...ready,
      pack: pack
        .filter((b) => b.pack + b.stored > 0n)
        .map((b) => ({ item: b.item, key: itemInfo.get(b.item)?.key, pack: b.pack, stored: b.stored })),
      packSlots: { used: Number(slotsUsed), capacity: Number(capacity) },
      tools: tools.map((t, i) => ({
        profession: i + 1, item: Number(t.item), key: itemInfo.get(Number(t.item))?.key ?? null,
        durability: Number(t.durability), maxDurability: Number(t.maxDurability),
      })),
      learnedRecipes: learned.map((r) => r.recipeId), // plus every START/RANK/PROF_LEVEL recipe whose condition holds
      quests: {
        story, // the next tutorial / Founders' Path quests not done yet
        active: quests.filter((q) => q.status === "active").map((q) => ({ questId: q.questId, step: q.step })),
        done: quests.filter((q) => q.status === "done").map((q) => q.questId),
        errandOffers: (offers as number[]).map(Number).filter((q) => q !== 0),
      },
      event: Number(activeEvent[0]) === 0 ? null : { id: Number(activeEvent[0]) },
      costs: {
        vrfFeeWei: decodeFunctionResult({ abi: quoteAbi, functionName: "quote", data: quoteCall.data! }),
        gasPriceWei: gasPrice,
        rerollMilliMarks: rerollFee,
        repairMilliMarks: repairFee,
      },
    }),
    200,
    cache(10),
  );
});

const quoteAbi = [
  { type: "function", name: "quote", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
] as const;

/** The valley at a glance for the landing page: how many farmhands, who is active today, the Chapter, the event
 *  running or next, and the professions' split. Counts only. */
app.get("/api/valley", async (c) => {
  const today = Math.floor(Date.now() / 86_400_000);
  const [[all], [active], profs, [event], chapter] = await Promise.all([
    db.select({ n: sql<number>`count(*)` }).from(schema.character),
    db.select({ n: sql<number>`count(*)` }).from(schema.dailyActive).where(eq(schema.dailyActive.day, today)),
    db.select({ profession: schema.character.profession, n: sql<number>`count(*)` }).from(schema.character).groupBy(schema.character.profession),
    db.select().from(schema.valleyEvent).where(eq(schema.valleyEvent.cancelled, false)).orderBy(desc(schema.valleyEvent.startsAt)).limit(1),
    currentChapter(),
  ]);
  return c.json(json({
    farmhands: Number(all?.n ?? 0), activeToday: Number(active?.n ?? 0), chapter,
    professions: Object.fromEntries(profs.map((p) => [p.profession, Number(p.n)])),
    event: event ? { id: event.eventId, startsAt: event.startsAt, endsAt: event.endsAt } : null,
  }), 200, cache(30));
});

/** What the valley is doing right now: the newest activity across every farm, by name. A sample for the
 *  valley page, never more than 24 rows. */
app.get("/api/valley/activity", async (c) => {
  const limit = Math.min(24, limitOf(c.req.query("limit")));
  const rows = await db.select({ ts: schema.activity.ts, kind: schema.activity.kind, data: schema.activity.data, name: schema.character.name, profession: schema.character.profession })
    .from(schema.activity).innerJoin(schema.character, eq(schema.character.id, schema.activity.charId))
    .orderBy(desc(schema.activity.ts)).limit(limit);
  return c.json(json(rows.map((r) => ({ ...r, name: `${r.name}.ai` }))), 200, cache(10));
});

/** A neighborhood is 100 consecutive farmhands (ids 1-100 = 0, …): who lives there, no addresses. */
app.get("/api/neighborhood/:id", async (c) => {
  const n = Number(c.req.param("id"));
  const rows = await db.select().from(schema.character)
    .where(and(sql`${schema.character.id} > ${n * 100}`, sql`${schema.character.id} <= ${n * 100 + 100}`))
    .orderBy(schema.character.id);
  return c.json(json(rows.map((r) => ({ name: `${r.name}.ai`, profession: r.profession, rank: r.rank, charm: r.charm }))), 200, cache(30));
});

app.get("/api/market/:item/candles", async (c) => {
  const rows = await db.select().from(schema.candle).where(eq(schema.candle.item, Number(c.req.param("item"))))
    .orderBy(desc(schema.candle.hour)).limit(limitOf(c.req.query("limit") ?? "168"));
  return c.json(json(rows.reverse()), 200, cache(60));
});

/** Layer C: who holds which role right now, and every power used outside normal play (newest first). */
app.get("/api/governance", async (c) => {
  const [roles, events] = await Promise.all([
    db.select().from(schema.role).orderBy(schema.role.contract, schema.role.role),
    db.select().from(schema.govEvent).orderBy(desc(schema.govEvent.ts)).limit(limitOf(c.req.query("limit"))),
  ]);
  return c.json(json({ roles: roles.map(({ contract, role, holder, since }) => ({ contract, role, holder, since })), events }), 200, cache(30));
});

/** The Mayor (AI) in the open: quests it wrote, daily errand pools, and every parameter and weight decree. */
app.get("/api/mayor", async (c) => {
  const [quests, pools, decrees] = await Promise.all([
    db.select().from(schema.questDef).where(eq(schema.questDef.author, "mayor")).orderBy(desc(schema.questDef.ts)).limit(100),
    db.select().from(schema.errandPool).orderBy(desc(schema.errandPool.day)).limit(14),
    db.select().from(schema.decree).orderBy(desc(schema.decree.ts)).limit(100),
  ]);
  return c.json(json({ quests, errandPools: pools, decrees }), 200, cache(30));
});

/** Economy per UTC day: active Keepers, Marks minted and burned by contract, Market Row trades and volume. */
app.get("/api/stats/daily", async (c) => {
  const rows = await db.select().from(schema.dailyStats).orderBy(desc(schema.dailyStats.day)).limit(limitOf(c.req.query("limit") ?? "30"));
  return c.json(json(rows.reverse()), 200, cache(60));
});

/** The Mayor's own inputs, numbers only (PRD AI-8: never player text): who's active, the valley's median Farm
 *  Rank, Marks in and out, and the last 7 days of Market Row per item. */
app.get("/api/stats/mayor", async (c) => {
  const today = Math.floor(Date.now() / 86_400_000);
  const since = BigInt((today - 6) * 86_400);
  const [ranks, days, trades, pool] = await Promise.all([
    db.select({ rank: schema.character.rank }).from(schema.character)
      .where(inArray(schema.character.id, db.selectDistinct({ id: schema.dailyActive.charId }).from(schema.dailyActive).where(sql`${schema.dailyActive.day} >= ${today - 6}`))),
    db.select().from(schema.dailyStats).where(sql`${schema.dailyStats.day} >= ${today - 6}`),
    db.select({ item: schema.trade.item, fills: sql<number>`count(*)`, qty: sql<number>`sum(${schema.trade.qty})`, avgPriceWei: sql<string>`(sum(${schema.trade.price} * ${schema.trade.qty}) / sum(${schema.trade.qty}))::text` })
      .from(schema.trade).where(sql`${schema.trade.ts} >= ${since}`).groupBy(schema.trade.item),
    db.select().from(schema.poolItem),
  ]);
  const sorted = ranks.map((r) => r.rank).sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)]! : 1;
  const sum = (k: "marksMinted" | "marksBurned") => days.reduce((v, d) => v + BigInt(d[k]), 0n);
  return c.json(json({
    day: today, activeLast7Days: sorted.length, medianRank: median,
    marks7d: { minted: sum("marksMinted"), burned: sum("marksBurned") },
    market7d: trades.map((t) => ({ item: t.item, fills: Number(t.fills), qty: Number(t.qty), avgPriceWei: t.avgPriceWei })),
    boardPool: pool.map((p) => ({ item: p.item, weightBps: p.weightBps, minRank: p.minRank })),
  }), 200, cache(60));
});

/** The Mayor's published words (errand dialogue, decree reasons, event narratives) by the content hash recorded on
 *  chain. Served only when the stored text still hashes to it, so nobody can swap the words after the fact. */
app.get("/api/content/:hash", async (c) => {
  const hash = c.req.param("hash").toLowerCase();
  const dir = process.env.MAYOR_CONTENT_DIR;
  if (!/^0x[0-9a-f]{64}$/.test(hash) || !dir) return c.json({ error: "not found" }, 404);
  const file = join(dir, `${hash}.json`);
  if (!existsSync(file)) return c.json({ error: "not found" }, 404);
  const text = readFileSync(file, "utf8");
  if (keccak256(toBytes(text)) !== hash) return c.json({ error: "not found" }, 404);
  return c.json(JSON.parse(text), 200, cache(86_400));
});

/** A Keeper's recent activity (meals, discards, rerolls, NPC trades, rolls, rewards), by name. */
app.get("/api/farmhand/:name/activity", async (c) => {
  const ch = await charByName(c.req.param("name"));
  if (!ch) return c.json({ error: "no such farmhand" }, 404);
  const rows = await db.select({ ts: schema.activity.ts, kind: schema.activity.kind, data: schema.activity.data })
    .from(schema.activity).where(eq(schema.activity.charId, ch.id)).orderBy(desc(schema.activity.ts)).limit(limitOf(c.req.query("limit")));
  return c.json(json(rows), 200, cache(10));
});

export default app;
