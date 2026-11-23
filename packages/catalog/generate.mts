// Builds out/deploy-catalog.json: items, recipes and drop tables in the exact on-chain encoding.
// E is computed with the same integer rule RecipeBook checks: E_out = floor((Σ E_in × qty + energy × 1000) / outQty).
// Run: node packages/catalog/generate.mts
// The *Abi fields are abi.encode() blobs that DeployCatalog and the Foundry catalog test decode directly.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const dir = import.meta.dirname;
const read = (f: string) => JSON.parse(readFileSync(join(dir, f), "utf8"));

const CLASSES = ["NONE", "MARKS", "T0", "T1", "COMPONENT", "TOOL", "FOOD", "DECOR", "T3", "SCROLL", "TICKET", "KIT"];
const PROFESSIONS: Record<string, number> = { farmer: 1, miner: 2, woodcutter: 3 };
const SOURCES = ["start", "rank", "profLevel", "quest", "project", "event", "scroll"];
const RARE_ACTION_MILLI_E = 5_000n; // ItemRegistry.RARE_ACTION_MILLI_E

const items: any[] = read("items.json");
const recipes: any[] = read("recipes.json");
const drops = read("drops.json");
const byKey = new Map(items.map((it) => [it.key, it]));
const recipeFor = new Map(recipes.map((r) => [r.output[0], r]));
const id = (key: string) => {
  const it = byKey.get(key);
  if (!it) throw new Error(`unknown item ${key}`);
  return it.id;
};

// ---- energy (milli-E, bigint so rounding matches Solidity exactly)
const ppmOf = (chance: number) => Math.round(chance * 1e6);
const rareMilli = (chance: number) => (RARE_ACTION_MILLI_E * 1_000_000n) / BigInt(ppmOf(chance));
const fixed = new Map<string, bigint>();
for (const it of items) if (it.E) fixed.set(it.key, BigInt(Math.round(it.E * 1000)));
for (const table of Object.values(drops.perCollect) as [string, number][][])
  for (const [key, chance] of table) fixed.set(key, rareMilli(chance));
const scrollMilli = rareMilli(drops.recipeScrollPerCollect);
for (const it of items) if (it.class === "SCROLL") fixed.set(it.key, scrollMilli);

const energy = new Map<string, bigint>();
const visiting = new Set<string>();
function E(key: string): bigint {
  const known = energy.get(key);
  if (known !== undefined) return known;
  const r = recipeFor.get(key);
  let e: bigint;
  if (r) {
    if (fixed.has(key)) throw new Error(`${key}: has a recipe and a fixed E`);
    if (visiting.has(key)) throw new Error(`recipe cycle through ${key}`);
    visiting.add(key);
    const sum = r.inputs.reduce((s: bigint, [k, q]: [string, number]) => s + E(k) * BigInt(q), BigInt(r.energy) * 1000n);
    e = sum / BigInt(r.output[1]);
    visiting.delete(key);
  } else if (key === "golden_pumpkin") {
    e = E("golden_seed") + 2n * RARE_ACTION_MILLI_E; // grown from a Golden Seed over 24h, not crafted
  } else {
    e = fixed.get(key) ?? 0n;
  }
  energy.set(key, e);
  return e;
}

// ---- items
const outItems = items.map((it, i) => {
  if (it.id !== i + 1) throw new Error(`items.json ids must be 1..n in order (${it.key})`);
  const g = it.gather;
  const unlock = g ? Object.entries(g.unlock)[0] : undefined;
  return {
    item: {
      energyMilli: it.class === "MARKS" ? "0" : E(it.key).toString(),
      stack: it.stack,
      class: CLASSES.indexOf(it.class),
      profession: PROFESSIONS[it.profession ?? it.tool?.profession] ?? 0,
      tradable: it.tradable,
      npcBand: it.npcBand ?? false,
    },
    details: {
      cycleSec: g?.cycleSec ?? 0,
      seedMilliMarks: (g?.seedMarks ?? 0) * 1000,
      unlockKind: unlock ? { profLevel: 1, rank: 2 }[unlock[0]] : 0,
      unlockValue: unlock ? unlock[1] : 0,
      region: g?.region === "silverfell" ? 1 : 0,
      yieldBps: it.tool?.yieldBps ?? 0,
      durability: it.tool?.durability ?? it.kit?.durability ?? 0,
      repairKits: it.tool?.repairKits ?? 0,
      restoreBps: it.food?.restoreBps ?? 0,
      charm: it.decor?.charm ?? 0,
      storageSlots: it.decor?.storageSlots ?? 0,
      maxPlaced: it.decor?.maxPlaced ?? 0,
    },
  };
});
for (const o of outItems) if (o.item.class !== 1 && o.item.energyMilli === "0") throw new Error("item without E");

// ---- recipes (a project's everyone-recipes carry project index + 1)
const projectsJson = read("projects.json");
const everyoneRecipe = new Map<string, number>();
projectsJson.projects.forEach((p: any, i: number) => (p.recipes ?? []).forEach((r: string) => everyoneRecipe.set(r, i + 1)));
const scrollFor = new Map(items.filter((it) => it.teaches).map((it) => [it.teaches, it.id]));
const outRecipes = recipes.map((r, i) => {
  if (r.id !== i + 1) throw new Error(`recipes.json ids must be 1..n in order (${r.key})`);
  if (r.inputs.length > 4) throw new Error(`${r.key}: more than 4 inputs`);
  const pad = <T>(xs: T[], z: T) => [...xs, ...Array(4 - xs.length).fill(z)];
  const level = r.source.type === "rank" || r.source.type === "profLevel";
  return {
    output: id(r.output[0]),
    outQty: r.output[1],
    energy: r.energy,
    station: r.station === "processing" ? 0 : 1,
    profession: PROFESSIONS[r.profession] ?? 0,
    source: SOURCES.indexOf(r.source.type),
    sourceValue: level ? r.source.value : r.source.type === "project" ? (everyoneRecipe.get(r.key) ?? 0) : 0,
    scroll: r.scroll ? scrollFor.get(r.key) : 0,
    inItems: pad(r.inputs.map(([k]: [string]) => id(k)), 0),
    inQty: pad(r.inputs.map(([, q]: [string, number]) => q), 0),
  };
});

// ---- drop tables: rare finds per profession, plus "any Recipe Scroll" (recipe_scroll) for everyone
const outDrops: { profession: number; item: number; ppm: number }[] = [];
for (const [prof, table] of Object.entries(drops.perCollect) as [string, [string, number][]][]) {
  for (const [key, chance] of table) outDrops.push({ profession: PROFESSIONS[prof], item: id(key), ppm: ppmOf(chance) });
  outDrops.push({ profession: PROFESSIONS[prof], item: id("recipe_scroll"), ppm: ppmOf(drops.recipeScrollPerCollect) });
}

// ---- Notice Board pool (same rule as sim/farmsim/game.py _order_items) with the Farm Rank needed to make each item
const unlocks = read("unlocks.json");
const nb = unlocks.noticeBoard;
function minRank(key: string): number {
  const it = byKey.get(key);
  if (it.class === "T0") return it.gather.unlock.rank ?? 0;
  const r = recipeFor.get(key);
  const own = r.source.type === "rank" ? r.source.value : 0;
  return Math.max(own, ...r.inputs.map(([k]: [string]) => minRank(k)));
}
const pool = items
  .map((it) => {
    const r = recipeFor.get(it.key);
    const w =
      it.class === "T0" || (it.class === "T1" && ["start", "profLevel"].includes(r?.source.type)) ? 1 : nb.extras[it.key];
    return w ? { item: it.id, weightBps: Math.round(w * 10_000), minRank: minRank(it.key) } : null;
  })
  .filter((x) => x !== null);

// ---- per-profession starter resource (Tock's first order) and Homestead upgrade tables
const quests = read("quests.json");
const firstOrder = quests.quests.find((q: any) => q.key === "tut_notice_board").firstOrder;
const firstOrderItems = ["farmer", "miner", "woodcutter"].map((p) => id(firstOrder[p][0]));
const pim = read("npcs.json").find((n: any) => n.key === "pim").cart;
const pimStock = pim.stock.map(id);
const scrollItems = items.filter((it) => it.teaches).map((it) => it.id); // what an "any Recipe Scroll" drop can be
const upgradeRows = (rows: any[], withRank: boolean) =>
  rows.map((u) => {
    if (u.items.length > 2) throw new Error("upgrade with more than 2 item kinds");
    const ids = [...u.items.map(([k]: [string]) => id(k)), 0, 0].slice(0, 2);
    const qty = [...u.items.map(([, q]: [string, number]) => q), 0, 0].slice(0, 2);
    return [u.to, withRank ? u.rank : 0, BigInt(u.marks) * 1000n, ...ids, ...qty];
  });

// ---- weekly event catalog in EconomyConfig.EventDef order (per profession: farmer, miner, woodcutter, then 3
// slots for professions not released yet, at 10,000 = no effect)
const events = read("events.json").map((e: any) => {
  const fx = e.effects ?? {};
  const perProf = (k: string) => ["farmer", "miner", "woodcutter", "", "", ""].map((p) => fx[k]?.[p] ?? 10_000);
  const boosts = Object.entries(fx.itemYieldBps ?? {}) as [string, number][];
  if (boosts.length > 2 || (e.eventOrders ?? []).length > 3) throw new Error(`${e.key}: too many boosts or order items`);
  const pad = (xs: number[], n: number) => [...xs, ...Array(n - xs.length).fill(0)];
  return [
    ...perProf("growthTimeBps"), ...perProf("yieldBps"), ...perProf("dropBps"), fx.foodBps ?? 10_000,
    ...pad(boosts.map(([k]) => id(k)), 2), ...pad(boosts.map(([, v]) => v), 2),
    ...pad((e.eventOrders ?? []).map(id), 3), id(e.ticketItem), id(e.shop.decor), e.shop.tickets,
  ];
});

// ---- Restoration Projects in ProjectBoard encoding. Numeric unlocks become GameActions gather bonuses
// (kind 0 profession cycle, 1 region cycle, 2 profession yield); the rest are GameActions.unlockEffect bits.
const FEATURE: Record<string, number> = { WATER_POWER: 1 << 1, VALLEY_STOREHOUSE: 1 << 3, QUARTERMASTER: 1 << 4 };
const BONUS: Record<string, number[]> = { GROWTH_5: [0, 1, 500], HIGHLAND_ROAD: [1, 1, 1500] };
const OFFCHAIN = new Set(["HOLLIS"]); // NPC Director weights, handled by the Mayor
const badgeId = new Map((read("badges.json") as any[]).map((b) => [b.key, b.id]));
const outBundles: any[][] = [];
const outProjects = projectsJson.projects.map((p: any) => {
  const first = outBundles.length;
  for (const b of p.bundles) {
    if (b.items.length > 3) throw new Error(`${p.key}/${b.key}: more than 3 items`);
    const rw = b.reward ?? {};
    const pad = (xs: number[], n: number) => [...xs, ...Array(n - xs.length).fill(0)];
    outBundles.push([
      ...pad(b.items.map(id), 3),
      ...pad(b.items.map((k: string) => Math.round(b.kappa[k] * 1000)), 3),
      ...pad((rw.items ?? []).map(([k]: [string]) => id(k)), 2),
      ...pad((rw.items ?? []).map(([, q]: [string, number]) => q), 2),
      rw.recipe ? recipes.find((r) => r.key === rw.recipe).id : 0,
    ]);
  }
  let features = 0;
  const bonuses: number[][] = [];
  for (const u of p.unlocks) {
    if (FEATURE[u]) features |= FEATURE[u];
    else if (BONUS[u]) bonuses.push(BONUS[u]);
    else if (!OFFCHAIN.has(u)) throw new Error(`${p.key}: unknown unlock ${u}`);
  }
  if (bonuses.length > 2) throw new Error(`${p.key}: more than 2 gather bonuses`);
  while (bonuses.length < 2) bonuses.push([0, 0, 0]);
  const tiers = ["bronze", "silver", "gold"].map((t) => badgeId.get(`${p.key}_${t}`) ?? 0);
  if (tiers.includes(0)) throw new Error(`${p.key}: missing tier badge`);
  return [
    first, p.bundles.length, features,
    ...bonuses.map((b) => b[0]), ...bonuses.map((b) => b[1]), ...bonuses.map((b) => b[2]),
    p.goldDecor ? id(p.goldDecor) : 0, ...tiers,
  ];
});

// ---- quests in QuestBook encoding: catalog quests first, then fallback content; ids are 1-based in that order
const questsJson = read("quests.json");
const allQuests = [...questsJson.quests, ...questsJson.fallback];
const questId = new Map(allQuests.map((q: any, i: number) => [q.key, i + 1]));
const QKIND: Record<string, number> = { TUTORIAL: 0, MAIN: 1, BOUNTY: 2, ERRAND: 3, CHAIN: 4 };
const SKIND: Record<string, number> = {
  GATHER: 0, CRAFT: 1, DELIVER: 2, CONTRIBUTE: 3, VISIT: 4, EAT: 5, ORDER_DELIVER: 6, MARKET_SELL: 7, MARKET_BUY: 8,
};
const npcId = new Map((read("npcs.json") as any[]).map((n) => [n.key, n.id]));
const projectIndex = new Map(projectsJson.projects.map((p: any, i: number) => [p.key, i]));
const recipeId = (k: string) => recipes.find((r) => r.key === k)?.id ?? (() => { throw new Error(`unknown recipe ${k}`); })();
const stepRef = (kind: string, v: any): [number, number] => {
  switch (kind) {
    case "GATHER": case "DELIVER": case "EAT": return [id(v.item), v.qty];
    case "CRAFT": return [recipeId(v.recipe), v.qty];
    case "CONTRIBUTE": return [v.project === "current" ? 255 : projectIndex.get(v.project), v.e];
    case "VISIT": return [npcId.get(v.npc) ?? (() => { throw new Error(`unknown npc ${v.npc}`); })(), 1];
    default: return [0, v.qty]; // ORDER_DELIVER, MARKET_SELL, MARKET_BUY: counters only
  }
};
const outSteps: any[][] = [];
const stepCounts: number[] = [];
const outQuests = allQuests.map((q: any) => {
  if (q.steps.length > 5) throw new Error(`${q.key}: more than 5 steps`);
  for (const st of q.steps) {
    const vs = ["farmer", "miner", "woodcutter"].map((p) => stepRef(st.kind, st.variants ? st.variants[p] : st));
    outSteps.push([SKIND[st.kind], ...vs.map((v) => v[0]), ...vs.map((v) => v[1])]);
  }
  stepCounts.push(q.steps.length);
  const rw = q.reward ?? {};
  const pad = (xs: number[], n: number) => [...xs, ...Array(n - xs.length).fill(0)];
  return [
    QKIND[q.kind], q.minRank ?? 0, q.week ?? 0, q.after ? questId.get(q.after) : 0, rw.factorBps ?? 0,
    rw.xp ?? 0, BigInt(rw.marks ?? 0) * 1000n,
    ...pad((rw.items ?? []).map(([k]: [string]) => id(k)), 2), ...pad((rw.items ?? []).map(([, n]: [string, number]) => n), 2),
    rw.recipe ? recipeId(rw.recipe) : 0, rw.badge ? badgeId.get(rw.badge) : 0,
    q.kind === "ERRAND" ? 48 * 3600 : 0, 0, 0n,
  ];
});
const fallbackErrands = questsJson.fallback.filter((q: any) => q.kind === "ERRAND").map((q: any) => questId.get(q.key));

// ---- ABI encoding (every field is static, so an array is: offset, length, then one word per field)
const word = (v: bigint | number | boolean) => BigInt(v as any).toString(16).padStart(64, "0");
const staticArray = (rows: (bigint | number | boolean)[][]) => word(rows.length) + rows.map((r) => r.map(word).join("")).join("");
const encode = (...arrays: (bigint | number | boolean)[][][]) => {
  const bodies = arrays.map(staticArray);
  let offset = 32 * arrays.length;
  const heads = bodies.map((b) => {
    const h = word(offset);
    offset += b.length / 2;
    return h;
  });
  return "0x" + heads.join("") + bodies.join("");
};
const itemsAbi = encode(
  outItems.map(({ item: i }) => [BigInt(i.energyMilli), i.stack, i.class, i.profession, i.tradable, i.npcBand]),
  outItems.map(({ details: d }) => Object.values(d)),
);
const recipesAbi = encode(
  outRecipes.map((r) => [r.output, r.outQty, r.energy, r.station, r.profession, r.source, r.sourceValue, r.scroll, ...r.inItems, ...r.inQty]),
);
const poolAbi = encode(pool.map((p: any) => [p.item]), pool.map((p: any) => [p.weightBps]), pool.map((p: any) => [p.minRank]));
const eventsAbi = encode(events);
const projectsAbi = encode(outProjects, outBundles);
const questsAbi = encode(outQuests, outSteps, stepCounts.map((n) => [n]));
const upgradesAbi = encode(upgradeRows(unlocks.workSlots, true), upgradeRows(unlocks.pack, false));
const dropsAbi = encode(outDrops.map((d) => [d.profession]), outDrops.map((d) => [d.item]), outDrops.map((d) => [d.ppm]));

mkdirSync(join(dir, "out"), { recursive: true });
writeFileSync(
  join(dir, "out", "deploy-catalog.json"),
  JSON.stringify(
    {
      itemsAbi, recipesAbi, dropsAbi, poolAbi, upgradesAbi, eventsAbi, projectsAbi, questsAbi, fallbackErrands,
      firstOrderItems, pimStock, pimPriceBps: pim.priceBps, scrollItems,
      items: outItems, recipes: outRecipes, drops: outDrops, pool,
    },
    null,
    1,
  ) + "\n",
);
console.log(`deploy-catalog.json: ${outItems.length} items, ${outRecipes.length} recipes, ${outDrops.length} drops, ${pool.length} board items`);
