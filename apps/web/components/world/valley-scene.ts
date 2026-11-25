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
  1: [[5.2, 27.2, "east"], [12.8, 27.2, "west"], [5.2, 30.6, "east"], [12.8, 30.6, "west"]],
  2: [[3.9, 5.6, "east"], [15.2, 5.4, "west"], [5.8, 9.2, "east"], [14, 9.2, "west"]],
  3: [[41.8, 6.4, "east"], [51.6, 6.6, "west"], [43.6, 10.4, "east"], [50.2, 10.8, "west"]],
};
const IDLE_SPOTS: [number, number][] = [[25.2, 17.4], [30.8, 17.4], [25.6, 22], [30.4, 22], [23.4, 19.6], [32.6, 19.6]];

export function valleyScene(v: Valley, projects: Projects, recent: ValleyActivity[], now = Date.now() / 1000): SceneSpec {
  const { cols, rows } = VALLEY;
  const barn = stageOf(projects, 0), mill = stageOf(projects, 1);
  const millOpen = projects.activeProject >= 1 || mill > 0;
  const festival = v.event !== null && Number(v.event.startsAt) <= now && now < Number(v.event.endsAt);

  const sprites: SpriteSpec[] = [
    // the square: the Ledger Hall at its head, the fountain at its heart, the Notice Board by the Mayor
    { src: "/game/buildings/ledger_hall.png", ...foot(28, 11.3), label: "Ledger Hall: the Chronicle and the Mayor's decrees", tag: "Ledger Hall", href: "/chronicle" },
    { src: "/game/props/town/fountain.png", ...foot(28, 20.2), label: "The fountain" },
    { src: "/game/buildings/notice_board.png", ...foot(24.2, 14.6), label: "Notice Board", tag: "Notice Board", href: "/board" },
    npc("mayor_bramble", 25.6, 14.8, "Mayor Bramble"),
    ...many("/game/props/town/bench.png", [[23.8, 20.6], [32.2, 20.6]]),
    ...many("/game/props/town/planter.png", [[22.4, 12.6], [33.6, 12.6], [22.4, 22.8], [33.6, 22.8]]),
    ...many("/game/props/lamp_post.png", [[21.7, 16.7], [34.3, 16.7], [21.7, 23.3], [34.3, 23.3]]),
    // the avenue: lamps at even steps on both curbs
    ...many("/game/props/lamp_post.png", [5, 9, 13, 17, 38, 42, 47, 51].flatMap((x) => [[x, 16.8], [x, 20]] as [number, number][])),
    // west of the square: the bakery and the Archive
    { src: "/game/buildings/bakery.png", ...foot(17, 15.7), label: "Hesper's bakery", tag: "Bakery" },
    npc("hesper", 19.8, 16.3, "Hesper, the baker", "south-west"),
    ...many("/game/props/town/planter.png", [[14.6, 16.4]]),
    { src: "/game/buildings/archive.png", ...foot(6.6, 15.7), label: "The Archive", tag: "The Archive" },
    npc("lumen", 4.4, 16.4, "Archivist Lumen", "south-east"),
    // east of the square: the Workshop, then Market Row along both curbs, Pim's cart among the stalls
    { src: "/game/buildings/workshop.png", ...foot(38.4, 15.7), label: "The Workshop", tag: "The Workshop" },
    npc("dorrit", 41.6, 16.4, "Dorrit Coalhand, the smith"),
    sign(43, 16.6, "Market Row", "/market"),
    ...many("/game/buildings/market_stall.png", [[46, 16.9], [49.5, 16.9], [37, 22.4], [40.4, 22.4]], { label: "Market Row", href: "/market" }),
    { src: "/game/buildings/pim_cart.png", ...foot(49.2, 22.2), label: "Pim's cart" },
    npc("pim", 51.4, 22.1, "Pim, the peddler", "west"),
    // north-west: Copperdeep Quarry and its veins
    sign(13.4, 12.6, "Copperdeep Quarry"),
    ...([[5.2, 5.2, "stone"], [8.4, 4.6, "coal"], [11.6, 6.2, "copper"], [14, 4.4, "iron"], [7.6, 8.8, "clay"], [12, 9, "stone"]] as const)
      .map(([x, y, ore]) => ({ src: `/game/slots/farmer_miner/${ore}_full.png`, ...foot(x, y) })),
    ...many("/game/props/boulder.png", [[3.6, 3.6], [16, 7.4]]),
    ...many("/game/props/rocks.png", [[9.8, 3.4], [4.6, 9.6]]),
    // north-east: Whisperwood Edge, its stands and the two who keep it
    sign(48.6, 13.2, "Whisperwood Edge"),
    ...many("/game/props/extra/tree.png", [[41.4, 4.2], [45, 3.6], [49, 4.4], [52.4, 5.2], [46.8, 8.6], [41.6, 12], [53, 11]]),
    ...([[43.4, 6.6, "wood_grown"], [47.2, 5.8, "resin_grown"], [50, 8.4, "herb_grown"], [44.8, 10.2, "mushroom_grown"], [52.4, 8, "honeycomb_grown"]] as const)
      .map(([x, y, s]) => ({ src: `/game/slots/woodcutter/${s}.png`, ...foot(x, y) })),
    npc("wren", 45.6, 7.2, "Wren Tallpine, the carpenter"),
    npc("sage_mallow", 51, 6.2, "Sage Mallow, the herbalist", "south-west"),
    // south-west: Sunfield Terraces behind a rail fence, the Grand Barn beside them
    sign(11.6, 23.8, "Sunfield Terraces"),
    ...many("/game/props/town/rail_fence.png", [[5, 25], [7, 25], [11, 25], [13, 25]]),
    { src: "/game/props/haystack.png", ...foot(14.6, 26.6) },
    { src: "/game/decor/scarecrow.png", ...foot(9, 29) },
    { src: `/game/buildings/grand_barn/${BARN[barn]}.png`, ...foot(20.4, 33.4), label: `Grand Barn: ${barn === 4 ? "restored" : `${barn} of 4 bundles done`}`, tag: "Grand Barn", tagAt: [120, 140, 240, 270, 280][barn], href: "/restoration" },
    // south: the Waking Hall at the end of the south road
    { src: "/game/buildings/waking_hall.png", ...foot(28, 33.4), label: "Waking Hall, where farmhands wake", tag: "Waking Hall" },
    npc("tock", 31, 33.6, "Tock"),
    // south-east: a little garden, then Loam Brook turning the Old Mill's wheel
    { src: "/game/props/well.png", ...foot(36.5, 28.4) },
    ...many("/game/props/town/bench.png", [[34.2, 30.6]]),
    ...many("/game/props/town/planter.png", [[38.8, 30.8], [33.2, 26.4]]),
    ...many("/game/props/bush_berry.png", [[39.4, 26.2], [35, 32.6]]),
    { src: `/game/buildings/old_mill/${MILL[mill]}.png`, ...foot(49.8, 33.6), label: `The Old Mill: ${mill === 4 ? "restored" : millOpen ? `${mill} of 4 bundles done` : "waiting for the Barn"}`, tag: "The Old Mill", href: "/restoration" },
    // trees inside the town so every lot reads as a garden, not a lawn
    ...many("/game/props/extra/tree.png", [[22.6, 10.6], [33.4, 10.6], [20.8, 9.6], [36.6, 9.8], [25.8, 26.2], [31.6, 25.8], [39.8, 33.4], [3.8, 21.8], [17.8, 21.6], [36.8, 24.6]]),
    ...many("/game/props/bush.png", [[19.6, 22.6], [24.6, 24.6], [40.8, 28.6], [3.4, 13.2], [33, 33.6]]),
    ...many("/game/props/flowers_yellow.png", [[16.4, 22.2], [37.8, 27.2], [24.2, 29.6], [44.8, 14.6]]),
    ...many("/game/props/flowers_pink.png", [[19, 12.6], [36, 31.6], [3.2, 24.4], [31.8, 29.4]]),
    ...many("/game/props/grass_tuft.png", [[15.4, 19.8], [26, 28.6], [40, 21.6], [7.4, 21.4], [52.2, 25.6]]),
    // the meadow between the garden and the brook: an orchard corner and a picnic spot
    ...many("/game/props/extra/tree.png", [[41.6, 25.4], [42.4, 30.2], [38.4, 33.2], [52.8, 27.8], [48, 24.6]]),
    ...many("/game/props/bush.png", [[40.4, 32.6], [52.4, 23.6], [47, 27.4]]),
    ...many("/game/props/flowers_yellow.png", [[39.2, 29], [50.2, 26.2], [35.2, 25.4]]),
    ...many("/game/props/flowers_pink.png", [[41, 27.6], [48.8, 28.8], [37.6, 32.8]]),
    { src: "/game/decor/table.png", ...foot(50.6, 25.4) },
    { src: "/game/decor/chair.png", ...foot(49.6, 25.6) },
    { src: "/game/props/barrel.png", ...foot(53, 21.6) },
    ...many("/game/decor/crate.png", [[35.6, 22.2], [42.2, 22.4]]),
    ...many("/game/decor/lantern.png", [[26, 31.8], [30, 31.8]]),
  ];

  // Sunfield's beds: every crop the Farmers grow, at a stage of the day
  const crops = ["wheat", "berry", "cotton", "carrot", "sunflower"];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 6; c++) {
    sprites.push({ src: `/game/slots/farmer_miner/${crops[(r + c) % crops.length]}_${1 + ((r * 6 + c) % 4)}.png`, ...foot(5.6 + c * 1.45, 26.6 + r * 1.6) });
  }

  if (barn === 4) sprites.push(npc("quartermaster", 26.2, 31.6, "The Quartermaster"));
  if (millOpen) sprites.push(npc("hollis", 42.4, 33.6, "Hollis the Miller", "east"));
  if (festival) {
    sprites.push(npc("juniper", 30.6, 15, "Juniper, announcing the festival"));
    sprites.push(...many("/game/decor/festival_bunting.png", [[24, 12.4], [28, 22.9], [32, 12.4]]));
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
    corners: cornersWith(cols, rows, [{ x: 4, y: 25, w: 10, h: 7 }]),
    layers: [
      // dirt paths out to the fields, the quarry and the woods
      { tileset: "grass_dirt", corners: cornersWith(cols, rows, [{ x: 8, y: 19, w: 2, h: 6 }, { x: 10, y: 10, w: 2, h: 7 }, { x: 50, y: 12, w: 2, h: 5 }]) },
      // the brick avenue and the south road, curbs on both sides
      { tileset: "grass_road", corners: cornersWith(cols, rows, [{ x: 2, y: 17, w: 52, h: 2 }, { x: 27, y: 22, w: 2, h: 10 }]) },
      { tileset: "grass_plaza", corners: cornersWith(cols, rows, [{ x: 21, y: 11, w: 14, h: 12 }]) },
      { tileset: "grass_quarry", corners: cornersWith(cols, rows, [{ x: 2, y: 2, w: 15, h: 8 }]) },
      { tileset: "grass_forest", corners: cornersWith(cols, rows, [{ x: 40, y: 2, w: 14, h: 10 }]) },
      { tileset: "grass_water", corners: cornersWith(cols, rows, [{ x: 44, y: 20, w: 2, h: 16 }]) }, // Loam Brook
      // the grove that closes the valley in, and two stands of it inside
      { tileset: "grass_grove", skip: "0000", corners: cornersWith(cols, rows, [
        { x: 0, y: 0, w: 56, h: 1 }, { x: 0, y: 34, w: 56, h: 2 }, { x: 0, y: 0, w: 1, h: 36 }, { x: 54, y: 0, w: 2, h: 36 },
        { x: 18, y: 2, w: 3, h: 3 }, { x: 35, y: 2, w: 4, h: 3 },
      ], 1) },
    ],
    sprites,
  };
}
