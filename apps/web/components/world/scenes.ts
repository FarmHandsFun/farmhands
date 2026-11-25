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
