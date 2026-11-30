// Ready-made scenes. The landing farm is a still life of one morning; farm pages build theirs from chain data.
import { cornersOrganic, cornersWith, frames, type SceneSpec, type SpriteSpec, TILE } from "./scene";

const at = (col: number, row: number) => ({ x: col * TILE + TILE / 2, y: (row + 1) * TILE - 4 });

/** A morning on a small farm: a soil bed with wheat at every stage, the farmhand working it, the Notice Board.
 *  The frame crops the scene to a whole-number scale and keeps only about 8 x 4 tiles round the centre on a
 *  320px phone, so everything that tells the story sits in there and only trees and grass reach the edges. */
export function landingFarm(): SceneSpec {
  const cols = 12, rows = 6;
  const stages = ["seed_mound", "wheat_1", "wheat_2", "wheat_4", "wheat_4", "wheat_3"];
  const crops: SpriteSpec[] = stages.map((s, i) => ({ src: `/game/slots/farmer_miner/${s}.png`, ...at(4 + (i % 3), 2 + Math.floor(i / 3)) }));
  return {
    cols, rows, tileset: "grass_soil",
    corners: cornersWith(cols, rows, [{ x: 4, y: 2, w: 3, h: 2 }]),
    sprites: [
      ...crops,
      { src: frames("farmhand_farmer", "work", "east", 9), fps: 10, ...at(3, 3), label: "A farmhand harvesting wheat" },
      { src: "/game/decor/scarecrow.png", x: 262, y: 86 },
      { src: "/game/buildings/notice_board.png", x: 294, y: 150 },
      { src: frames("farmhand_miner", "idle", "east", 5), fps: 6, x: 260, y: 156 },
      { src: "/game/props/haystack.png", x: 66, y: 66 },
      { src: "/game/props/town/tree_oak.png", x: 44, y: 116 },
      { src: "/game/props/town/tree_young.png", x: 344, y: 92 },
      { src: "/game/props/bush.png", x: 350, y: 176 },
      { src: "/game/props/flowers_yellow.png", x: 132, y: 166 },
      { src: "/game/props/flowers_pink.png", x: 214, y: 46 },
      { src: "/game/props/decals/lawn_daisies.png", x: 196, y: 170 },
      { src: "/game/props/decals/lawn_clover.png", x: 150, y: 40 },
      { src: "/game/props/grass_tuft.png", x: 318, y: 132 },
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
    // the frame crops to a whole-number scale round the centre, so the site, its stock and the Mayor stand close
    // in and only trees reach the edges; the yard is worn dirt with a ragged rim, which the site's plot melts into
    layers: [{ tileset: "grass_dirt", corners: cornersOrganic(cols, rows, [{ x: 5, y: 3, w: 6, h: 2.6 }], 0, 11) }],
    sprites: [
      { src: art, x: 8 * TILE, y: 5.2 * TILE },
      { src: "/game/chars/npc_mayor_bramble/south-west.png", x: 352, y: 178 },
      { src: "/game/decor/crate.png", x: 168, y: 184 },
      { src: "/game/props/barrel.png", x: 150, y: 160 },
      { src: "/game/props/town/tree_young.png", x: 124, y: 132 },
      { src: "/game/props/town/tree_young.png", x: 398, y: 120 },
      { src: "/game/props/town/bush.png", x: 384, y: 196 },
      { src: "/game/props/flowers_yellow.png", x: 330, y: 92 },
      { src: "/game/props/decals/lawn_daisies.png", x: 196, y: 82 },
    ],
  };
}
