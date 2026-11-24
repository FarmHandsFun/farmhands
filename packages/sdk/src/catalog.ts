import { items, quests, recipes } from "./generated/catalog.ts";

export { items, quests, recipes };

const itemByKey = new Map<string, (typeof items)[number]>(items.map((i) => [i.key, i]));
const itemById = new Map<number, (typeof items)[number]>(items.map((i) => [i.id, i]));
const recipeByKey = new Map<string, (typeof recipes)[number]>(recipes.map((r) => [r.key, r]));
const recipeById = new Map<number, (typeof recipes)[number]>(recipes.map((r) => [r.id, r]));
const questByKey = new Map<string, (typeof quests)[number]>(quests.map((q) => [q.key, q]));
const questById = new Map<number, (typeof quests)[number]>(quests.map((q) => [q.id, q]));

const lookup = <T extends { id: number }>(what: string, byKey: Map<string, T>, byId: Map<number, T>, v: string | number): T => {
  const hit = /^\d+$/.test(String(v)) ? byId.get(Number(v)) : byKey.get(String(v).toLowerCase().replace(/[\s-]+/g, "_"));
  if (!hit) throw new Error(`unknown ${what} "${v}"`);
  return hit;
};

/** Item by key ("wheat", "cut stone") or id. */
export const item = (v: string | number) => lookup("item", itemByKey, itemById, v);
export const recipe = (v: string | number) => lookup("recipe", recipeByKey, recipeById, v);
export const quest = (v: string | number) => lookup("quest", questByKey, questById, v);

export const itemName = (id: number) => itemById.get(id)?.name ?? `item #${id}`;
export const recipeName = (id: number) => {
  const r = recipeById.get(id);
  return r ? `${itemName(item(r.output).id)} (recipe ${id})` : `recipe #${id}`;
};
export const questTitle = (id: number) => questById.get(id)?.title ?? `quest #${id}`;

export const PROFESSIONS = ["farmer", "miner", "woodcutter"] as const;
export function profession(v: string): number {
  const n = /^\d+$/.test(v) ? Number(v) : PROFESSIONS.indexOf(v.toLowerCase() as (typeof PROFESSIONS)[number]) + 1;
  if (n < 1 || n > PROFESSIONS.length) throw new Error(`unknown profession "${v}" (farmer, miner, woodcutter)`);
  return n;
}
