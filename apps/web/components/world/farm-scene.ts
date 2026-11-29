// A farmhand's homestead, drawn from the chain: the cottage at the top of its plot, a path from the door, the
// work bed on the left with every slot at its real growth stage, the Keeper's decor in a garden on the right, the
// farmhand working (or resting when nothing grows), all closed in by a grove. The ground under the bed follows the
// profession: tilled soil, a quarry floor or a forest floor.
import type { Ready } from "../../lib/api";
import { icon, item, itemKey, professionKey, slotArt } from "../../lib/game";
import { cornersOrganic, cornersWith, frames, type SceneSpec, type SpriteSpec, TILE } from "./scene";
import { decals, fabricOf, jitter } from "./valley-scene";

export const FARM = { cols: 30, rows: 18 };
const FIRST_CYCLE = 120; // GameActions.FIRST_CYCLE: a slot's first crop grows in 2 minutes
const PER_ROW = 6;
const BED = { x: 8, y: 9 }; // the bed's top-left tile, clear of the status plate on the left
const foot = (x: number, y: number) => ({ x: x * TILE, y: y * TILE });

// where the Keeper's decor stands in the garden, in the order it was placed: loose, never a grid
const GARDEN: [number, number][] = [[21.2, 10.4], [24.6, 10], [22.8, 12.6], [26.4, 12.2], [20.6, 14.2], [24.2, 14.6], [27, 15], [22, 16.2]];

/** The camera opens on the bed and the cottage. */
export const farmFocus = (ready: Ready): [number, number] => [13.5, BED.y + Math.ceil(Math.max(ready.slots.length, 1) / PER_ROW) / 2];

export function farmScene(ready: Ready, profession: number, name = ""): SceneSpec {
  const { cols, rows } = FARM;
  const bedRows = Math.max(1, Math.ceil(ready.slots.length / PER_ROW));
  const sprites: SpriteSpec[] = [];

  // the work bed: one slot per tile, at its real stage
  for (const s of ready.slots) {
    if (s.item === 0) continue;
    let cycle = FIRST_CYCLE;
    try { cycle = Math.max(FIRST_CYCLE, item(s.item).cycleSec as number); } catch { /* unknown item: first-cycle guess */ }
    const progress = s.ready ? 1 : 1 - Math.min(1, (s.readyAt - ready.now) / cycle);
    sprites.push({
      src: slotArt(s.item, progress),
      ...foot(BED.x + (s.slot % PER_ROW) + 0.5, BED.y + Math.floor(s.slot / PER_ROW) + 1 - 0.06),
      label: `${itemKey(s.item)} ${s.ready ? "ready" : "growing"}`,
    });
  }
  // the bed's sign says how much is ready, so the crops themselves carry no labels
  const growing = ready.slots.filter((s) => s.item !== 0).length;
  sprites.push({
    // planted on the grass in front of the bed, clear of the path and the cottage's planters
    src: "/game/props/town/signboard.png", ...foot(BED.x + PER_ROW / 2, BED.y + bedRows + 3.4),
    label: `${ready.readySlots} of ${growing} slots ready`, tag: growing ? `${ready.readySlots} of ${growing} ready` : "Nothing planted", tagOn: true,
  });
  sprites.push(...[0, 2, 4].map((dx) => ({ src: "/game/props/town/rail_fence.png", ...foot(BED.x + 1 + dx, BED.y - 0.1) })));

  // the farmhand, at the bed's left end, working what grows (or resting when nothing does)
  const working = growing > 0;
  sprites.push({
    src: frames(`farmhand_${professionKey(profession)}`, working ? "work" : "idle", "east", working ? 9 : 5), fps: working ? 10 : 6,
    ...foot(BED.x - 0.6, BED.y + Math.ceil(bedRows / 2) + 0.4), fabric: fabricOf(name), tag: name || undefined,
  });

  // the homestead: the cottage at the head of the path, the tool shed beside it
  sprites.push({ src: "/game/buildings/farm_cottage.png", ...foot(16.5, 7.2), label: `${name || "The farmhand"}'s cottage` });
  sprites.push({ src: "/game/props/town/tool_shed.png", ...foot(21.6, 7.4), label: "Tool shed" });
  sprites.push(...jitter("/game/props/town/planter.png", [[14.4, 7.6], [18.6, 7.6]], 21, 0.05));
  sprites.push({ src: "/game/props/lamp_post.png", ...foot(18, 10.4) });

  // the Keeper's decor, in the garden
  ready.decor?.forEach((d, i) => {
    const [x, y] = GARDEN[i % GARDEN.length]!;
    sprites.push({ src: d.key ? `/game/decor/${d.key}.png` : icon(d.item), ...foot(x, y) });
  });

  // trees inside the grove so the plot sits in a clearing
  sprites.push(...jitter("/game/props/town/tree_oak.png", [[3.6, 4.8], [9.2, 3.8], [25.4, 4.4], [27.2, 7.8], [3.2, 15.6], [4.4, 12.2]], 31));
  sprites.push(...jitter("/game/props/town/tree_young.png", [[7.2, 6.4], [24.4, 6.8], [14.4, 15.8], [28, 11.2], [3.4, 9.6]], 32));
  sprites.push(...jitter("/game/props/town/bush.png", [[13.6, 7.8], [19.6, 8.2], [5.4, 8.2], [18.2, 16.4], [26, 16.4]], 33));

  const corners = cornersWith(cols, rows, profession === 1 ? [{ x: BED.x, y: BED.y, w: PER_ROW, h: bedRows }] : []);
  const ground = profession === 2 ? "grass_quarry" : profession === 3 ? "grass_forest" : null;
  const layers: NonNullable<SceneSpec["layers"]> = [
    // the path from the cottage door down through the plot
    { tileset: "grass_dirt", corners: cornersWith(cols, rows, [{ x: 16, y: 7, w: 1, h: 11 }]) },
    ...(ground ? [{ tileset: ground, corners: cornersOrganic(cols, rows, [{ x: BED.x - 1, y: BED.y - 0.6, w: PER_ROW + 2, h: bedRows + 1.4 }], 0, profession) }] : []),
    { tileset: "grass_grove", skip: "0000", corners: cornersWith(cols, rows, [
      { x: 0, y: 0, w: cols, h: 2 }, { x: 0, y: rows - 1, w: 15, h: 1 }, { x: 18, y: rows - 1, w: cols - 18, h: 1 },
      { x: 0, y: 0, w: 1, h: rows }, { x: cols - 1, y: 0, w: 1, h: rows },
    ], 1) },
  ];
  sprites.push(...decals(corners, layers, cols, rows, 7 + profession, 40));
  return { cols, rows, tileset: "grass_soil", corners, layers, sprites };
}
