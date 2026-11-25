import { index, onchainTable, primaryKey } from "ponder";

// Public reads never return addresses or BNB balances (red line #9): characters are found by name only.

export const character = onchainTable("character", (t) => ({
  id: t.integer().primaryKey(),
  name: t.text().notNull(),
  profession: t.integer().notNull(),
  farmXp: t.bigint().notNull(), // milli-XP
  rank: t.integer().notNull(),
  levels: t.json().$type<number[]>().notNull(), // Farmer, Miner, Woodcutter
  charm: t.integer().notNull(),
  createdAt: t.bigint().notNull(),
}));

/** Internal: owner address -> character, to attribute GameItems transfers. Never exposed by the API. */
export const ownerMap = onchainTable("owner_map", (t) => ({
  address: t.hex().primaryKey(),
  charId: t.integer().notNull(),
}));

export const balance = onchainTable(
  "balance",
  (t) => ({ charId: t.integer().notNull(), item: t.integer().notNull(), pack: t.bigint().notNull(), stored: t.bigint().notNull() }),
  (x) => ({ pk: primaryKey({ columns: [x.charId, x.item] }) }),
);

/** Layer C: every item's supply and where it came from, so inflation is visible to anyone. */
export const supply = onchainTable("supply", (t) => ({
  item: t.integer().primaryKey(),
  total: t.bigint().notNull(),
  minted: t.bigint().notNull(),
  burned: t.bigint().notNull(),
}));

export const mintSource = onchainTable(
  "mint_source",
  (t) => ({ item: t.integer().notNull(), source: t.text().notNull(), amount: t.bigint().notNull() }),
  (x) => ({ pk: primaryKey({ columns: [x.item, x.source] }) }),
);

export const bookOrder = onchainTable("book_order", (t) => ({
  id: t.bigint().primaryKey(),
  charId: t.integer().notNull(),
  item: t.integer().notNull(),
  isBid: t.boolean().notNull(),
  price: t.bigint().notNull(), // wei per unit
  qty: t.integer().notNull(), // remaining
  placedAt: t.bigint().notNull(),
}));

export const trade = onchainTable("trade", (t) => ({
  id: t.text().primaryKey(),
  item: t.integer().notNull(),
  price: t.bigint().notNull(),
  qty: t.integer().notNull(),
  fee: t.bigint().notNull(),
  makerId: t.integer().notNull(),
  takerId: t.integer().notNull(),
  takerIsBid: t.boolean().notNull(),
  ts: t.bigint().notNull(),
}));

export const bundle = onchainTable("bundle", (t) => ({
  idx: t.integer().primaryKey(),
  project: t.integer().notNull(),
  required: t.json().$type<string[]>().notNull(), // milli-units per item slot
  donated: t.json().$type<string[]>().notNull(), // milli-units, kept in step with Contributed
  openedAt: t.bigint().notNull(),
  completedAt: t.bigint(),
}));

export const projectState = onchainTable("project_state", (t) => ({
  idx: t.integer().primaryKey(),
  completedAt: t.bigint(),
}));

/** Restoration board: E given to one project, uncapped (a thank-you list, ECONOMY §12). */
export const contribution = onchainTable(
  "contribution",
  (t) => ({ project: t.integer().notNull(), charId: t.integer().notNull(), energy: t.bigint().notNull() }),
  (x) => ({ pk: primaryKey({ columns: [x.project, x.charId] }) }),
);

/** Own-work cap ledger: E a character produced and E credited to its boards, per UTC day. */
export const workDay = onchainTable(
  "work_day",
  (t) => ({ charId: t.integer().notNull(), day: t.integer().notNull(), produced: t.bigint().notNull(), credited: t.bigint().notNull() }),
  (x) => ({ pk: primaryKey({ columns: [x.charId, x.day] }) }),
);

export const lbChapter = onchainTable(
  "lb_chapter",
  (t) => ({
    chapter: t.integer().notNull(),
    charId: t.integer().notNull(),
    points: t.bigint().notNull(),
    orders: t.bigint().notNull(),
    quests: t.bigint().notNull(),
    donations: t.bigint().notNull(),
    craft: t.bigint().notNull(),
  }),
  (x) => ({ pk: primaryKey({ columns: [x.chapter, x.charId] }) }),
);

export const lbAllTime = onchainTable("lb_all_time", (t) => ({ charId: t.integer().primaryKey(), points: t.bigint().notNull() }));

export const lbProfession = onchainTable(
  "lb_profession",
  (t) => ({ chapter: t.integer().notNull(), profession: t.integer().notNull(), charId: t.integer().notNull(), points: t.bigint().notNull() }),
  (x) => ({ pk: primaryKey({ columns: [x.chapter, x.profession, x.charId] }) }),
);

export const lbEvent = onchainTable(
  "lb_event",
  (t) => ({ startsAt: t.bigint().notNull(), eventId: t.integer().notNull(), charId: t.integer().notNull(), points: t.bigint().notNull() }),
  (x) => ({ pk: primaryKey({ columns: [x.startsAt, x.charId] }) }),
);

export const valleyEvent = onchainTable("valley_event", (t) => ({
  startsAt: t.bigint().primaryKey(),
  eventId: t.integer().notNull(),
  endsAt: t.bigint().notNull(),
  cancelled: t.boolean().notNull(),
}));

export const badge = onchainTable(
  "badge",
  (t) => ({ charId: t.integer().notNull(), badge: t.integer().notNull(), ts: t.bigint().notNull() }),
  (x) => ({ pk: primaryKey({ columns: [x.charId, x.badge] }) }),
);

/** Valley Chronicle: rare finds, milestones, bundles and projects, rendered from templates by the web. */
export const chronicle = onchainTable("chronicle", (t) => ({
  id: t.text().primaryKey(),
  ts: t.bigint().notNull(),
  kind: t.text().notNull(),
  charId: t.integer(),
  data: t.json().$type<Record<string, number | string>>().notNull(),
}), (t) => ({ byTs: index("chronicle_by_ts").on(t.ts) }));

/** Layer C: every change waiting in the 48h timelock, so players see it coming. */
export const timelockOp = onchainTable("timelock_op", (t) => ({
  id: t.hex().primaryKey(),
  target: t.text().notNull(), // contract name, or the address when unknown
  selector: t.hex().notNull(),
  data: t.hex().notNull(),
  readyAt: t.bigint().notNull(),
  status: t.text().notNull(), // scheduled | executed | cancelled
}));

/** Mayor's Decrees: every Economy Guard proposal, applied or shadow, with its reason hash. */
export const decree = onchainTable("decree", (t) => ({
  id: t.text().primaryKey(),
  ts: t.bigint().notNull(),
  kind: t.text().notNull(), // param | weight | veto
  param: t.integer().notNull(), // EconomyConfig.Param, or the item id for a Notice Board weight
  oldValue: t.integer().notNull(),
  newValue: t.integer().notNull(),
  applied: t.boolean().notNull(),
  reasonHash: t.hex().notNull(),
}));

/** Singleton (id 0): the most recent scheduled event, so a cancellation can close it. */
export const meta = onchainTable("meta", (t) => ({
  id: t.integer().primaryKey(),
  lastEventStartsAt: t.bigint().notNull(),
}));

/** Quest log as events show it: what each Keeper has accepted, finished or dropped (for plan-context). */
export const questProgress = onchainTable(
  "quest_progress",
  (t) => ({
    charId: t.integer().notNull(),
    questId: t.integer().notNull(),
    step: t.integer().notNull(), // steps cleared so far
    status: t.text().notNull(), // active | done | abandoned
    updatedAt: t.bigint().notNull(),
  }),
  (x) => ({ pk: primaryKey({ columns: [x.charId, x.questId] }) }),
);

/** Hourly OHLCV per item on Market Row (prices in wei per unit). */
export const candle = onchainTable(
  "candle",
  (t) => ({
    item: t.integer().notNull(),
    hour: t.bigint().notNull(), // unix seconds at the start of the hour
    open: t.bigint().notNull(),
    high: t.bigint().notNull(),
    low: t.bigint().notNull(),
    close: t.bigint().notNull(),
    volume: t.bigint().notNull(), // units traded
  }),
  (x) => ({ pk: primaryKey({ columns: [x.item, x.hour] }) }),
);

/** Layer C: who holds which role on which contract right now (owner, timelock, Mayor, modules). */
export const role = onchainTable(
  "role",
  (t) => ({ contract: t.text().notNull(), role: t.text().notNull(), account: t.hex().notNull(), holder: t.text().notNull(), since: t.bigint().notNull() }),
  (x) => ({ pk: primaryKey({ columns: [x.contract, x.role, x.account] }) }),
);

/** Layer C: every power used outside normal play: role changes, upgrades, pauses, fees, Guard switches, effects. */
export const govEvent = onchainTable("gov_event", (t) => ({
  id: t.text().primaryKey(),
  ts: t.bigint().notNull(),
  contract: t.text().notNull(),
  kind: t.text().notNull(),
  data: t.json().$type<Record<string, string | number | boolean>>().notNull(),
}));

/** The Mayor's content: every quest it created (catalog quests are labelled too) and each day's errand pool. */
export const questDef = onchainTable("quest_def", (t) => ({
  questId: t.integer().primaryKey(),
  kind: t.integer().notNull(),
  author: t.text().notNull(), // mayor | catalog
  contentHash: t.hex().notNull(),
  ts: t.bigint().notNull(),
}));

export const errandPool = onchainTable("errand_pool", (t) => ({
  day: t.integer().primaryKey(),
  questIds: t.json().$type<number[]>().notNull(),
}));

/** Economy per UTC day, for the Mayor's Economy Guard and the web (milli-Marks, wei). */
export const dailyStats = onchainTable("daily_stats", (t) => ({
  day: t.integer().primaryKey(),
  active: t.integer().notNull(),
  marksMinted: t.bigint().notNull(),
  marksBurned: t.bigint().notNull(),
  faucets: t.json().$type<Record<string, string>>().notNull(), // minting contract -> milli-Marks
  sinks: t.json().$type<Record<string, string>>().notNull(), // burning contract (or MarketListing) -> milli-Marks
  trades: t.integer().notNull(),
  volumeWei: t.bigint().notNull(),
  feesWei: t.bigint().notNull(),
}));

export const dailyActive = onchainTable(
  "daily_active",
  (t) => ({ day: t.integer().notNull(), charId: t.integer().notNull() }),
  (x) => ({ pk: primaryKey({ columns: [x.day, x.charId] }) }),
);

export const knownRecipe = onchainTable(
  "known_recipe",
  (t) => ({ charId: t.integer().notNull(), recipeId: t.integer().notNull(), ts: t.bigint().notNull() }),
  (x) => ({ pk: primaryKey({ columns: [x.charId, x.recipeId] }) }),
);

/** The on-chain catalog as the registries emitted it, so items appended later need no indexer redeploy. */
export const item = onchainTable("item", (t) => ({
  id: t.integer().primaryKey(),
  cls: t.integer().notNull(),
  energyMilli: t.bigint().notNull(),
  stack: t.integer().notNull(),
  profession: t.integer().notNull(),
  tradable: t.boolean().notNull(),
  npcBand: t.boolean().notNull(),
  charm: t.integer().notNull(),
}));

export const recipe = onchainTable("recipe", (t) => ({
  id: t.integer().primaryKey(),
  output: t.integer().notNull(),
  outQty: t.integer().notNull(),
  energy: t.integer().notNull(),
  source: t.integer().notNull(),
  scroll: t.integer().notNull(),
}));

export const drop = onchainTable(
  "drop",
  (t) => ({ profession: t.integer().notNull(), item: t.integer().notNull(), ppm: t.integer().notNull() }),
  (x) => ({ pk: primaryKey({ columns: [x.profession, x.item] }) }),
);

/** Notice Board deliveries per UTC day and item: how much of each good the valley's farmhands brought in. */
export const delivery = onchainTable(
  "delivery",
  (t) => ({
    day: t.integer().notNull(),
    item: t.integer().notNull(),
    units: t.bigint().notNull(),
    marks: t.bigint().notNull(), // milli-Marks paid
    orders: t.integer().notNull(),
  }),
  (x) => ({ pk: primaryKey({ columns: [x.day, x.item] }) }),
);

export const poolItem = onchainTable("pool_item", (t) => ({
  item: t.integer().primaryKey(),
  weightBps: t.integer().notNull(),
  minRank: t.integer().notNull(),
}));

/** Everything else a Keeper did, one row per event: meals, discards, rerolls, NPC trades, rolls, claims. */
export const activity = onchainTable("activity", (t) => ({
  id: t.text().primaryKey(),
  ts: t.bigint().notNull(),
  charId: t.integer().notNull(),
  kind: t.text().notNull(),
  data: t.json().$type<Record<string, string | number | boolean>>().notNull(),
}), (t) => ({
  // a farm's own feed and the valley-wide feed both read newest first; without these they scan every row
  byChar: index("activity_by_char").on(t.charId, t.ts),
  byTs: index("activity_by_ts").on(t.ts),
}));
