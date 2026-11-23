import { Hono } from "hono";
import { db, publicClients } from "ponder:api";
import schema from "ponder:schema";
import { and, desc, eq, sql } from "ponder";
import { readFileSync } from "node:fs";
import { itemInfo } from "../catalog";
import * as abis from "../../abis/index";
import { toFunctionSelector, type AbiFunction } from "viem";

// Public read API (TECHSPEC §12). Never returns an address or a BNB balance (red line #9): characters are looked
// up by their .ai name only, and order books show prices and quantities, not who is behind them.
const app = new Hono();
const deployment = JSON.parse(
  readFileSync(process.env.DEPLOYMENT ?? "../../packages/contracts/deployments/31337.json", "utf8"),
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
  const [ch] = await db.select().from(schema.character).where(eq(schema.character.name, handle(c.req.param("name"))));
  if (!ch) return c.json({ error: "no such farmhand" }, 404);
  const [items, badges] = await Promise.all([
    db.select().from(schema.balance).where(eq(schema.balance.charId, ch.id)),
    db.select().from(schema.badge).where(eq(schema.badge.charId, ch.id)),
  ]);
  return c.json(
    json({
      name: `${ch.name}.ai`,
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

app.get("/api/market/:item", async (c) => {
  const item = Number(c.req.param("item"));
  const [bids, asks, trades] = await Promise.all([
    db.select({ price: schema.bookOrder.price, qty: sql<number>`sum(${schema.bookOrder.qty})` }).from(schema.bookOrder)
      .where(and(eq(schema.bookOrder.item, item), eq(schema.bookOrder.isBid, true)))
      .groupBy(schema.bookOrder.price).orderBy(desc(schema.bookOrder.price)).limit(10),
    db.select({ price: schema.bookOrder.price, qty: sql<number>`sum(${schema.bookOrder.qty})` }).from(schema.bookOrder)
      .where(and(eq(schema.bookOrder.item, item), eq(schema.bookOrder.isBid, false)))
      .groupBy(schema.bookOrder.price).orderBy(schema.bookOrder.price).limit(10),
    db.select({ price: schema.trade.price, qty: schema.trade.qty, ts: schema.trade.ts }).from(schema.trade)
      .where(eq(schema.trade.item, item)).orderBy(desc(schema.trade.ts)).limit(20),
  ]);
  const info = itemInfo.get(item);
  return c.json(json({ item, key: info?.key, energyMilli: info?.energyMilli, bids, asks, trades }), 200, cache(3));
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

/** ERC-1155 metadata (GameItems.uri). */
app.get("/meta/:file", async (c) => {
  const id = Number(c.req.param("file").replace(/\.json$/, ""));
  const info = itemInfo.get(id);
  if (!info) return c.json({ error: "unknown item" }, 404);
  return c.json(
    json({ name: info.name, description: `Farmhands item: ${info.name}`, properties: { key: info.key, class: info.cls, energy: Number(info.energyMilli) / 1000 } }),
    200,
    cache(3600),
  );
});

export default app;
