// A farmhand's farm, drawn from the chain: one bed per work slot at its real growth stage, the farmhand of its
// profession working (or resting when nothing grows), and the decor its Keeper placed.
import type { Ready } from "../../lib/api";
import { icon, item, itemKey, professionKey, slotArt } from "../../lib/game";
import { cornersWith, frames, type SceneSpec, type SpriteSpec, TILE } from "./scene";
import { fabricOf } from "./valley-scene";

const TERRAIN = ["grass_soil", "grass_soil", "grass_quarry", "grass_forest"] as const; // by profession
const FIRST_CYCLE = 120; // GameActions.FIRST_CYCLE: a slot's first crop grows in 2 minutes

export function farmScene(ready: Ready, profession: number, name = ""): SceneSpec {
  const perRow = 6;
  const rows = Math.ceil(Math.max(ready.slots.length, 1) / perRow);
  const cols = perRow + 6, sceneRows = rows + 4;
  // a patch of corners w × h covers w × h whole tiles of soil (each tile needs all four corners lowered)
  const bed = { x: 2, y: 2, w: perRow, h: rows };
  const sprites: SpriteSpec[] = [];
  for (const s of ready.slots) {
    const cx = (bed.x + (s.slot % perRow)) * TILE + TILE / 2;
    const cy = (bed.y + Math.floor(s.slot / perRow) + 1) * TILE - 2;
    if (s.item === 0) continue;
    let cycle = FIRST_CYCLE;
    try { cycle = Math.max(FIRST_CYCLE, item(s.item).cycleSec as number); } catch { /* unknown item: first-cycle guess */ }
    const progress = s.ready ? 1 : 1 - Math.min(1, (s.readyAt - ready.now) / cycle);
    sprites.push({ src: slotArt(s.item, progress), x: cx, y: cy, label: `${itemKey(s.item)} ${s.ready ? "ready" : "growing"}` });
  }
  const working = ready.slots.some((s) => s.item !== 0);
  const who = `farmhand_${professionKey(profession)}`;
  sprites.push({
    src: frames(who, working ? "work" : "idle", "east", working ? 9 : 5), fps: working ? 10 : 6, fabric: fabricOf(name),
    x: (bed.x - 1) * TILE + TILE / 2, y: (bed.y + Math.ceil(rows / 2) + 1) * TILE - 6,
  });
  // decor along the right and bottom edge, in plot order
  const spots = [[perRow + 3, 1], [perRow + 4, 3], [perRow + 3, rows + 2], [1, rows + 3], [perRow, rows + 3], [perRow + 5, 1], [0, 1], [perRow + 5, rows + 3]];
  ready.decor?.forEach((d, i) => {
    const spot = spots[i % spots.length]!;
    sprites.push({ src: d.key ? `/game/decor/${d.key}.png` : icon(d.item), x: spot[0]! * TILE + TILE / 2, y: (spot[1]! + 1) * TILE - 2 });
  });
  sprites.push({ src: "/game/props/extra/shed.png", x: (perRow + 4) * TILE, y: (rows + 1) * TILE + 8 });
  return { cols, rows: sceneRows, tileset: TERRAIN[profession] ?? "grass_soil", corners: cornersWith(cols, sceneRows, [bed]), sprites };
}
