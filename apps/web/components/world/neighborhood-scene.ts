// A neighborhood: up to a hundred farms in the order they were claimed, two blocks of plots either side of a
// lane, each plot a cottage, a small work bed for its profession and its farmhand at the door. The grove closes
// it in. Each farm and farmhand links to its farm page.
import type { Neighbor } from "../../lib/api";
import { professionKey } from "../../lib/game";
import { cornersOrganic, cornersWith, frames, seeded, type SceneSpec, type SpriteSpec, TILE } from "./scene";
import { decals, fabricOf, jitter } from "./valley-scene";

const PLOT = { w: 8, h: 6 }; // tiles per farm
const PER_BLOCK = 4; // farms either side of the lane
const LANE = 2; // the lane between the two blocks
const EDGE = 2; // grove on the left, right and top
const foot = (x: number, y: number) => ({ x: x * TILE, y: y * TILE });

// what grows on a plot's bed, by profession (the bed is 2 x 2 slots)
const BED: Record<number, string[]> = {
  1: ["farmer_miner/wheat_4", "farmer_miner/carrot_4", "farmer_miner/berry_4", "farmer_miner/wheat_3"],
  2: ["farmer_miner/stone_full", "farmer_miner/copper_full", "farmer_miner/coal_full", "farmer_miner/stone_depleted"],
  3: ["woodcutter/wood_grown", "woodcutter/wood_sapling", "woodcutter/resin_grown", "woodcutter/wood_stump"],
};

export const plotRowsOf = (n: number) => Math.max(1, Math.ceil(n / (PER_BLOCK * 2)));

/** Where farm i stands: its plot's top-left tile. */
function plotAt(i: number) {
  const row = Math.floor(i / (PER_BLOCK * 2)), k = i % (PER_BLOCK * 2);
  const x = EDGE + (k < PER_BLOCK ? k * PLOT.w : PER_BLOCK * PLOT.w + LANE + (k - PER_BLOCK) * PLOT.w);
  return { x, y: EDGE + row * PLOT.h };
}

export function neighborhoodSize(n: number) {
  return { cols: EDGE * 2 + PER_BLOCK * 2 * PLOT.w + LANE, rows: EDGE + plotRowsOf(n) * PLOT.h + 1 };
}

/** The camera opens on the first row of farms, at the lane. */
export const neighborhoodFocus = (n: number): [number, number] => [neighborhoodSize(n).cols / 2, EDGE + 3];

export function neighborhoodScene(neighbors: Neighbor[]): SceneSpec {
  const { cols, rows } = neighborhoodSize(neighbors.length);
  const sprites: SpriteSpec[] = [];
  const soil: { x: number; y: number; w: number; h: number }[] = [];
  const quarry: typeof soil = [], forest: typeof soil = [];
  const rnd = seeded(neighbors.length + 11);

  neighbors.forEach((n, i) => {
    const { x, y } = plotAt(i);
    const handle = n.name.replace(/\.ai$/, ""), href = `/farm/${handle}`;
    const who = `${n.name}, ${["", "Farmer", "Miner", "Woodcutter"][n.profession] ?? "farmhand"}, Farm Rank ${n.rank}`;
    // a little play in every plot, and about half of them laid out the other way round (bed left, cottage
    // right), so a street of farms never reads as a stamp
    const dx = (rnd() - 0.5) * 0.4, dy = (rnd() - 0.5) * 0.3, flip = rnd() < 0.5;
    const home = x + (flip ? 5.6 : 2.2) + dx;
    sprites.push({ src: "/game/buildings/farm_cottage.png", ...foot(home, y + 3.1 + dy), label: `${n.name}'s farm`, href });
    // the farmhand waits on the track at its own door, so its name sits clear of the roof
    sprites.push({
      src: frames(`farmhand_${professionKey(n.profession)}`, "idle", "south", 5), fps: 6,
      ...foot(home + (rnd() - 0.5) * 0.6, y + 5.05), label: who, tag: n.name, href, fabric: fabricOf(n.name),
    });
    const bed = { x: x + (flip ? 1.2 : 4.6), y: y + 2, w: 2, h: 2 };
    (n.profession === 2 ? quarry : n.profession === 3 ? forest : soil).push(n.profession === 1 ? bed : { x: bed.x - 0.3, y: bed.y - 0.3, w: 2.6, h: 2.6 });
    BED[n.profession]?.forEach((art, s) =>
      sprites.push({ src: `/game/slots/${art}.png`, ...foot(bed.x + (s % 2) + 0.5, bed.y + Math.floor(s / 2) + 0.94) }));
    if (n.charm > 0) sprites.push(...jitter("/game/props/flowers_pink.png", [[x + 0.9, y + 3.5]], i, 0.2));
    if (rnd() < 0.45) sprites.push(...jitter(rnd() < 0.5 ? "/game/props/town/tree_young.png" : "/game/props/town/bush.png", [[x + (flip ? 3.8 : 7.4), y + 1.4]], i + 300, 0.3));
  });

  const plotRows = plotRowsOf(neighbors.length);
  const corners = cornersWith(cols, rows, soil.map((b) => ({ x: Math.floor(b.x), y: b.y, w: b.w, h: b.h })));
  const lanes = [
    { x: EDGE + PER_BLOCK * PLOT.w, y: 0, w: LANE - 1, h: rows }, // the lane between the two blocks
    ...Array.from({ length: plotRows }, (_, r) => ({ x: EDGE - 1, y: EDGE + r * PLOT.h + 4.8, w: cols - EDGE * 2 + 1, h: 1 })), // a track along each row of doors
  ].map((l) => ({ ...l, y: Math.floor(l.y) }));
  const layers: NonNullable<SceneSpec["layers"]> = [
    { tileset: "grass_dirt", corners: cornersWith(cols, rows, lanes) },
    ...(quarry.length ? [{ tileset: "grass_quarry", corners: cornersOrganic(cols, rows, quarry, 0, 2) }] : []),
    ...(forest.length ? [{ tileset: "grass_forest", corners: cornersOrganic(cols, rows, forest, 0, 3) }] : []),
    { tileset: "grass_grove", skip: "0000", corners: cornersWith(cols, rows, [
      { x: 0, y: 0, w: cols, h: 1 }, { x: 0, y: 0, w: 1, h: rows }, { x: cols - 1, y: 0, w: 1, h: rows },
    ], 1) },
  ];
  sprites.push(...decals(corners, layers, cols, rows, 17, Math.min(260, 40 + neighbors.length * 3)));
  return { cols, rows, tileset: "grass_soil", corners, layers, sprites };
}
