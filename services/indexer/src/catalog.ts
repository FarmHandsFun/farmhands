import { readFileSync } from "node:fs";

// The same catalog the contracts were deployed from (packages/catalog), for names, classes, charm and recipes.
const dir = process.env.CATALOG_DIR ?? "../../packages/catalog";
const deploy = JSON.parse(readFileSync(`${dir}/out/deploy-catalog.json`, "utf8"));
const items: { id: number; key: string; name: string; class: string }[] = JSON.parse(readFileSync(`${dir}/items.json`, "utf8"));

export const CLASS_COMPONENT = 4;
export const CLASS_T3 = 8;

export type ItemInfo = { key: string; name: string; cls: number; energyMilli: bigint; charm: number };
export const itemInfo = new Map<number, ItemInfo>(
  items.map((it, i) => [
    it.id,
    {
      key: it.key,
      name: it.name,
      cls: deploy.items[i].item.class,
      energyMilli: BigInt(deploy.items[i].item.energyMilli),
      charm: deploy.items[i].details.charm,
    },
  ]),
);

export const recipeOutput = new Map<number, { output: number; outQty: number }>(
  deploy.recipes.map((r: { output: number; outQty: number }, i: number) => [i + 1, { output: r.output, outQty: r.outQty }]),
);
