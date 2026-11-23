import { ponder, type Context } from "ponder:registry";
import schema from "ponder:schema";
import { zeroAddress, type Address } from "viem";
import { readFileSync } from "node:fs";
import { CLASS_COMPONENT, CLASS_T3, itemInfo, recipeOutput } from "./catalog";

const DAY = 86_400n;
const CHAPTER = 30n * DAY;

// minting contracts by address, for the "where did this supply come from" view
const deployment = JSON.parse(
  readFileSync(process.env.DEPLOYMENT ?? "../../packages/contracts/deployments/31337.json", "utf8"),
) as Record<string, string>;
const nameOf = new Map(
  Object.entries(deployment)
    .filter(([, v]) => typeof v === "string" && v.startsWith("0x"))
    .map(([k, v]) => [v.toLowerCase(), k]),
);
const gameItems = (deployment.GameItems ?? "").toLowerCase();

async function charIdOf(context: Context, address: Address): Promise<number | undefined> {
  return (await context.db.find(schema.ownerMap, { address: address.toLowerCase() as Address }))?.charId;
}

async function addBalance(context: Context, charId: number, item: number, pack: bigint, stored = 0n) {
  await context.db
    .insert(schema.balance)
    .values({ charId, item, pack, stored })
    .onConflictDoUpdate((row) => ({ pack: row.pack + pack, stored: row.stored + stored }));
}

async function chapterAt(context: Context, ts: bigint): Promise<number> {
  const start = await context.client.readContract({
    abi: context.contracts.ProjectBoard.abi,
    address: context.contracts.ProjectBoard.address,
    functionName: "chapterStart",
  });
  return start === 0 ? 0 : Number((ts - BigInt(start)) / CHAPTER) + 1; // 0 = before the public opening
}

async function workDay(context: Context, charId: number, day: number) {
  return (await context.db.find(schema.workDay, { charId, day })) ?? { charId, day, produced: 0n, credited: 0n };
}

async function produced(context: Context, charId: number, ts: bigint, energyMilli: bigint) {
  const day = Number(ts / DAY);
  await context.db
    .insert(schema.workDay)
    .values({ charId, day, produced: energyMilli, credited: 0n })
    .onConflictDoUpdate((row) => ({ produced: row.produced + energyMilli }));
}

type Source = "orders" | "quests" | "donations" | "craft";

/**
 * Leaderboard credit (ECONOMY §12). Orders, quests and donations are capped by the character's own work: E credited
 * over the last 7 days ≤ 1.0 × E it produced in them, so goods bought with BNB never buy rank. Craft credit is work.
 */
async function credit(context: Context, charId: number, ts: bigint, source: Source, energyMilli: bigint) {
  let e = energyMilli;
  const day = Number(ts / DAY);
  if (source !== "craft") {
    let room = 0n;
    for (let d = day - 6; d <= day; ++d) {
      const w = await workDay(context, charId, d);
      room += w.produced - w.credited;
    }
    if (room < 0n) room = 0n;
    if (e > room) e = room;
    if (e === 0n) return;
    await context.db
      .insert(schema.workDay)
      .values({ charId, day, produced: 0n, credited: e })
      .onConflictDoUpdate((row) => ({ credited: row.credited + e }));
  }
  const chapter = await chapterAt(context, ts);
  const zero = { orders: 0n, quests: 0n, donations: 0n, craft: 0n };
  await context.db
    .insert(schema.lbChapter)
    .values({ chapter, charId, points: e, ...zero, [source]: e })
    .onConflictDoUpdate((row) => ({ points: row.points + e, [source]: row[source] + e }));
  await context.db
    .insert(schema.lbAllTime)
    .values({ charId, points: e })
    .onConflictDoUpdate((row) => ({ points: row.points + e }));
  const profession = (await context.db.find(schema.character, { id: charId }))?.profession ?? 0;
  await context.db
    .insert(schema.lbProfession)
    .values({ chapter, profession, charId, points: e })
    .onConflictDoUpdate((row) => ({ points: row.points + e }));
}

async function chronicle(context: Context, id: string, ts: bigint, kind: string, charId: number | null, data: Record<string, number | string>) {
  await context.db.insert(schema.chronicle).values({ id, ts, kind, charId, data }).onConflictDoNothing();
}

const logId = (event: { transaction: { hash: string }; log: { logIndex: number } }) =>
  `${event.transaction.hash}-${event.log.logIndex}`;

// ------------------------------------------------------------------ characters

ponder.on("CharacterRegistry:CharacterClaimed", async ({ event, context }) => {
  const { id, owner, name, profession } = event.args;
  await context.db.insert(schema.character).values({
    id, name, profession, farmXp: 0n, rank: 1, levels: [1, 1, 1], charm: 0, createdAt: event.block.timestamp,
  });
  await context.db.insert(schema.ownerMap).values({ address: owner.toLowerCase() as Address, charId: id });
  await chronicle(context, logId(event), event.block.timestamp, "claimed", id, { profession });
});

ponder.on("CharacterRegistry:XpGained", async ({ event, context }) => {
  const { id, kind, amount, newLevel } = event.args;
  const c = await context.db.find(schema.character, { id });
  if (!c) return;
  if (kind === 0) {
    await context.db.update(schema.character, { id }).set({ farmXp: c.farmXp + amount, rank: newLevel });
    if (newLevel > c.rank && newLevel % 10 === 0) {
      await chronicle(context, logId(event), event.block.timestamp, "rank", id, { rank: newLevel });
    }
  } else {
    const levels = [...c.levels];
    levels[kind - 1] = newLevel;
    await context.db.update(schema.character, { id }).set({ levels });
  }
});

ponder.on("CharacterRegistry:ProfessionChanged", async ({ event, context }) => {
  await context.db.update(schema.character, { id: event.args.id }).set({ profession: event.args.to });
});

ponder.on("CharacterRegistry:BadgeAwarded", async ({ event, context }) => {
  const { id, badgeId } = event.args;
  await context.db.insert(schema.badge).values({ charId: id, badge: badgeId, ts: event.block.timestamp }).onConflictDoNothing();
  await chronicle(context, logId(event), event.block.timestamp, "badge", id, { badge: badgeId });
});

// ------------------------------------------------------------------ items, supply, market

ponder.on("GameItems:TransferSingle", async ({ event, context }) => {
  const { operator, from, to, id, value } = event.args;
  const item = Number(id);
  if (from === zeroAddress || to === zeroAddress) {
    const mint = from === zeroAddress;
    await context.db
      .insert(schema.supply)
      .values({ item, total: mint ? value : -value, minted: mint ? value : 0n, burned: mint ? 0n : value })
      .onConflictDoUpdate((row) =>
        mint
          ? { total: row.total + value, minted: row.minted + value }
          : { total: row.total - value, burned: row.burned + value },
      );
    if (mint) {
      const source = nameOf.get(operator.toLowerCase()) ?? "other";
      await context.db
        .insert(schema.mintSource)
        .values({ item, source, amount: value })
        .onConflictDoUpdate((row) => ({ amount: row.amount + value }));
    }
  }
  // escrow (the GameItems contract itself) is not a character: only the player side moves
  if (from !== zeroAddress && from.toLowerCase() !== gameItems) {
    const c = await charIdOf(context, from);
    if (c !== undefined) await addBalance(context, c, item, -value);
  }
  if (to !== zeroAddress && to.toLowerCase() !== gameItems) {
    const c = await charIdOf(context, to);
    if (c !== undefined) await addBalance(context, c, item, value);
  }
});

ponder.on("GameItems:Stashed", async ({ event, context }) => {
  const c = await charIdOf(context, event.args.owner);
  if (c !== undefined) await addBalance(context, c, Number(event.args.id), -event.args.delta, event.args.delta);
});

ponder.on("GameItems:OrderPlaced", async ({ event, context }) => {
  const { id, owner, item, isBid, price, qty } = event.args;
  const charId = (await charIdOf(context, owner)) ?? 0;
  await context.db.insert(schema.bookOrder).values({ id, charId, item, isBid, price, qty, placedAt: event.block.timestamp });
});

ponder.on("GameItems:OrderFilled", async ({ event, context }) => {
  const { makerId, item, maker, taker, takerIsBid, price, qty, fee } = event.args;
  await context.db.insert(schema.trade).values({
    id: logId(event), item, price, qty, fee, takerIsBid, ts: event.block.timestamp,
    makerId: (await charIdOf(context, maker)) ?? 0,
    takerId: (await charIdOf(context, taker)) ?? 0,
  });
  const o = await context.db.find(schema.bookOrder, { id: makerId });
  if (o) await context.db.update(schema.bookOrder, { id: makerId }).set({ qty: o.qty - qty });
  const hour = event.block.timestamp - (event.block.timestamp % 3_600n);
  const units = BigInt(qty);
  await context.db
    .insert(schema.candle)
    .values({ item, hour, open: price, high: price, low: price, close: price, volume: units })
    .onConflictDoUpdate((row) => ({
      high: price > row.high ? price : row.high,
      low: price < row.low ? price : row.low,
      close: price,
      volume: row.volume + units,
    }));
});

ponder.on("GameItems:OrderRemoved", async ({ event, context }) => {
  await context.db.delete(schema.bookOrder, { id: event.args.id });
});

// ------------------------------------------------------------------ work and boards

ponder.on("GameActions:Gathered", async ({ event, context }) => {
  await produced(context, event.args.charId, event.block.timestamp, event.args.energyMilli);
});

ponder.on("Workshop:Crafted", async ({ event, context }) => {
  const { charId, recipeId, outQty, emberMilli } = event.args;
  await produced(context, charId, event.block.timestamp, emberMilli);
  const r = recipeOutput.get(recipeId);
  const out = r && itemInfo.get(r.output);
  if (out && (out.cls === CLASS_COMPONENT || out.cls === CLASS_T3)) {
    await credit(context, charId, event.block.timestamp, "craft", (out.energyMilli * outQty) / 5n); // 0.2 × E
  }
});

ponder.on("Board:OrderDelivered", async ({ event, context }) => {
  const { charId, slot, energyMilli } = event.args;
  await credit(context, charId, event.block.timestamp, "orders", energyMilli);
  if (slot >= 7) {
    const m = await context.db.find(schema.meta, { id: 0 });
    const ev = m && (await context.db.find(schema.valleyEvent, { startsAt: m.lastEventStartsAt }));
    if (ev && !ev.cancelled && event.block.timestamp < ev.endsAt) {
      await context.db
        .insert(schema.lbEvent)
        .values({ startsAt: ev.startsAt, eventId: ev.eventId, charId, points: energyMilli })
        .onConflictDoUpdate((row) => ({ points: row.points + energyMilli }));
    }
  }
});

ponder.on("QuestBoard:QuestCompleted", async ({ event, context }) => {
  await credit(context, event.args.charId, event.block.timestamp, "quests", event.args.energyMilli);
  await questStatus(context, event.args.charId, event.args.questId, event.block.timestamp, "done");
});

ponder.on("ProjectBoard:Contributed", async ({ event, context }) => {
  const { charId, project, energyMilli } = event.args;
  await context.db
    .insert(schema.contribution)
    .values({ project, charId, energy: energyMilli })
    .onConflictDoUpdate((row) => ({ energy: row.energy + energyMilli }));
  await credit(context, charId, event.block.timestamp, "donations", energyMilli);
});

ponder.on("ProjectBoard:BundleOpened", async ({ event, context }) => {
  const { bundle, requiredMilli } = event.args;
  const project = await context.client.readContract({
    abi: context.contracts.ProjectBoard.abi,
    address: context.contracts.ProjectBoard.address,
    functionName: "activeProject",
  });
  await context.db
    .insert(schema.bundle)
    .values({ idx: bundle, project, required: requiredMilli.map(String), donated: ["0", "0", "0"], openedAt: event.block.timestamp })
    .onConflictDoNothing();
});

ponder.on("ProjectBoard:RequirementLowered", async ({ event, context }) => {
  await context.db.update(schema.bundle, { idx: event.args.bundle }).set({ required: event.args.requiredMilli.map(String) });
});

ponder.on("ProjectBoard:BundleCompleted", async ({ event, context }) => {
  const { project, bundle } = event.args;
  await context.db.update(schema.bundle, { idx: bundle }).set({ completedAt: event.block.timestamp });
  await chronicle(context, logId(event), event.block.timestamp, "bundle", null, { project, bundle });
});

ponder.on("ProjectBoard:ProjectCompleted", async ({ event, context }) => {
  await context.db
    .insert(schema.projectState)
    .values({ idx: event.args.project, completedAt: event.block.timestamp })
    .onConflictDoUpdate({ completedAt: event.block.timestamp });
  await chronicle(context, logId(event), event.block.timestamp, "project", null, { project: event.args.project });
});

ponder.on("Drops:DropFound", async ({ event, context }) => {
  const { charId, item } = event.args;
  await chronicle(context, logId(event), event.block.timestamp, "rare_find", charId, { item });
});

ponder.on("Homestead:DecorPlaced", async ({ event, context }) => {
  const c = await context.db.find(schema.character, { id: event.args.charId });
  if (c) await context.db.update(schema.character, { id: c.id }).set({ charm: c.charm + (itemInfo.get(event.args.item)?.charm ?? 0) });
});

ponder.on("Homestead:DecorRemoved", async ({ event, context }) => {
  const c = await context.db.find(schema.character, { id: event.args.charId });
  if (c) await context.db.update(schema.character, { id: c.id }).set({ charm: c.charm - (itemInfo.get(event.args.item)?.charm ?? 0) });
});

// ------------------------------------------------------------------ valley: events, decrees, timelock

ponder.on("EconomyConfig:EventScheduled", async ({ event, context }) => {
  const { id, startsAt, endsAt } = event.args;
  await context.db
    .insert(schema.valleyEvent)
    .values({ startsAt: BigInt(startsAt), eventId: id, endsAt: BigInt(endsAt), cancelled: false })
    .onConflictDoNothing();
  await context.db
    .insert(schema.meta)
    .values({ id: 0, lastEventStartsAt: BigInt(startsAt) })
    .onConflictDoUpdate({ lastEventStartsAt: BigInt(startsAt) });
});

ponder.on("EconomyConfig:EventCancelled", async ({ event, context }) => {
  const m = await context.db.find(schema.meta, { id: 0 });
  if (m) await context.db.update(schema.valleyEvent, { startsAt: m.lastEventStartsAt }).set({ cancelled: true });
});

ponder.on("EconomyConfig:ParamProposed", async ({ event, context }) => {
  const { param, oldValue, newValue, reasonHash, applied } = event.args;
  await context.db.insert(schema.decree).values({
    id: logId(event), ts: event.block.timestamp, param, oldValue, newValue, applied, reasonHash,
  });
});

ponder.on("Timelock:CallScheduled", async ({ event, context }) => {
  const { id, target, data, delay } = event.args;
  await context.db
    .insert(schema.timelockOp)
    .values({
      id, target: nameOf.get(target.toLowerCase()) ?? target, selector: data.slice(0, 10) as `0x${string}`, data,
      readyAt: event.block.timestamp + delay, status: "scheduled",
    })
    .onConflictDoNothing();
});

ponder.on("Timelock:CallExecuted", async ({ event, context }) => {
  await context.db.update(schema.timelockOp, { id: event.args.id }).set({ status: "executed" });
});

ponder.on("Timelock:Cancelled", async ({ event, context }) => {
  await context.db.update(schema.timelockOp, { id: event.args.id }).set({ status: "cancelled" });
});

// ------------------------------------------------------------------ quest log

async function questStatus(context: Context, charId: number, questId: number, ts: bigint, status: string, step?: number) {
  await context.db
    .insert(schema.questProgress)
    .values({ charId, questId, step: step ?? 0, status, updatedAt: ts })
    .onConflictDoUpdate((row) => ({ step: step ?? (status === "active" ? 0 : row.step), status, updatedAt: ts }));
}

ponder.on("QuestBoard:QuestAccepted", async ({ event, context }) => {
  await questStatus(context, event.args.charId, event.args.questId, event.block.timestamp, "active", 0);
});

ponder.on("QuestBoard:StepCompleted", async ({ event, context }) => {
  await questStatus(context, event.args.charId, event.args.questId, event.block.timestamp, "active", event.args.step + 1);
});

ponder.on("QuestBoard:QuestAbandoned", async ({ event, context }) => {
  await questStatus(context, event.args.charId, event.args.questId, event.block.timestamp, "abandoned", 0);
});
