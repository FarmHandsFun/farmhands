// Ready-made scenes. The landing farm is a still life of one morning; farm pages build theirs from chain data.
import { cornersWith, frames, type SceneSpec, type SpriteSpec, TILE } from "./scene";

const at = (col: number, row: number) => ({ x: col * TILE + TILE / 2, y: (row + 1) * TILE - 4 });

/** A morning on a small farm: a soil bed with wheat at every stage, the farmhand working it, the Notice Board. */
export function landingFarm(): SceneSpec {
  const cols = 12, rows = 6;
  const stages = ["seed_mound", "wheat_1", "wheat_2", "wheat_3", "wheat_4", "wheat_4", "wheat_3", "wheat_2"];
  const crops: SpriteSpec[] = stages.map((s, i) => ({ src: `/game/slots/farmer_miner/${s}.png`, ...at(2 + (i % 4), 2 + Math.floor(i / 4)) }));
  return {
    cols, rows, tileset: "grass_soil",
    corners: cornersWith(cols, rows, [{ x: 2, y: 2, w: 4, h: 2 }]),
    sprites: [
      ...crops,
      { src: frames("farmhand_farmer", "work", "east", 9), fps: 10, ...at(1, 3), label: "A farmhand harvesting wheat" },
      { src: "/game/buildings/notice_board.png", ...at(8, 2) },
      { src: "/game/props/town/tree_oak.png", ...at(10, 2) },
      { src: "/game/props/haystack.png", ...at(7, 4) },
      { src: "/game/decor/scarecrow.png", ...at(6, 1) },
      { src: "/game/props/well.png", ...at(10, 4) },
      { src: "/game/props/flowers_yellow.png", ...at(0, 0) },
      { src: "/game/props/flowers_pink.png", ...at(9, 5) },
      { src: "/game/props/grass_tuft.png", ...at(4, 5) },
      { src: frames("farmhand_miner", "idle", "west", 5), fps: 6, ...at(9, 3) },
    ],
  };
}

/** Market Row's street for the market pages' banner: stalls along a brick road, Pim's cart, a few farmhands. */
export function marketStreet(): SceneSpec {
  const cols = 22, rows = 5;
  return {
    cols, rows, tileset: "grass_soil",
    corners: cornersWith(cols, rows, []),
    layers: [{ tileset: "grass_road", corners: cornersWith(cols, rows, [{ x: 0, y: 3, w: cols, h: 2 }]) }],
    sprites: [
      ...[2, 5.4, 8.8, 15.2].map((c, i) => ({ src: `/game/buildings/${i % 2 ? "market_stall_b" : "market_stall"}.png`, x: c * TILE, y: 3 * TILE - 2 })),
      { src: "/game/buildings/pim_cart.png", x: 12 * TILE, y: 3 * TILE },
      { src: "/game/chars/npc_pim/south.png", x: 13.7 * TILE, y: 3.2 * TILE },
      { src: "/game/props/lamp_post.png", x: 18.4 * TILE, y: 3 * TILE },
      { src: "/game/props/barrel.png", x: 10.4 * TILE, y: 2.9 * TILE },
      { src: "/game/decor/crate.png", x: 17 * TILE, y: 2.9 * TILE },
      { src: "/game/props/town/tree_oak.png", x: 20.6 * TILE, y: 2.6 * TILE },
      { src: frames("farmhand_farmer", "idle", "north", 5), fps: 6, x: 3.6 * TILE, y: 4.4 * TILE },
      { src: frames("farmhand_miner", "idle", "north", 5), fps: 6, x: 9.6 * TILE, y: 4.5 * TILE, fabric: 2 },
      { src: frames("farmhand_woodcutter", "idle", "west", 5), fps: 6, x: 15.8 * TILE, y: 4.3 * TILE, fabric: 1 },
    ],
  };
}

/** A Restoration site at its stage, for the Restoration page's banner: the building (or its ruin), building
 *  stock waiting beside it, and the Mayor who leads the work. */
export function restorationSite(project: number, stage: number): SceneSpec {
  const cols = 16, rows = 8;
  const art = project === 1
    ? `/game/buildings/old_mill/${["stage0_ruin", "stage1_millrace", "stage2_waterwheel", "stage3_millstones", "stage4_complete"][stage]}.png`
    : `/game/buildings/grand_barn/${["stage0_site", "stage1_foundation", "stage2_walls", "stage3_roof", "stage4_complete"][stage]}.png`;
  return {
    cols, rows, tileset: "grass_soil",
    corners: cornersWith(cols, rows, []),
    // the banner crops its top and bottom to a whole-number scale, so the building stands in the middle rows
    layers: [{ tileset: "grass_dirt", corners: cornersWith(cols, rows, [{ x: 5, y: 4, w: 6, h: 1 }]) }],
    sprites: [
      { src: art, x: 8 * TILE, y: 5.2 * TILE },
      { src: "/game/chars/npc_mayor_bramble/south-west.png", x: 12.4 * TILE, y: 5.6 * TILE },
      { src: "/game/decor/crate.png", x: 3.8 * TILE, y: 5.4 * TILE },
      { src: "/game/props/barrel.png", x: 2.8 * TILE, y: 5 * TILE },
      { src: "/game/props/town/tree_young.png", x: 1.6 * TILE, y: 4 * TILE },
      { src: "/game/props/town/tree_young.png", x: 14.6 * TILE, y: 4.2 * TILE },
      { src: "/game/props/town/bush.png", x: 14 * TILE, y: 5.8 * TILE },
    ],
  };
}
