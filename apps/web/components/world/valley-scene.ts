// Loamwick Valley, drawn from the chain: the Grand Barn and the Old Mill at their real restoration stage, the
// NPCs who are actually in town (Juniper only during an event, the Quartermaster only once the Barn stands,
// Hollis only once the Mill is open), and the farmhands who just did something, working in their own zone.
//
// The town is laid out like one: a grove closes the valley in, a brick avenue runs east to west with lamps at
// even steps, the flagstone square sits at its middle with the Ledger Hall at its head, and dirt paths lead out
// to the fields, the quarry and the woods. Every district has a sign at its entrance.
import type { Projects, ValleyActivity } from "../../lib/api";
import type { Valley } from "../../lib/valley";
import { cornersWith, frames, type SceneSpec, type SpriteSpec, TILE } from "./scene";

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
const IDLE_SPOTS: [number, number][] = [[25.2, 17.4], [30.8, 17.4], [25.6, 22], [30.4, 22], [23.4, 19.6], [32.6, 19.6]];
const OAK = "/game/props/town/tree_oak.png", PINE = "/game/props/town/tree_pine.png", YOUNG = "/game/props/town/tree_young.png";
const BUSH = "/game/props/town/bush.png", PLANTER = "/game/props/town/planter.png", LAMP = "/game/props/lamp_post.png";

/** A building on the avenue's north side: its door faces the road, a planter on each side of it. */
const frontage = (src: string, x: number, label: string, tag: string, extra: Partial<SpriteSpec> = {}): SpriteSpec[] => [
  { src, ...foot(x, 16.3), label, tag, ...extra },
  ...many(PLANTER, [[x - 1.6, 16.7], [x + 1.6, 16.7]]),
];

export function valleyScene(v: Valley, projects: Projects, recent: ValleyActivity[], now = Date.now() / 1000): SceneSpec {
  const { cols, rows } = VALLEY;
  const barn = stageOf(projects, 0), mill = stageOf(projects, 1);
  const millOpen = projects.activeProject >= 1 || mill > 0;
  const festival = v.event !== null && Number(v.event.startsAt) <= now && now < Number(v.event.endsAt);

  const sprites: SpriteSpec[] = [
    // the square: the Ledger Hall at its head, the fountain at its heart, the Notice Board by the Mayor
    { src: "/game/buildings/ledger_hall.png", ...foot(28, 11.4), label: "Ledger Hall: the Chronicle and the Mayor's decrees", tag: "Ledger Hall", href: "/chronicle" },
    ...many(PLANTER, [[24.4, 11.8], [31.6, 11.8]]),
    { src: "/game/props/town/fountain.png", ...foot(28, 20.2), label: "The fountain" },
    { src: "/game/buildings/notice_board.png", ...foot(23.6, 14.6), label: "Notice Board", tag: "Notice Board", href: "/board" },
    npc("mayor_bramble", 25, 14.8, "Mayor Bramble"),
    ...many("/game/props/town/bench.png", [[23.8, 20.6], [32.2, 20.6]]),
    ...many(LAMP, [[21.8, 12.2], [34.2, 12.2], [21.8, 22.6], [34.2, 22.6]]),
    // the avenue: lamps every four tiles on both curbs, outside the square
    ...many(LAMP, [4, 8, 12, 16, 20, 36, 40, 44, 48, 52].flatMap((x) => [[x, 16.9], [x, 19.9]] as [number, number][])),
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
    { src: "/game/buildings/pim_cart.png", ...foot(49.4, 22.4), label: "Pim's cart" },
    npc("pim", 51.4, 22.4, "Pim, the peddler", "west"),
    // north-west: Copperdeep Quarry, reached by the path between the Archive and the bakery
    sign(12.6, 11.4, "Copperdeep Quarry"),
    ...([[5.2, 5.2, "stone"], [8.4, 4.4, "coal"], [11.6, 5.6, "copper"], [14.6, 4.4, "iron"], [7.4, 8.4, "clay"], [12.2, 8.6, "stone"]] as const)
      .map(([x, y, ore]) => ({ src: `/game/slots/farmer_miner/${ore}_full.png`, ...foot(x, y) })),
    ...many("/game/props/boulder.png", [[3.4, 3.4], [16.2, 7.2]]),
    ...many("/game/props/rocks.png", [[9.8, 3]]),
    // north-east: Whisperwood Edge, pines in rows with the woodcutters' stands between them
    sign(50.6, 12.4, "Whisperwood Edge"),
    ...many(PINE, [39.6, 42.4, 45.2, 48, 50.8, 53.2].flatMap((x, i) => [[x, 3.6 + (i % 2) * 0.6], [x + 1.4, 7.4 - (i % 2) * 0.5]] as [number, number][])),
    ...([[41.2, 5.8, "wood_grown"], [44, 9.2, "resin_grown"], [46.6, 5.6, "herb_grown"], [49.4, 9.4, "mushroom_grown"], [52, 5.8, "honeycomb_grown"]] as const)
      .map(([x, y, s]) => ({ src: `/game/slots/woodcutter/${s}.png`, ...foot(x, y) })),
    npc("wren", 46.8, 10.6, "Wren Tallpine, the carpenter"),
    npc("sage_mallow", 41.6, 10.6, "Sage Mallow, the herbalist"),
    // the Ledger Hall's grounds: a row of oaks on each side so the hall sits in a garden
    ...many(OAK, [[19.4, 6.6], [19.6, 10.2], [36.6, 6.6], [36.4, 10.2]]),
    ...many(YOUNG, [[22.6, 7.2], [33.4, 7.2]]),
    // south-west: Sunfield Terraces behind a rail fence, the Grand Barn beside them
    sign(10.8, 23.4, "Sunfield Terraces"),
    ...many("/game/props/town/rail_fence.png", [[5, 24.6], [7, 24.6], [11, 24.6], [13, 24.6]]),
    { src: "/game/props/haystack.png", ...foot(14.8, 27.6) },
    { src: `/game/buildings/grand_barn/${BARN[barn]}.png`, ...foot(20, 33.6), label: `Grand Barn: ${barn === 4 ? "restored" : `${barn} of 4 bundles done`}`, tag: "Grand Barn", tagAt: [70, 110, 170, 180, 180][barn], href: "/restoration" },
    // south: the Waking Hall at the end of the south road
    { src: "/game/buildings/waking_hall.png", ...foot(28, 33.4), label: "Waking Hall, where farmhands wake", tag: "Waking Hall" },
    ...many(PLANTER, [[25.2, 33.8], [30.8, 33.8]]),
    npc("tock", 31.6, 33.6, "Tock"),
    // south-east: the orchard in rows, then Loam Brook turning the Old Mill's wheel
    ...many(YOUNG, [33, 35.6, 38.2, 40.8, 43.4].flatMap((x) => [[x, 26.4], [x, 29.6]] as [number, number][])),
    { src: "/game/props/well.png", ...foot(38.2, 32.8) },
    ...many("/game/props/town/bench.png", [[35.6, 33], [40.8, 33]]),
    { src: `/game/buildings/old_mill/${MILL[mill]}.png`, ...foot(51.4, 33.6), label: `The Old Mill: ${mill === 4 ? "restored" : millOpen ? `${mill} of 4 bundles done` : "waiting for the Barn"}`, tag: "The Old Mill", href: "/restoration" },
    // hedges of bushes along the lots' edges and a few flowers by the paths
    ...many(BUSH, [[22.2, 24.2], [23.4, 24.2], [32.6, 24.2], [33.8, 24.2], [14.4, 21.2], [15.6, 21.2], [2.6, 21.2], [3.8, 21.2]]),
    ...many("/game/props/flowers_yellow.png", [[25.4, 25.4], [10.2, 21.6], [45.4, 20.8]]),
    ...many("/game/props/flowers_pink.png", [[30.6, 25.4], [18.6, 21.6], [34.8, 31.2]]),
  ];

  // Sunfield's beds: every crop the Farmers grow, in rows, at a stage of the day
  const crops = ["wheat", "berry", "cotton", "carrot", "sunflower"];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 5; c++) {
    sprites.push({ src: `/game/slots/farmer_miner/${crops[r % crops.length]}_${1 + ((r + c) % 4)}.png`, ...foot(5.9 + c * 1.5, 26.4 + r * 1.7) });
  }

  if (barn === 4) sprites.push(npc("quartermaster", 23.6, 33.8, "The Quartermaster"));
  if (millOpen) sprites.push(npc("hollis", 45, 33.6, "Hollis the Miller", "east"));
  if (festival) {
    sprites.push(npc("juniper", 30.6, 15, "Juniper, announcing the festival"));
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
    if (i < spots.length) {
      const [x, y, dir] = spots[i]!;
      placed[a.profession] = i + 1;
      sprites.push({ src: frames(who, "work", dir, 9), fps: 10, ...foot(x, y), label: `${a.name}, working ${ZONE[a.profession] ?? "the valley"}`, tag: a.name, href: `/farm/${handle}` });
    } else if (idle < IDLE_SPOTS.length) {
      const [x, y] = IDLE_SPOTS[idle++]!;
      sprites.push({ src: frames(who, "idle", "south", 5), fps: 6, ...foot(x, y), label: `${a.name}, in the square`, tag: a.name, href: `/farm/${handle}` });
    }
  }

  return {
    cols, rows, tileset: "grass_soil",
    corners: cornersWith(cols, rows, [{ x: 4, y: 25, w: 9, h: 7 }]),
    layers: [
      // dirt paths out to the fields, the quarry and the woods
      // dirt paths: out to the fields, the quarry and the woods, and from each door on the avenue to the curb
      { tileset: "grass_dirt", corners: cornersWith(cols, rows, [
        { x: 8, y: 19, w: 2, h: 6 }, { x: 11, y: 9, w: 2, h: 8 }, { x: 46, y: 11, w: 2, h: 6 },
        { x: 6, y: 16, w: 2, h: 1 }, { x: 16, y: 16, w: 2, h: 1 }, { x: 39, y: 16, w: 2, h: 1 },
      ]) },
      // the brick avenue and the south road, curbs on both sides
      { tileset: "grass_road", corners: cornersWith(cols, rows, [{ x: 1, y: 17, w: 53, h: 2 }, { x: 27, y: 22, w: 2, h: 9 }]) },
      { tileset: "grass_plaza", corners: cornersWith(cols, rows, [{ x: 21, y: 11, w: 14, h: 12 }]) },
      { tileset: "grass_quarry", corners: cornersWith(cols, rows, [{ x: 2, y: 2, w: 15, h: 8 }]) },
      { tileset: "grass_forest", corners: cornersWith(cols, rows, [{ x: 38, y: 1, w: 16, h: 10 }]) },
      { tileset: "grass_water", corners: cornersWith(cols, rows, [{ x: 46, y: 20, w: 2, h: 16 }]) }, // Loam Brook
      // the grove that closes the valley in, and two stands of it inside
      { tileset: "grass_grove", skip: "0000", corners: cornersWith(cols, rows, [
        { x: 0, y: 0, w: 56, h: 1 }, { x: 0, y: 34, w: 56, h: 2 }, { x: 0, y: 0, w: 1, h: 36 }, { x: 54, y: 0, w: 2, h: 36 },
      ], 1) },
    ],
    sprites,
  };
}
