import { ponder, type Context } from "ponder:registry";
import schema from "ponder:schema";
import { keccak256, toBytes, zeroAddress, type Address } from "viem";
import { readFileSync } from "node:fs";
import { CLASS_COMPONENT, CLASS_T3 } from "./catalog";

const DAY = 86_400n;
const CHAPTER = 30n * DAY;

// minting contracts by address, for the "where did this supply come from" view
const deployment = JSON.parse(
  readFileSync(process.env.DEPLOYMENT ?? "../../packages/contracts/deployments/local.json", "utf8"),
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

const dayOf = (ts: bigint) => Number(ts / DAY);
const emptyDay = (day: number) => ({
  day, active: 0, marksMinted: 0n, marksBurned: 0n, trades: 0, volumeWei: 0n, feesWei: 0n,
  faucets: {} as Record<string, string>,
  sinks: {} as Record<string, string>,
});

async function dailyStats(context: Context, ts: bigint) {
  const day = dayOf(ts);
  return (await context.db.find(schema.dailyStats, { day })) ?? emptyDay(day);
}

async function saveDaily(context: Context, row: Awaited<ReturnType<typeof dailyStats>>) {
  const { day, ...rest } = row;
  await context.db.insert(schema.dailyStats).values(row).onConflictDoUpdate(rest);
}

/** Counts a character as active on that UTC day (any work batch, like GameActions.activeCount). */
async function active(context: Context, charId: number, ts: bigint) {
  const day = dayOf(ts);
  if (await context.db.find(schema.dailyActive, { day, charId })) return;
  await context.db.insert(schema.dailyActive).values({ day, charId });
  const d = await dailyStats(context, ts);
  await saveDaily(context, { ...d, active: d.active + 1 });
}

async function activity(context: Context, event: { transaction: { hash: string }; log: { logIndex: number }; block: { timestamp: bigint } }, charId: number, kind: string, data: Record<string, string | number | boolean>) {
  await context.db.insert(schema.activity).values({ id: logId(event), ts: event.block.timestamp, charId, kind, data }).onConflictDoNothing();
}

async function gov(context: Context, event: { transaction: { hash: string }; log: { logIndex: number }; block: { timestamp: bigint } }, contract: string, kind: string, data: Record<string, string | number | boolean>) {
  await context.db.insert(schema.govEvent).values({ id: logId(event), ts: event.block.timestamp, contract, kind, data }).onConflictDoNothing();
}

const str = (v: unknown) => (typeof v === "bigint" ? v.toString() : (v as string | number | boolean));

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

ponder.on("GameItems:InventoryChanged", async ({ event, context }) => {
  const { by: operator, from, to, item, amount: value } = event.args;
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
    const source = nameOf.get(operator.toLowerCase()) ?? (mint ? "other" : "MarketListing"); // players burn only listing fees
    if (mint) {
      await context.db
        .insert(schema.mintSource)
        .values({ item, source, amount: value })
        .onConflictDoUpdate((row) => ({ amount: row.amount + value }));
    }
    if (item === 1) {
      const d = await dailyStats(context, event.block.timestamp);
      const side = mint ? d.faucets : d.sinks;
      const next = { ...side, [source]: (BigInt(side[source] ?? "0") + value).toString() };
      await saveDaily(context, mint
        ? { ...d, marksMinted: d.marksMinted + value, faucets: next }
        : { ...d, marksBurned: d.marksBurned + value, sinks: next });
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
  const d = await dailyStats(context, event.block.timestamp);
  await saveDaily(context, { ...d, trades: d.trades + 1, volumeWei: d.volumeWei + price * BigInt(qty), feesWei: d.feesWei + fee });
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
  await active(context, event.args.charId, event.block.timestamp);
});

ponder.on("GameActions:Started", async ({ event, context }) => {
  await active(context, event.args.charId, event.block.timestamp);
});

ponder.on("Workshop:Crafted", async ({ event, context }) => {
  const { charId, recipeId, outQty, emberMilli } = event.args;
  await produced(context, charId, event.block.timestamp, emberMilli);
  const r = await context.db.find(schema.recipe, { id: recipeId });
  const out = r && (await context.db.find(schema.item, { id: r.output }));
  if (out && (out.cls === CLASS_COMPONENT || out.cls === CLASS_T3)) {
    await credit(context, charId, event.block.timestamp, "craft", (out.energyMilli * outQty) / 5n); // 0.2 × E
  }
});

ponder.on("Board:OrderDelivered", async ({ event, context }) => {
  const { charId, slot, energyMilli, item, qty, marks } = event.args;
  await credit(context, charId, event.block.timestamp, "orders", energyMilli);
  await context.db
    .insert(schema.delivery)
    .values({ day: dayOf(event.block.timestamp), item, units: qty, marks, orders: 1 })
    .onConflictDoUpdate((row) => ({ units: row.units + qty, marks: row.marks + marks, orders: row.orders + 1 }));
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
  const { charId, project, bundle: bi, item, qty, energyMilli } = event.args;
  const def = await context.client.readContract({
    abi: context.contracts.ProjectBoard.abi,
    address: context.contracts.ProjectBoard.address,
    functionName: "bundleDef",
    args: [bi],
  });
  const b = await context.db.find(schema.bundle, { idx: bi });
  const k = def.items.indexOf(item);
  if (b && k >= 0) {
    const donated = [...b.donated];
    donated[k] = (BigInt(donated[k]) + qty * 1000n).toString();
    await context.db.update(schema.bundle, { idx: bi }).set({ donated });
  }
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
  const it = await context.db.find(schema.item, { id: event.args.item });
  if (c) await context.db.update(schema.character, { id: c.id }).set({ charm: c.charm + (it?.charm ?? 0) });
});

ponder.on("Homestead:DecorRemoved", async ({ event, context }) => {
  const c = await context.db.find(schema.character, { id: event.args.charId });
  const it = await context.db.find(schema.item, { id: event.args.item });
  if (c) await context.db.update(schema.character, { id: c.id }).set({ charm: c.charm - (it?.charm ?? 0) });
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
    id: logId(event), ts: event.block.timestamp, kind: "param", param, oldValue, newValue, applied, reasonHash,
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

// ------------------------------------------------------------------ layer C: roles, upgrades, pauses, switches

// role id -> name, over every role the contracts define
const ROLE_NAMES = [
  "MINTER_ROLE", "GUARDIAN_ROLE", "FEE_ADMIN_ROLE", "REGISTRAR_ROLE", "WRITER_ROLE", "CATALOG_ADMIN", "CATALOG_ROLE",
  "CATALOG_ADMIN_ROLE", "ECONOMY_ROLE", "BOUNDS_ADMIN_ROLE", "PROJECT_ROLE", "MODULE_ROLE", "COLLECTOR_ROLE",
  "QUEST_ROLE", "PROPOSER_ROLE", "EXECUTOR_ROLE", "CANCELLER_ROLE",
];
const roleName = new Map<string, string>([
  ["0x0000000000000000000000000000000000000000000000000000000000000000", "DEFAULT_ADMIN_ROLE"],
  ...ROLE_NAMES.map((n) => [keccak256(toBytes(n)), n] as [string, string]),
]);
const holderOf = (a: Address) => nameOf.get(a.toLowerCase()) ?? a;

const ALL = [
  "CharacterRegistry", "GameItems", "GameActions", "Workshop", "Board", "Shop", "Homestead", "ProjectBoard",
  "QuestBook", "QuestBoard", "Drops", "EconomyConfig", "ItemRegistry", "RecipeBook", "Timelock",
] as const;
const PROXIES = ["GameActions", "Workshop", "Board", "Shop", "Homestead", "ProjectBoard", "QuestBook", "QuestBoard", "Drops"] as const;
const PAUSABLE = ["GameActions", "Workshop", "Board", "Shop", "Homestead", "ProjectBoard", "QuestBoard"] as const;

// one handler for an event many contracts share; `any` because Ponder types each event per contract, and these
// handlers read the args by the names every contract's ABI gives them (role, account, sender, implementation)
const on = (contract: string, name: string, fn: (args: { event: any; context: Context }) => Promise<void>) =>
  (ponder.on as any)(`${contract}:${name}`, fn);

for (const c of ALL) {
  on(c, "RoleGranted", async ({ event, context }) => {
    const r = roleName.get(event.args.role) ?? event.args.role;
    await context.db
      .insert(schema.role)
      .values({ contract: c, role: r, account: event.args.account, holder: holderOf(event.args.account), since: event.block.timestamp })
      .onConflictDoNothing();
    await gov(context, event, c, "role_granted", { role: r, holder: holderOf(event.args.account), by: holderOf(event.args.sender) });
  });
  on(c, "RoleRevoked", async ({ event, context }) => {
    const r = roleName.get(event.args.role) ?? event.args.role;
    await context.db.delete(schema.role, { contract: c, role: r, account: event.args.account });
    await gov(context, event, c, "role_revoked", { role: r, holder: holderOf(event.args.account), by: holderOf(event.args.sender) });
  });
}
for (const c of PROXIES) {
  on(c, "Upgraded", async ({ event, context }) => gov(context, event, c, "upgraded", { implementation: event.args.implementation }));
}
for (const c of PAUSABLE) {
  on(c, "Paused", async ({ event, context }) => gov(context, event, c, "paused", { by: holderOf(event.args.account) }));
  on(c, "Unpaused", async ({ event, context }) => gov(context, event, c, "unpaused", { by: holderOf(event.args.account) }));
}

ponder.on("GameItems:NewOrdersPaused", async ({ event, context }) => gov(context, event, "GameItems", "new_orders_paused", { paused: event.args.paused }));
ponder.on("GameItems:FeeChanged", async ({ event, context }) => gov(context, event, "GameItems", "fee_changed", { bps: event.args.bps }));
ponder.on("GameItems:FeeRecipientChanged", async ({ event, context }) =>
  gov(context, event, "GameItems", "fee_recipient_changed", { recipient: holderOf(event.args.recipient) }));
ponder.on("Timelock:MinDelayChange", async ({ event, context }) =>
  gov(context, event, "Timelock", "min_delay_changed", { from: str(event.args.oldDuration), to: str(event.args.newDuration) }));
ponder.on("Drops:RouterChanged", async ({ event, context }) => gov(context, event, "Drops", "router_changed", { router: event.args.router }));
ponder.on("EconomyConfig:AIFrozen", async ({ event, context }) => gov(context, event, "EconomyConfig", "ai_frozen", { frozen: event.args.frozen }));
ponder.on("EconomyConfig:GuardModeChanged", async ({ event, context }) =>
  gov(context, event, "EconomyConfig", "guard_mode", { mode: event.args.mode === 1 ? "LIVE" : "SHADOW" }));
ponder.on("EconomyConfig:BoundsChanged", async ({ event, context }) =>
  gov(context, event, "EconomyConfig", "bounds_changed", { param: event.args.param, min: event.args.min, max: event.args.max }));
ponder.on("EconomyConfig:EventAdded", async ({ event, context }) => gov(context, event, "EconomyConfig", "event_added", { id: event.args.id }));
ponder.on("GameActions:EffectUnlocked", async ({ event, context }) =>
  gov(context, event, "GameActions", "effect_unlocked", { effect: str(event.args.effect) }));
ponder.on("GameActions:GatherBonusAdded", async ({ event, context }) =>
  gov(context, event, "GameActions", "gather_bonus", { kind: event.args.kind, key: event.args.key, bps: event.args.bps }));
ponder.on("ProjectBoard:ProjectAdded", async ({ event, context }) =>
  gov(context, event, "ProjectBoard", "project_added", { project: event.args.project, bundles: event.args.bundles }));

// ------------------------------------------------------------------ the Mayor (AI) in the open

ponder.on("EconomyConfig:OrderWeightProposed", async ({ event, context }) => {
  const { item, oldWeight, newWeight, reasonHash, applied } = event.args;
  await context.db.insert(schema.decree).values({
    id: logId(event), ts: event.block.timestamp, kind: "weight", param: item, oldValue: oldWeight, newValue: newWeight, applied, reasonHash,
  });
});

ponder.on("EconomyConfig:ParamVetoed", async ({ event, context }) => {
  await context.db.insert(schema.decree).values({
    id: logId(event), ts: event.block.timestamp, kind: "veto", param: event.args.param, oldValue: 0,
    newValue: event.args.restoredValue, applied: true, reasonHash: "0x0000000000000000000000000000000000000000000000000000000000000000",
  });
});

ponder.on("QuestBook:QuestCreated", async ({ event, context }) => {
  const byMayor = await context.db.find(schema.role, { contract: "QuestBook", role: "QUEST_ROLE", account: event.transaction.from });
  await context.db.insert(schema.questDef).values({
    questId: event.args.questId, kind: event.args.kind, author: byMayor ? "mayor" : "catalog",
    contentHash: event.args.contentHash, ts: event.block.timestamp,
  });
});

ponder.on("QuestBook:ErrandPoolPublished", async ({ event, context }) => {
  await context.db.insert(schema.errandPool).values({ day: event.args.day, questIds: [...event.args.questIds] }).onConflictDoNothing();
});

// ------------------------------------------------------------------ catalog, as the registries emitted it

ponder.on("ItemRegistry:ItemAdded", async ({ event, context }) => {
  const { id, item: it, details } = event.args;
  await context.db.insert(schema.item).values({
    id, cls: it.class, energyMilli: it.energyMilli, stack: it.stack, profession: it.profession, tradable: it.tradable,
    npcBand: it.npcBand, charm: details.charm,
  });
});

ponder.on("ItemRegistry:DropAdded", async ({ event, context }) => {
  await context.db.insert(schema.drop).values({ profession: event.args.profession, item: event.args.item, ppm: event.args.ppm });
});

ponder.on("RecipeBook:RecipeAdded", async ({ event, context }) => {
  const r = event.args.recipe;
  await context.db.insert(schema.recipe).values({
    id: event.args.id, output: r.output, outQty: r.outQty, energy: r.energy, source: r.source, scroll: r.scroll,
  });
});

ponder.on("Board:PoolItemAdded", async ({ event, context }) => {
  await context.db.insert(schema.poolItem).values({ item: event.args.item, weightBps: event.args.weightBps, minRank: event.args.minRank });
});

ponder.on("CharacterRegistry:RecipeLearned", async ({ event, context }) => {
  await context.db
    .insert(schema.knownRecipe)
    .values({ charId: event.args.id, recipeId: event.args.recipeId, ts: event.block.timestamp })
    .onConflictDoNothing();
});

// ------------------------------------------------------------------ activity log and the rest of the Chronicle

ponder.on("GameActions:Ate", async ({ event, context }) =>
  activity(context, event, event.args.charId, "ate", { item: event.args.item, qty: str(event.args.qty), ember: str(event.args.emberMilli) }));
ponder.on("Workshop:Discarded", async ({ event, context }) =>
  activity(context, event, event.args.charId, "discarded", { item: event.args.item, qty: str(event.args.qty) }));
ponder.on("Board:OrderRerolled", async ({ event, context }) => activity(context, event, event.args.charId, "rerolled", { slot: event.args.slot }));
ponder.on("Shop:NpcTrade", async ({ event, context }) =>
  activity(context, event, event.args.charId, event.args.bought ? "npc_buy" : "npc_sell", {
    item: event.args.item, qty: str(event.args.qty), marks: str(event.args.marks),
  }));
ponder.on("Shop:PimSale", async ({ event, context }) =>
  activity(context, event, event.args.charId, "pim_buy", { item: event.args.item, marks: str(event.args.marks) }));
ponder.on("Shop:EventShopSale", async ({ event, context }) =>
  activity(context, event, event.args.charId, "event_shop", { event: event.args.eventId, item: event.args.item, tickets: str(event.args.tickets) }));
ponder.on("Drops:RollQueued", async ({ event, context }) =>
  activity(context, event, event.args.charId, "roll_queued", { collects: event.args.collects }));
ponder.on("Drops:RollSkipped", async ({ event, context }) =>
  activity(context, event, event.args.charId, "roll_skipped", { collects: event.args.collects, reason: ["no_fee", "queue_full", "no_router"][event.args.reason] ?? event.args.reason }));
ponder.on("ProjectBoard:BundleRewardClaimed", async ({ event, context }) =>
  activity(context, event, event.args.charId, "bundle_reward", { bundle: event.args.bundle }));
ponder.on("ProjectBoard:TierClaimed", async ({ event, context }) => {
  const { charId, project, tier } = event.args;
  await activity(context, event, charId, "tier", { project, tier });
  if (tier === 3) await chronicle(context, logId(event), event.block.timestamp, "gold_contributor", charId, { project });
});
ponder.on("Homestead:GoldRewarded", async ({ event, context }) =>
  activity(context, event, event.args.charId, "gold_reward", { goldSlots: event.args.goldSlots }));
// Homestead:Stored repeats GameItems:Stashed (same move, same amounts): Stashed is indexed, Stored is not.
ponder.on("Homestead:FarmUpgraded", async ({ event, context }) =>
  activity(context, event, event.args.charId, event.args.workSlots ? "work_slots_upgraded" : "pack_upgraded", { tier: event.args.tier }));
ponder.on("CharacterRegistry:ProfessionsEnabled", async ({ event, context }) =>
  gov(context, event, "CharacterRegistry", "professions_enabled", { count: event.args.count }));
