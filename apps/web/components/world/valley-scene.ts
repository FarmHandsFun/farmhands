// Loamwick Valley, drawn from the chain: the Grand Barn and the Old Mill at their real restoration stage, the
// NPCs who are actually in town (Juniper only during an event, the Quartermaster only once the Barn stands,
// Hollis only once the Mill is open), and the farmhands who just did something, working in their own zone.
//
// The town is laid out like one: a grove closes the valley in, a brick avenue runs east to west with lamps at
// even steps, the flagstone square sits at its middle with the Ledger Hall at its head, and dirt paths lead out
// to the fields, the quarry and the woods. Every district has a sign at its entrance.
import type { Projects, ValleyActivity } from "../../lib/api";
import type { Valley } from "../../lib/valley";
import { cornersOrganic, cornersWith, frames, type SceneSpec, seeded, type SpriteSpec, TILE } from "./scene";

export const VALLEY = { cols: 56, rows: 36 };
export const SQUARE: [number, number] = [28, 17]; // the map opens on the town square

/** A sprite's feet at a point given in tiles (x: the centre line, y: the bottom edge). */
const foot = (x: number, y: number) => ({ x: x * TILE, y: y * TILE });
const npc = (key: string, x: number, y: number, name: string, dir = "south"): SpriteSpec =>
  ({ src: `/game/chars/npc_${key}/${dir}.png`, ...foot(x, y), label: name, tag: name.split(",")[0] });
const sign = (x: number, y: number, name: string, href?: string): SpriteSpec =>
  ({ src: "/game/props/town/signboard.png", ...foot(x, y), label: name, tag: name, tagOn: true, href });
const many = (src: string, at: readonly (readonly [number, number])[], extra: Partial<SpriteSpec> = {}) =>
  at.map(([x, y]) => ({ src, ...foot(x, y), ...extra }));

/** Natural things never stand on a grid: each is nudged a little, the same way on every load. */
export const jitter = (src: string, at: readonly (readonly [number, number])[], seed: number, amount = 0.35) => {
  const rnd = seeded(seed);
  return at.map(([x, y]) => ({ src, ...foot(x + (rnd() - 0.5) * 2 * amount, y + (rnd() - 0.5) * 2 * amount), flipX: rnd() < 0.5 }));
};

/** Which cloth a farmhand was sewn from: fixed by its name, so it looks the same everywhere it appears. */
export function fabricOf(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 4;
}

/** How far a Restoration project has come: 0 (untouched) to 4 (complete), counted from finished bundles. */
export function stageOf(projects: Projects, project: number): number {
  if (projects.completed.some((c) => c.project === project)) return 4;
  return Math.min(4, projects.bundles.filter((b) => b.project === project && b.completedAt).length);
}

const BARN = ["stage0_site", "stage1_foundation", "stage2_walls", "stage3_roof", "stage4_complete"];
const MILL = ["stage0_ruin", "stage1_millrace", "stage2_waterwheel", "stage3_millstones", "stage4_complete"];
const ZONE: Record<number, string> = { 1: "Sunfield Terraces", 2: "Copperdeep Quarry", 3: "Whisperwood Edge" };

// where each profession's farmhands stand while they work, facing their crop, vein or stand
const WORK_SPOTS: Record<number, [number, number, "east" | "west"][]> = {
  1: [[4.8, 27.2, "east"], [12.2, 27.2, "west"], [4.8, 30.8, "east"], [12.2, 30.8, "west"]],
  2: [[3.8, 5.4, "east"], [15.4, 5.4, "west"], [5.4, 8.8, "east"], [14.2, 8.8, "west"]],
  3: [[40.6, 5.8, "east"], [52.4, 5.8, "west"], [43.4, 9.4, "east"], [49.6, 9.4, "west"]],
};
// people in the square stand in twos and threes, turned toward each other, never in a ring around the fountain
const IDLE_SPOTS: [number, number, "south" | "east" | "west" | "north"][] = [
  [24.6, 18.6, "east"], [25.9, 18.9, "west"], [31.6, 21.6, "south"], [32.8, 21.2, "west"], [26.4, 22.4, "north"], [29.8, 13.8, "south"],
];
const OAK = "/game/props/town/tree_oak.png", PINE = "/game/props/town/tree_pine.png", YOUNG = "/game/props/town/tree_young.png";
const BUSH = "/game/props/town/bush.png", PLANTER = "/game/props/town/planter.png", DAISIES = "/game/props/town/planter_daisy.png", LAMP = "/game/props/lamp_post.png";
const BENCH = "/game/props/town/bench.png", WILD = "/game/props/town/wildflowers.png";

/** A stand of trees the way they grow: a big one, a young one leaning out of its shade, a bush at their feet and
 *  wild flowers where the light gets through. Seeded, so the same stand every load. */
const stand = (x: number, y: number, seed: number): SpriteSpec[] => [
  ...jitter(OAK, [[x, y]], seed, 0.2),
  ...jitter(YOUNG, [[x + 1.5, y + 0.9]], seed + 1, 0.3),
  ...jitter(BUSH, [[x - 0.9, y + 1.1]], seed + 2, 0.25),
  ...jitter(WILD, [[x + 0.6, y + 1.7], [x - 1.8, y + 0.4]], seed + 3, 0.3),
];

/** A building on the avenue's north side: its door faces the road, a planter on each side of it. */
const frontage = (src: string, x: number, label: string, tag: string, extra: Partial<SpriteSpec> = {}): SpriteSpec[] => [
  { src, ...foot(x, 16.3), label, tag, ...extra },
  ...many(PLANTER, [[x - 1.9, 16.8]]), ...many(DAISIES, [[x + 1.9, 16.8]]),
];

// small things on the ground, by where they grow: grass and flowers on lawns, stones on the quarry floor,
// leaves and mushrooms under the pines (files in /game/props/decals, named by their pool)
const decal = (names: string[]) => names.map((n) => `/game/props/decals/${n}.png`);
export const DECALS: Record<"lawn" | "stone" | "wood" | "paving", string[]> = {
  paving: decal(["stone_pebbles", "stone_dirt", "wood_leaves_autumn", "wood_leaf_twig", "stone_brown"]),
  lawn: decal(["lawn_buttercups", "lawn_clover", "lawn_clover_flower", "lawn_daisies", "lawn_dandelion", "lawn_forgetmenot", "lawn_grass_short", "lawn_grass_tall", "lawn_pinkflowers", "lawn_violets", "lawn_weed", "lawn_worn"]),
  stone: decal(["stone_brown", "stone_dirt", "stone_mossy", "stone_pebbles", "stone_stepping"]),
  wood: decal(["wood_fern", "wood_leaf_twig", "wood_leaves_autumn", "wood_moss", "wood_mushroom_red", "wood_mushrooms", "wood_twig"]),
};

/** Scatters ground detail in small clusters: grass and flowers on lawns, pebbles and leaves on the square and the
 *  roads (they break up the cobble's repeat), never on water, fields or under the grove. */
export function decals(base: number[][], layers: NonNullable<SceneSpec["layers"]>, cols: number, rows: number, seed = 42, clusters = 190): SpriteSpec[] {
  const rnd = seeded(seed);
  const key = (c: number[][], x: number, y: number) => `${c[y]![x]}${c[y]![x + 1]}${c[y + 1]![x]}${c[y + 1]![x + 1]}`;
  const zone = (x: number, y: number): keyof typeof DECALS | null => {
    if (key(base, x, y) !== "1111") return null; // Sunfield's soil
    let found: keyof typeof DECALS = "lawn";
    for (const l of layers) {
      if (key(l.corners, x, y) === (l.skip ?? "1111")) continue;
      if (l.tileset === "grass_quarry") found = "stone";
      else if (l.tileset === "grass_forest") found = "wood";
      else if ((l.tileset === "grass_plaza" || l.tileset === "grass_road") && key(l.corners, x, y) === "0000") found = "paving";
      else return null;
    }
    return found;
  };
  const out: SpriteSpec[] = [];
  for (let i = 0; i < clusters; i++) {
    const cx = 1 + rnd() * (cols - 2), cy = 1 + rnd() * (rows - 2);
    const z = zone(Math.floor(cx), Math.floor(cy));
    const pool = z && DECALS[z];
    if (!pool?.length) continue;
    const n = z === "paving" ? 1 : 1 + Math.floor(rnd() * 3); // the square is swept: single leaves and pebbles
    for (let k = 0; k < n; k++) {
      const x = cx + (rnd() - 0.5) * 1.6, y = cy + (rnd() - 0.5) * 1.2;
      if (zone(Math.floor(x), Math.floor(y)) !== z) continue;
      out.push({ src: pool[Math.floor(rnd() * pool.length)]!, x: Math.round(x * TILE), y: Math.round(y * TILE), anchor: [0.5, 0.5], flipX: rnd() < 0.5, ground: true });
    }
  }
  return out;
}

export function valleyScene(v: Valley, projects: Projects, recent: ValleyActivity[], now = Date.now() / 1000): SceneSpec {
  const { cols, rows } = VALLEY;
  const barn = stageOf(projects, 0), mill = stageOf(projects, 1);
  const millOpen = projects.activeProject >= 1 || mill > 0;
  const festival = v.event !== null && Number(v.event.startsAt) <= now && now < Number(v.event.endsAt);

  const sprites: SpriteSpec[] = [
    // the square: the Ledger Hall at its head, the fountain at its heart, the Notice Board by the Mayor
    { src: "/game/buildings/ledger_hall.png", ...foot(28, 11.4), label: "Ledger Hall: the Chronicle and the Mayor's decrees", tag: "Ledger Hall", href: "/chronicle" },
    // planters flank the hall's steps
    ...many(PLANTER, [[25, 11.9]]), ...many(DAISIES, [[31, 11.9]]),
    { src: "/game/props/town/fountain.png", ...foot(28.4, 20.6), label: "The fountain" },
    // the bench art faces the viewer, so benches stand north of the fountain, looking at it
    ...many(BENCH, [[25.9, 16.8], [31, 16.8]]),
    { src: "/game/buildings/notice_board.png", ...foot(23, 14.4), label: "Notice Board", tag: "Notice Board", href: "/board" },
    npc("mayor_bramble", 24.4, 14.7, "Mayor Bramble"),
    // a corner the town has lived in: flowers and a bush by the south-west lamp, barrels by the market side
    ...many(DAISIES, [[23.6, 22.6]]),
    { src: BUSH, ...foot(22.2, 21.6) },
    ...jitter(WILD, [[22.4, 22.9]], 41, 0.15),
    ...many("/game/props/barrel.png", [[33.8, 21.8], [34.4, 22.6]]),
    { src: "/game/decor/crate.png", ...foot(33.4, 22.8) },
    ...many(LAMP, [[21.8, 12.4], [34.2, 12.4], [21.8, 23]]),
    // the avenue: lamps every eight tiles on each curb, staggered so one stands every four
    ...many(LAMP, [[4, 16.9], [12, 16.9], [8, 19.9], [16, 19.9], [44, 16.9], [52, 16.9], [40, 19.9], [48, 19.9], [20, 16.9], [36, 16.9]]),
    // the avenue's north side, doors to the road: the Archive and the bakery west of the square, the Workshop east
    ...frontage("/game/buildings/archive.png", 7, "The Archive", "The Archive"),
    npc("lumen", 9.6, 16.8, "Archivist Lumen", "south-west"),
    ...frontage("/game/buildings/bakery.png", 17, "Hesper's bakery", "Bakery"),
    npc("hesper", 19.4, 16.8, "Hesper, the baker", "south-west"),
    ...frontage("/game/buildings/workshop.png", 40, "The Workshop", "The Workshop"),
    npc("dorrit", 42.4, 16.8, "Dorrit Coalhand, the smith", "south-west"),
    // Market Row: stalls along the south curb east of the square, Pim's cart at the end of the row
    sign(36.4, 22, "Market Row", "/market"),
    ...([[38.8, "market_stall"], [41.6, "market_stall_b"], [44.4, "market_stall"]] as const)
      .map(([x, s]) => ({ src: `/game/buildings/${s}.png`, ...foot(x, 22.4), label: "Market Row", href: "/market" })),
    ...many("/game/decor/crate.png", [[37.4, 22.6], [49.6, 23]]),
    { src: "/game/buildings/pim_cart.png", ...foot(51, 22.6), label: "Pim's cart" },
    npc("pim", 52.8, 22.6, "Pim, the peddler", "west"),
    // north-west: Copperdeep Quarry, reached by the path between the Archive and the bakery
    sign(12.6, 11.4, "Copperdeep Quarry"),
    ...([[5.2, 5.2, "stone"], [8.4, 4.4, "coal"], [11.6, 5.6, "copper"], [14.6, 4.4, "iron"], [7.4, 8.4, "clay"], [12.2, 8.6, "stone"]] as const)
      .map(([x, y, ore]) => ({ src: `/game/slots/farmer_miner/${ore}_full.png`, ...foot(x, y) })),
    ...many("/game/props/boulder.png", [[3.4, 3.4], [16.2, 7.2]]),
    ...many("/game/props/rocks.png", [[9.8, 3]]),
    // north-east: Whisperwood Edge, pines in rows with the woodcutters' stands between them
    sign(50.6, 13.9, "Whisperwood Edge"),
    ...jitter(PINE, [[39.6, 3.6], [42.2, 4.4], [45, 3.4], [48.2, 4.2], [51, 3.6], [53.2, 4.8], [40.8, 7.6], [44.6, 7.2], [47.6, 8], [51.6, 7.6], [53.4, 10.2], [38.8, 10.4]], 11),
    ...([[41.2, 5.8, "wood_grown"], [44, 9.2, "resin_grown"], [46.6, 5.6, "herb_grown"], [49.4, 9.4, "mushroom_grown"], [52, 5.8, "honeycomb_grown"]] as const)
      .map(([x, y, s]) => ({ src: `/game/slots/woodcutter/${s}.png`, ...foot(x, y) })),
    npc("wren", 46.8, 10.6, "Wren Tallpine, the carpenter"),
    npc("sage_mallow", 41.6, 10.6, "Sage Mallow, the herbalist"),
    // the Ledger Hall's grounds: a row of oaks on each side so the hall sits in a garden
    ...jitter(OAK, [[19.4, 6.6], [20.2, 10.2], [36.6, 6.4], [35.8, 10]], 3),
    ...jitter(YOUNG, [[22.6, 7.4], [17.6, 8.8], [33.6, 7], [38.4, 8.6]], 4),
    // south-west: Sunfield Terraces behind a rail fence, the Grand Barn beside them
    // the sign stands on the grass beside the gate, never on the path
    sign(15.4, 24.6, "Sunfield Terraces"),
    ...many("/game/props/town/rail_fence.png", [[5, 24.6], [7, 24.6], [11, 24.6], [13, 24.6]]),
    { src: "/game/props/haystack.png", ...foot(14.8, 27.6) },
    { src: `/game/buildings/grand_barn/${BARN[barn]}.png`, ...foot(20, 33.15), label: `Grand Barn: ${barn === 4 ? "restored" : `${barn} of 4 bundles done`}`, tag: "Grand Barn", tagAt: [70, 110, 170, 180, 180][barn], href: "/restoration" },
    // south: the Waking Hall at the end of the south road
    { src: "/game/buildings/waking_hall.png", ...foot(28, 32.8), label: "Waking Hall, where farmhands wake", tag: "Waking Hall" },
    // planters by the hall's door, and Tock in front of them, greeting whoever wakes
    ...many(PLANTER, [[25.4, 32.95]]), ...many(DAISIES, [[30.6, 32.95]]),
    npc("tock", 32.6, 33.25, "Tock"),
    // south-east: the orchard in rows, then Loam Brook turning the Old Mill's wheel
    // the orchard keeps its rows, as orchards do, but the second row sits between the first
    ...jitter(YOUNG, [33, 35.6, 38.2, 40.8].flatMap((x) => [[x, 26.4], [x + 1.3, 29.4]] as [number, number][]), 5, 0.15),
    // the well on the orchard's green, one bench beside it looking out over the lawn
    { src: "/game/props/well.png", ...foot(38.4, 33), label: "The well" },
    ...many(BENCH, [[41.8, 32.4]]),
    ...jitter(WILD, [[36.6, 33.4], [40, 33.6]], 43, 0.2),
    { src: `/game/buildings/old_mill/${MILL[mill]}.png`, ...foot(50.7, 33.15), label: `The Old Mill: ${mill === 4 ? "restored" : millOpen ? `${mill} of 4 bundles done` : "waiting for the Barn"}`, tag: "The Old Mill", href: "/restoration" },
    // hedges of bushes along the lots' edges and a few flowers by the paths
    ...jitter(BUSH, [[22.4, 24.6], [23.6, 24.2], [32.8, 24.4], [14.6, 21.4], [15.8, 21], [2.8, 21.6], [24.4, 9.6], [31.8, 9.4], [43.2, 30.2]], 6),
    // stands of trees on the open lawns, instead of lone trees in a row
    ...stand(3, 12.4, 90), ...stand(15.6, 12.4, 93), ...stand(43.2, 25.2, 96), ...stand(24.6, 28.4, 99), ...stand(31.4, 28.8, 102), ...stand(3.4, 31.2, 105),
    ...jitter(WILD, [[18.6, 21.4], [26.4, 25.6], [33.2, 31.2], [6.2, 22.2], [46.4, 28.6]], 47, 0.4),
  ];

  // Sunfield's beds: every crop the Farmers grow, in rows, at a stage of the day
  const crops = ["wheat", "berry", "cotton", "carrot", "sunflower"];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 5; c++) {
    sprites.push({ src: `/game/slots/farmer_miner/${crops[r % crops.length]}_${1 + ((r + c) % 4)}.png`, ...foot(5.9 + c * 1.5, 26.4 + r * 1.7) });
  }

  if (barn === 4) sprites.push(npc("quartermaster", 23.6, 33.8, "The Quartermaster"));
  if (millOpen) sprites.push(npc("hollis", 45, 33.6, "Hollis the Miller", "east"));
  if (festival) {
    sprites.push(npc("juniper", 32.2, 14.4, "Juniper, announcing the festival"));
    sprites.push(...many("/game/decor/festival_bunting.png", [[24, 12.6], [32, 12.6]]));
  }

  // the farmhands who did something most recently, in their own zone; the rest of the sample stroll the square
  const seen = new Set<string>();
  const placed: Record<number, number> = {};
  let idle = 0;
  for (const a of recent) {
    if (seen.has(a.name)) continue;
    seen.add(a.name);
    const handle = a.name.replace(/\.ai$/, "");
    const spots = WORK_SPOTS[a.profession] ?? [];
    const i = placed[a.profession] ?? 0;
    const who = `farmhand_${["farmer", "miner", "woodcutter"][a.profession - 1] ?? "farmer"}`;
    const fabric = fabricOf(a.name);
    if (i < spots.length) {
      const [x, y, dir] = spots[i]!;
      placed[a.profession] = i + 1;
      sprites.push({ src: frames(who, "work", dir, 9), fps: 10, ...foot(x, y), label: `${a.name}, working ${ZONE[a.profession] ?? "the valley"}`, tag: a.name, href: `/farm/${handle}`, fabric });
    } else if (idle < IDLE_SPOTS.length) {
      const [x, y, dir] = IDLE_SPOTS[idle++]!;
      sprites.push({ src: frames(who, "idle", dir, 5), fps: 6, ...foot(x, y), label: `${a.name}, in the square`, tag: a.name, href: `/farm/${handle}`, fabric });
    }
  }

  const corners = cornersWith(cols, rows, [{ x: 4, y: 25, w: 9, h: 7 }]);
  const layers: NonNullable<SceneSpec["layers"]> = [
      // dirt paths out to the fields, the quarry and the woods
      // dirt paths: out to the fields, the quarry and the woods, and from each door on the avenue to the curb
      { tileset: "grass_dirt", corners: cornersWith(cols, rows, [
        { x: 8, y: 19, w: 2, h: 6 }, { x: 11, y: 9, w: 2, h: 8 }, { x: 46, y: 11, w: 2, h: 6 },
        { x: 6, y: 16, w: 2, h: 1 }, { x: 16, y: 16, w: 2, h: 1 }, { x: 39, y: 16, w: 2, h: 1 },
      ]) },
      // the brick avenue and the south road, curbs on both sides
      { tileset: "grass_road", corners: cornersWith(cols, rows, [{ x: 1, y: 17, w: 53, h: 2 }, { x: 27, y: 22, w: 2, h: 9 }]) },
      { tileset: "grass_plaza", corners: cornersWith(cols, rows, [{ x: 21, y: 11, w: 14, h: 12 }]) },
      { tileset: "grass_quarry", corners: cornersOrganic(cols, rows, [{ x: 2, y: 1.5, w: 15, h: 8.5 }], 0, 3) },
      { tileset: "grass_forest", corners: cornersOrganic(cols, rows, [{ x: 37.5, y: 1, w: 16.5, h: 11 }], 0, 5) },
      // Loam Brook bends on its way to the Mill's wheel
      { tileset: "grass_water", corners: cornersWith(cols, rows, [{ x: 46, y: 20, w: 2, h: 4 }, { x: 45, y: 23, w: 2, h: 4 }, { x: 46, y: 26, w: 2, h: 10 }]) },
      // the grove that closes the valley in, and two stands of it inside
      { tileset: "grass_grove", skip: "0000", corners: cornersWith(cols, rows, [
        { x: 0, y: 0, w: 56, h: 1 }, { x: 0, y: 34, w: 56, h: 2 }, { x: 0, y: 0, w: 1, h: 36 }, { x: 54, y: 0, w: 2, h: 36 },
      ], 1) },
    ];

  sprites.push(...decals(corners, layers, cols, rows, 42, 240));

  // nothing that grows stands in the brook or inside the grove: a tree, a bush or a flower whose foot lands there
  // is left out, however the stands and clusters above were nudged
  const water = layers.find((l) => l.tileset === "grass_water")!.corners, grove = layers.find((l) => l.tileset === "grass_grove")!.corners;
  const tile = (c: number[][], x: number, y: number) => `${c[y]?.[x]}${c[y]?.[x + 1]}${c[y + 1]?.[x]}${c[y + 1]?.[x + 1]}`;
  const grows = new Set([OAK, PINE, YOUNG, BUSH, WILD, "/game/props/flowers_pink.png", "/game/props/flowers_yellow.png"]);
  const clear = sprites.filter((sp) => {
    if (typeof sp.src !== "string" || !grows.has(sp.src)) return true;
    const x = Math.floor(sp.x / TILE), y = Math.floor((sp.y - 1) / TILE);
    return tile(water, x, y) === "1111" && tile(grove, x, y) === "0000";
  });
  return {
    cols, rows, tileset: "grass_soil", corners, layers,
    sprites: clear,
  };
}
