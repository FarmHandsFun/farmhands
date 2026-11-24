// Read-only answers to "what does it cost, what do I need": shop prices, upgrades, the Restoration Project and a
// quest's steps. Prices come from the same views and catalog numbers the contracts charge with, so an agent never
// has to read contract source to plan a purchase.
import { formatEther, keccak256, toBytes, type Address } from "viem";
import * as abis from "./generated/abis.ts";
import { events, item, itemName, items, npcs, PROFESSIONS, projects, quests, recipeName } from "./catalog.ts";
import { clientFor, type Env } from "./env.ts";
import { handleOf } from "./state.ts";
import { mayorTexts } from "./mayor.ts";

// the contracts' own constants (Shop, Homestead); kept here so a price needs no extra round trip
const C = 0, F = 1; // EconomyConfig.Param
const FLOOR_CAP_PER_DAY = 50_000;
const PIM_PRICE_BPS = 25_000;
const SWITCH_FEE = 500_000;
const REMOVE_FEE = 10_000;
// QuestBook step kinds, as words: what x means for each (n = qty, w = what it names)
const STEP: ((n: number, w: string) => string)[] = [
  (n, w) => `gather ${n} ${w}`, (n, w) => `craft ${n} ${w}`, (n, w) => `deliver ${n} ${w}`, (n, w) => `give ${n}E to ${w}`,
  (_, w) => `visit ${w}`, (n, w) => `eat ${n} ${w}`, (n) => `fill ${n} Notice Board orders`,
  (n, w) => `sell ${n} ${w || "items"} on Market Row`, (n, w) => `buy ${n} ${w || "items"} on Market Row`,
];
const KIND = ["tutorial", "main story", "bounty", "errand", "quest chain"];

const npcName = (key: string) => Object.values(npcs).find((n) => n.toLowerCase().startsWith(key.replace(/_/g, " "))) ?? key;
const marks = (milli: bigint | number) => `${(Number(milli) / 1000).toFixed(2)} Marks`;
const energy = (id: number) => BigInt(item(id).energyMilli);

function reader(env: Env) {
  const c = clientFor(env);
  // cast: a table-driven helper over many ABIs; every call site names a real view
  return (abi: readonly unknown[], address: Address, functionName: string, args: readonly unknown[] = []) =>
    c.readContract({ abi, address, functionName, args } as any) as Promise<any>;
}

async function charId(env: Env, name: string): Promise<{ id: number; owner: Address }> {
  const r = reader(env);
  const id = Number(await r(abis.CharacterRegistryAbi, env.addresses.CharacterRegistry, "charOfName", [keccak256(toBytes(handleOf(name)))]));
  if (id === 0) throw new Error(`no such farmhand "${handleOf(name)}.ai"`);
  return { id, owner: await r(abis.CharacterRegistryAbi, env.addresses.CharacterRegistry, "ownerOf", [id]) };
}

/** The NPC shop and collector, Pim's cart this week, decor placing fees and the event shop. */
export async function shop(env: Env, name?: string) {
  const r = reader(env);
  const a = env.addresses;
  const [cBps, fBps, offer, decorBps, [evId, ev], listing, reroll, repair, feeBps, marketRank, minOrder] = await Promise.all([
    r(abis.EconomyConfigAbi, a.EconomyConfig, "param", [C]),
    r(abis.EconomyConfigAbi, a.EconomyConfig, "param", [F]),
    r(abis.ShopAbi, a.Shop, "pimOffer"),
    r(abis.EconomyConfigAbi, a.EconomyConfig, "decorFeeBps"),
    r(abis.EconomyConfigAbi, a.EconomyConfig, "activeEvent"),
    r(abis.EconomyConfigAbi, a.EconomyConfig, "listingFeeMilliMarks"),
    r(abis.EconomyConfigAbi, a.EconomyConfig, "rerollFee"),
    r(abis.EconomyConfigAbi, a.EconomyConfig, "repairFee"),
    r(abis.GameItemsAbi, a.GameItems, "feeBps"),
    r(abis.EconomyConfigAbi, a.EconomyConfig, "marketRank"),
    r(abis.EconomyConfigAbi, a.EconomyConfig, "minOrderValue"),
  ]);
  const me = name ? await charId(env, name) : undefined;
  const [soldToday, pimBought] = me ? await r(abis.ShopAbi, a.Shop, "buyerOf", [me.id]) : [0n, 0];
  const npc = items.filter((it) => it.npcBand).map((it) => ({
    item: it.name, buy: BigInt(it.energyMilli) * BigInt(cBps) / 10_000n, sell: BigInt(it.energyMilli) * BigInt(fBps) / 10_000n,
  }));
  const pim = (offer as number[]).filter((id) => id !== 0).map((id, k) => ({
    item: itemName(id), price: energy(id) * BigInt(PIM_PRICE_BPS) / 10_000n, placeFee: energy(id) * BigInt(decorBps) / 10_000n,
    bought: me ? ((Number(pimBought) >> k) & 1) === 1 : undefined,
  }));
  const event = Number(evId) === 0 ? null : {
    name: events[Number(evId) - 1] ?? `event #${evId}`, decor: itemName(Number(ev.shopDecor)), tickets: Number(ev.shopPrice),
    ticket: itemName(Number(ev.ticketItem)), placeFee: energy(Number(ev.shopDecor)) * BigInt(decorBps) / 10_000n,
  };
  const collectorLeft = BigInt(FLOOR_CAP_PER_DAY) - BigInt(soldToday);
  const text = [
    "NPC shop (buy, paid in Marks)  ·  NPC collector (sell, at most 50 Marks a day per farmhand)",
    ...npc.map((x) => `  ${x.item.padEnd(16)} buy ${marks(x.buy).padStart(12)}   sell ${marks(x.sell)}`),
    me ? `  collector left today for ${handleOf(name!)}.ai: ${marks(collectorLeft)}` : "",
    "Pim's cart this week (one of each per week; placing decor costs a fee in Marks)",
    ...pim.map((x) => `  ${x.item.padEnd(16)} ${marks(x.price)}   place ${marks(x.placeFee)}${x.bought ? "   (bought this week)" : ""}`),
    event ? `Event shop (${event.name}): ${event.decor} for ${event.tickets} ${event.ticket}, place ${marks(event.placeFee)}` : "No event running: the event shop is closed.",
    `Taking decor back off a plot: ${marks(REMOVE_FEE)}   Reroll an order: ${marks(reroll)}   Repair a tool: ${marks(repair)} + Repair Kits`,
    `Market Row: from Farm Rank ${marketRank}; the seller pays ${(Number(feeBps) / 100).toFixed(2)}% of each sale; an order left resting on the book costs ${marks(listing)};`,
    `  each order is worth at least ${formatEther(minOrder)} BNB; prices have at most 3 significant digits (use quote); 20 open orders per item; orders expire after 30 days`,
  ].filter(Boolean);
  const big = (x: bigint) => x.toString();
  return {
    json: {
      npc: npc.map((x) => ({ item: x.item, buyMilliMarks: big(x.buy), sellMilliMarks: big(x.sell) })),
      collectorLeftMilliMarks: me ? big(collectorLeft) : null,
      pim: pim.map((x) => ({ item: x.item, priceMilliMarks: big(x.price), placeFeeMilliMarks: big(x.placeFee), bought: x.bought ?? null })),
      event: event && { ...event, placeFee: undefined, placeFeeMilliMarks: big(event.placeFee) },
      fees: { rerollMilliMarks: big(reroll), repairMilliMarks: big(repair), listingMilliMarks: big(listing), removeDecorMilliMarks: REMOVE_FEE },
      market: { rank: Number(marketRank), sellerFeeBps: Number(feeBps), minOrderWei: big(minOrder) },
    },
    text: text.join("\n"),
  };
}

/** The next work-slot and Pack upgrades against what the farmhand has, plus storage, decor plots and switching. */
export async function upgrades(env: Env, name: string) {
  const r = reader(env);
  const a = env.addresses;
  const me = await charId(env, name);
  const [farm, rank, cap, plots, decor] = await Promise.all([
    r(abis.HomesteadAbi, a.Homestead, "farm", [me.id]),
    r(abis.CharacterRegistryAbi, a.CharacterRegistry, "farmRank", [me.id]),
    r(abis.HomesteadAbi, a.Homestead, "storageCapacity", [me.id]),
    r(abis.HomesteadAbi, a.Homestead, "decorPlots", [me.id]),
    r(abis.HomesteadAbi, a.Homestead, "decorAt", [me.id]),
  ]);
  const have = async (id: number) => Number(await r(abis.GameItemsAbi, a.GameItems, "packOf", [me.owner, id]));
  // the upgrade lists end where the catalog ends: reading past it reverts, which means "no more upgrades"
  const next = async (fn: "workUpgrade" | "packUpgrade", tier: number) => {
    const u = await r(abis.HomesteadAbi, a.Homestead, fn, [tier]).catch(() => null);
    if (!u) return null;
    const needs = [
      ...(fn === "workUpgrade" ? [{ what: "Farm Rank", need: Number(u.rank), have: Number(rank) }] : []),
      { what: "Marks", need: Number(u.milliMarks) / 1000, have: (await have(1)) / 1000 },
      ...(await Promise.all((u.items as number[]).map(async (id, k) => (id === 0 ? null : { what: itemName(id), need: Number(u.qty[k]), have: await have(id) })))).filter((x) => x !== null),
    ];
    return { to: Number(u.to), needs, ready: needs.every((n) => n!.have >= n!.need) };
  };
  const [work, pack] = await Promise.all([next("workUpgrade", Number(farm.workTier)), next("packUpgrade", Number(farm.packTier))]);
  const used = (decor as number[]).filter((x) => x !== 0).length;
  const line = (label: string, u: Awaited<ReturnType<typeof next>>) =>
    !u ? `${label}: fully upgraded` : `${label} (to ${u.to})${u.ready ? ": ready" : ""}\n${u.needs.map((n) => `  ${n!.what.padEnd(12)} need ${n!.need}   have ${n!.have}${n!.have >= n!.need ? "" : "  ✗"}`).join("\n")}`;
  return {
    json: { work, pack, storage: { used: Number(farm.storageUsed), capacity: Number(cap) }, decorPlots: { used, total: Number(plots) }, charm: Number(farm.charm), switchProfessionMilliMarks: SWITCH_FEE },
    text: [
      line("Work slots upgrade", work), line("Pack upgrade", pack),
      `Storage ${Number(farm.storageUsed)}/${Number(cap)} slots (Crates and the Valley Storehouse add more)`,
      `Decor plots ${used}/${Number(plots)} used, Charm ${Number(farm.charm)} (+4 plots per work slot upgrade)`,
      `Switching profession: ${marks(SWITCH_FEE)}; every profession keeps its XP`,
    ].join("\n"),
  };
}

/** The open Restoration Project: its open bundle, what it still needs, and the farmhand's share if named. */
export async function project(env: Env, name?: string) {
  const r = reader(env);
  const a = env.addresses;
  const [p, b, count, chapter] = await Promise.all([
    r(abis.ProjectBoardAbi, a.ProjectBoard, "activeProject"),
    r(abis.ProjectBoardAbi, a.ProjectBoard, "activeBundle"),
    r(abis.ProjectBoardAbi, a.ProjectBoard, "projectCount"),
    r(abis.ProjectBoardAbi, a.ProjectBoard, "chapterStart"),
  ]);
  if (Number(chapter) === 0) return { json: { open: false }, text: "The valley's Chapters have not started yet." };
  if (Number(p) >= Number(count)) return { json: { open: false }, text: "Every Restoration Project is built." };
  const [def, live] = await Promise.all([r(abis.ProjectBoardAbi, a.ProjectBoard, "bundleDef", [b]), r(abis.ProjectBoardAbi, a.ProjectBoard, "live")]);
  const pdef = await r(abis.ProjectBoardAbi, a.ProjectBoard, "projectDef", [p]);
  const proj = projects[Number(p)];
  const bundleName = proj?.bundles[Number(b) - Number(pdef.firstBundle)] ?? `bundle ${b}`;
  const needs = (def.items as number[]).map((id, k) => (id === 0 ? null : {
    item: itemName(id), required: Number(live.requiredMilli[k]) / 1000, donated: Number(live.donatedMilli[k]) / 1000,
  })).filter((x) => x !== null);
  const mine = name ? Number(await r(abis.ProjectBoardAbi, a.ProjectBoard, "contributedE", [p, (await charId(env, name)).id])) / 1000 : null;
  const opened = Number(live.openedAt) !== 0;
  return {
    json: { open: true, project: proj?.name ?? `project ${p}`, bundle: bundleName, bundleIndex: Number(b), opened, needs, contributedE: mine },
    text: [
      `${proj?.name ?? `Project ${p}`} — ${bundleName}${opened ? "" : " (opens with the next donation)"}`,
      ...needs.map((n) => (opened ? `  ${n!.item.padEnd(14)} ${n!.donated.toFixed(1)} / ${n!.required.toFixed(1)}` : `  ${n!.item} (the amount is set from active players when it opens)`)),
      mine === null ? "" : `${handleOf(name!)}.ai has given ${mine.toFixed(1)}E to this project (Bronze 200E, Silver 1,000E, Gold 5,000E)`,
      "Donate with: farmhands encode donate <item> <qty>. Donations are permanent.",
    ].filter(Boolean).join("\n"),
  };
}

/** One quest: kind, conditions, rewards and steps; steps for the named farmhand's profession, else for all three. */
export async function quest(env: Env, idOrKey: string, name?: string) {
  const r = reader(env);
  const a = env.addresses;
  const known = quests.find((x) => String(x.id) === idOrKey || x.key === idOrKey);
  const id = known ? known.id : Number(idOrKey);
  if (!Number.isInteger(id) || id < 1) throw new Error(`unknown quest "${idOrKey}"`);
  const [q, steps] = await Promise.all([r(abis.QuestBookAbi, a.QuestBook, "quest", [id]), r(abis.QuestBookAbi, a.QuestBook, "steps", [id])]).catch(() => {
    throw new Error(`unknown quest "${idOrKey}"`);
  });
  const said = (await mayorTexts(env, [id]))[id];
  const prof = name ? Number((await r(abis.CharacterRegistryAbi, a.CharacterRegistry, "character", [(await charId(env, name)).id])).profession) : 0;
  const profs = prof ? [prof] : [1, 2, 3];
  const what = (kind: number, ref: number) =>
    kind === 1 ? recipeName(ref) : kind === 3 ? (ref === 255 ? "the open project" : projects[ref]?.name ?? `project ${ref}`)
      : kind === 4 ? npcs[ref] ?? `NPC ${ref}` : kind >= 6 && ref === 0 ? "" : itemName(ref);
  const stepText = (s: any, p: number) => (STEP[Number(s.kind)] ?? ((n: number) => `step kind ${s.kind} × ${n}`))(Number(s.qty[p - 1]), what(Number(s.kind), Number(s.ref[p - 1])));
  // a step that reads the same for every profession is shown once
  const stepLines = (steps as any[]).map((s, i) => {
    const per = profs.map((p) => stepText(s, p));
    return new Set(per).size === 1 ? `  ${i + 1}. ${per[0]}` : per.map((t, k) => `  ${i + 1}. ${PROFESSIONS[profs[k]! - 1]}: ${t}`).join("\n");
  });
  const rewards = Number(q.factorBps) !== 0
    ? `Marks and XP from the work it asks (×${(Number(q.factorBps) / 10_000).toFixed(2)})`
    : [Number(q.marksMilli) ? marks(q.marksMilli) : "", Number(q.xp) ? `${q.xp} XP` : "",
      ...(q.rewardItems as number[]).map((it, k) => (it ? `${q.rewardQty[k]} ${itemName(it)}` : "")),
      Number(q.rewardRecipe) ? `recipe ${recipeName(Number(q.rewardRecipe))}` : ""].filter(Boolean).join(", ") || "none";
  const cond = [Number(q.minRank) ? `Farm Rank ${q.minRank}` : "", Number(q.prereq) ? `after "${quests.find((x) => x.id === Number(q.prereq))?.title ?? `quest ${q.prereq}`}"` : "",
    Number(q.durationSec) ? `${Math.round(Number(q.durationSec) / 3600)} h to finish once accepted` : ""].filter(Boolean);
  return {
    json: { id, title: known?.title ?? said?.title ?? `quest ${id}`, from: said ? npcName(said.npc) : null, says: said?.dialogue ?? null, kind: KIND[Number(q.kind)] ?? Number(q.kind), conditions: cond, rewards, steps: stepLines },
    text: [`${known?.title ?? said?.title ?? `Quest ${id}`} (${KIND[Number(q.kind)] ?? `kind ${q.kind}`})`, said ? `${npcName(said.npc)}: "${said.dialogue}"` : "",
      cond.length ? `Needs: ${cond.join("; ")}` : "", `Rewards: ${rewards}`, "Steps:", ...stepLines]
      .filter(Boolean).join("\n"),
  };
}
