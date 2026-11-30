// Names, art paths and formats shared by every page. The catalog is the same one the contracts and the CLI use.
import { badges, events, item, itemName, items, npcs, PROFESSIONS, projectDetails, projects, quests, recipes } from "@farmhands/cli/catalog";
import { formatEther } from "viem";

export { badges, events, item, itemName, items, npcs, projectDetails, projects, quests, recipes };
/** An event by its on-chain id (1-based). */
export const eventName = (id: number) => events[id - 1] ?? "a festival";

export const PROFESSION = ["", "Farmer", "Miner", "Woodcutter"] as const;
export const professionKey = (p: number) => PROFESSIONS[p - 1] ?? "farmer";

const byId = new Map(items.map((i) => [i.id as number, i]));
export const itemKey = (id: number) => (byId.get(id)?.key as string | undefined) ?? `item_${id}`;
// tickets and recipe scrolls share one icon per class (the art pipeline draws the class, not every event's copy)
export const icon = (id: number) => {
  const k = itemKey(id);
  return `/game/icons/${k.startsWith("ticket_") ? "festival_ticket" : k.startsWith("scroll_") ? "recipe_scroll" : k}.png`;
};

// work slot art: crops grow through 4 stages, ores show full or worked, woodcutter stands grow then are cut
const ORE: Record<string, string> = { stone: "stone", coal: "coal", copper_ore: "copper", iron_ore: "iron", silver_ore: "silver", clay: "clay" };
const STAND: Record<string, [string, string]> = {
  wood: ["wood_sapling", "wood_grown"], resin: ["resin_sapling", "resin_grown"], hardwood: ["hardwood_sapling", "hardwood_grown"],
  herb: ["herb_sprout", "herb_grown"], mushroom: ["mushroom_empty", "mushroom_grown"], honeycomb: ["honeycomb_empty", "honeycomb_grown"],
};
/** The slot sprite for a crop/ore/stand `progress` (0-1) of the way to ready. */
export function slotArt(id: number, progress: number): string {
  const key = itemKey(id);
  if (ORE[key]) return `/game/slots/farmer_miner/${ORE[key]}_${progress >= 1 ? "full" : "depleted"}.png`;
  if (STAND[key]) return `/game/slots/woodcutter/${STAND[key]![progress >= 1 ? 1 : 0]}.png`;
  if (progress <= 0.05) return "/game/slots/farmer_miner/seed_mound.png";
  const stage = progress >= 1 ? 4 : Math.min(3, 1 + Math.floor(progress * 3));
  return `/game/slots/farmer_miner/${key}_${stage}.png`;
}

export const marks = (milli: number | string | bigint) => `${(Number(milli) / 1000).toLocaleString("en", { maximumFractionDigits: 2 })} Marks`;
export const bnb = (wei: string | bigint, digits = 6) => {
  const v = Number(formatEther(BigInt(wei)));
  return `${v.toLocaleString("en", { maximumSignificantDigits: digits })} BNB`;
};

/** "in 3h 20m" / "ready" / "2m ago": a time relative to `now` (both Unix seconds, chain time). */
export function until(at: number, now: number): string {
  const d = at - now;
  if (d <= 0) return "ready";
  const mins = Math.ceil(d / 60); // round up once, so 4h 59m 30s reads "in 5h 0m", never "in 4h 60m"
  const h = Math.floor(mins / 60), m = mins % 60;
  return h ? `in ${h}h ${m}m` : `in ${m}m`;
}
export function ago(ts: number | string, now = Date.now() / 1000): string {
  const d = Math.max(0, now - Number(ts));
  if (d < 60) return "just now";
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  if (d < 86_400) return `${Math.floor(d / 3600)}h ago`;
  return `${Math.floor(d / 86_400)}d ago`;
}

export const npcPortrait = (key: string) => `/game/portraits/${key}.png`;
export const npcName = (key: string) => Object.values(npcs).find((n) => n.toLowerCase().startsWith(key.replace(/_/g, " "))) ?? key;

/** One Chronicle entry as a sentence, the way the valley's paper would print it. */
export function chronicleLine(e: { kind: string; name: string | null; [k: string]: unknown }): string {
  const who = e.name ?? "Someone";
  const project = projects[Number(e.project)]?.name ?? "the Restoration";
  switch (e.kind) {
    case "claimed": return `${who} woke up as a ${PROFESSION[Number(e.profession)] ?? "farmhand"}`;
    case "rank": return `${who}'s farm reached Rank ${e.rank}`;
    case "badge": return `${who} earned the ${badges.find((b) => b.id === Number(e.badge))?.name ?? "new"} badge`;
    case "bundle": return `The ${projects[Number(e.project)]?.bundles[Number(e.bundle)] ?? "next"} bundle of ${project} is complete`;
    case "project": return `${project} is restored`;
    case "rare_find": return `${who} found a ${itemName(Number(e.item))}`;
    case "gold_contributor": return `${who} became a Gold contributor to ${project}`;
    default: return `${who}: ${e.kind.replace(/_/g, " ")}`;
  }
}

const TIER = ["", "Bronze", "Silver", "Gold"];

/** What one activity row says a farmhand did, after its name. Covers every kind the indexer writes. */
export function activityLine(kind: string, d: Record<string, string | number | boolean>): string {
  const thing = d.item !== undefined ? itemName(Number(d.item)) : "something";
  const qty = Number(d.qty ?? 1);
  const n = qty > 1 ? `${qty} ` : "";
  switch (kind) {
    case "roll_queued": return "brought in a harvest";
    case "roll_skipped": return "brought in a harvest, no rare-find roll this time";
    case "ate": return `ate ${n}${thing}`;
    case "discarded": return `set aside ${n}${thing}`;
    case "rerolled": return "asked for a fresh Notice Board order";
    case "npc_buy": return `bought ${n}${thing} at the town shop`;
    case "npc_sell": return `sold ${n}${thing} to the town shop for ${marks(d.marks as string)}`;
    case "pim_buy": return `bought a ${thing} from Pim's cart`;
    case "event_shop": return `traded festival tickets for a ${thing}`;
    case "bundle_reward": return "collected a Restoration bundle reward";
    case "tier": return `reached ${TIER[Number(d.tier)] ?? "a new"} tier on ${projects[Number(d.project)]?.name ?? "the Restoration"}`;
    case "gold_reward": return "received the Gold contributor's reward";
    case "work_slots_upgraded": return "added work slots to the farm";
    case "pack_upgraded": return "made room in the Pack";
    default: return kind.replace(/_/g, " ");
  }
}

/** An event id (1-based, as the chain stores it) as its catalog key, e.g. 8 -> "frost_snap". */
export const eventKey = (id: number | null | undefined) =>
  id ? (events[id - 1] as string | undefined)?.toLowerCase().replace(/ /g, "_") ?? null : null;
