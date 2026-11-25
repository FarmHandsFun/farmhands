// Loamwick Valley, drawn from the chain: the Grand Barn and the Old Mill at their real restoration stage, the
// NPCs who are actually in town (Juniper only during an event, the Quartermaster only once the Barn stands,
// Hollis only once the Mill is open), and the farmhands who just did something, working in their own zone.
import type { Projects, ValleyActivity } from "../../lib/api";
import type { Valley } from "../../lib/valley";
import { cornersWith, frames, type SceneSpec, type SpriteSpec, TILE } from "./scene";

export const VALLEY = { cols: 48, rows: 30 };

/** A sprite's feet at a point given in tiles (x: the centre line, y: the bottom edge). */
const foot = (x: number, y: number) => ({ x: x * TILE, y: y * TILE });
const npc = (key: string, x: number, y: number, label: string, dir = "south"): SpriteSpec =>
  ({ src: `/game/chars/npc_${key}/${dir}.png`, ...foot(x, y), label });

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
  1: [[1.5, 21, "east"], [5.5, 23, "west"], [1.5, 25, "east"], [5.5, 27, "west"]],
  2: [[2.5, 5, "east"], [9.5, 4, "west"], [5.5, 8, "east"], [10.5, 7.5, "west"]],
  3: [[38.5, 6, "east"], [45.5, 6.5, "west"], [41, 9, "east"], [47, 9, "west"]],
};
const IDLE_SPOTS: [number, number][] = [[22, 16], [27.5, 13], [25, 17.5], [19, 16.5]];

export function valleyScene(v: Valley, projects: Projects, recent: ValleyActivity[], now = Date.now() / 1000): SceneSpec {
  const { cols, rows } = VALLEY;
  const barn = stageOf(projects, 0), mill = stageOf(projects, 1);
  const millOpen = projects.activeProject >= 1 || mill > 0;
  const festival = v.event !== null && Number(v.event.startsAt) <= now && now < Number(v.event.endsAt);

  const sprites: SpriteSpec[] = [
    // Town Square: the Ledger Hall, the Notice Board and the Mayor who keeps both
    { src: "/game/buildings/ledger_hall.png", ...foot(24, 10.25), label: "Ledger Hall: the Chronicle and the Mayor's decrees", href: "/chronicle" },
    { src: "/game/buildings/notice_board.png", ...foot(20, 13.5), label: "Notice Board", href: "/board" },
    npc("mayor_bramble", 21.4, 13.7, "Mayor Bramble"),
    { src: "/game/buildings/bakery.png", ...foot(14, 13), label: "Hesper's bakery" },
    npc("hesper", 16.2, 14.2, "Hesper, the baker", "south-west"),
    { src: "/game/props/lamp_post.png", ...foot(17.6, 11.2) },
    { src: "/game/props/lamp_post.png", ...foot(30.4, 11.2) },
    { src: "/game/props/lamp_post.png", ...foot(17.6, 18) },
    { src: "/game/props/well.png", ...foot(27.5, 16.5) },
    // the Workshop and Market Row along the east street
    { src: "/game/buildings/workshop.png", ...foot(34, 11.5), label: "The Workshop" },
    npc("dorrit", 36.6, 12.4, "Dorrit Coalhand, the smith"),
    ...[34.5, 38, 41.5, 45].map((x) => ({ src: "/game/buildings/market_stall.png", ...foot(x, 14.2), label: "Market Row", href: "/market" })),
    { src: "/game/buildings/pim_cart.png", ...foot(40, 17.4), label: "Pim's cart" },
    npc("pim", 42, 17.3, "Pim, the peddler", "west"),
    // the Archive under the quarry, the Waking Hall south of the square
    { src: "/game/buildings/archive.png", ...foot(6, 16.5), label: "The Archive" },
    npc("lumen", 8.6, 17.2, "Archivist Lumen"),
    { src: "/game/buildings/waking_hall.png", ...foot(24, 27.2), label: "Waking Hall, where farmhands wake" },
    npc("tock", 26.6, 27.6, "Tock"),
    // the Restoration: the Grand Barn by Sunfield, the Old Mill on Loam Brook
    { src: `/game/buildings/grand_barn/${BARN[barn]}.png`, ...foot(13.5, 28.6), label: `Grand Barn: ${barn === 4 ? "restored" : `${barn} of 4 bundles done`}`, href: "/restoration" },
    { src: `/game/buildings/old_mill/${MILL[mill]}.png`, ...foot(41.5, 28.4), label: `The Old Mill: ${mill === 4 ? "restored" : millOpen ? `${mill} of 4 bundles done` : "waiting for the Barn"}`, href: "/restoration" },
    // Whisperwood's keepers, the quarry's stone, the woods' stands
    npc("wren", 43.5, 4.6, "Wren Tallpine, the carpenter"),
    npc("sage_mallow", 46.3, 3.4, "Sage Mallow, the herbalist", "south-west"),
    ...([[3.5, 3, "stone"], [6, 4.5, "coal"], [8.5, 3, "copper"], [4, 7, "clay"], [7.5, 7.5, "iron"]] as const)
      .map(([x, y, ore]) => ({ src: `/game/slots/farmer_miner/${ore}_full.png`, ...foot(x, y) })),
    { src: "/game/props/boulder.png", ...foot(1.5, 2.4) },
    { src: "/game/props/rocks.png", ...foot(10.5, 2.2) },
    ...([[39.5, 3.6], [42.5, 2.4], [46.5, 6.2], [40.5, 8.6], [44.5, 9]] as const)
      .map(([x, y]) => ({ src: "/game/props/extra/tree.png", ...foot(x, y) })),
    ...([[39.6, 5.8, "wood_grown"], [44.6, 6.4, "resin_grown"], [42, 7, "herb_grown"], [46.4, 8.4, "mushroom_grown"]] as const)
      .map(([x, y, s]) => ({ src: `/game/slots/woodcutter/${s}.png`, ...foot(x, y) })),
    // the rest of the valley, so it reads as one place
    ...([[29.5, 24], [31.5, 21], [19, 4], [13.5, 3.5], [30.5, 3.5], [20, 24], [0.5, 15]] as const)
      .map(([x, y]) => ({ src: "/game/props/extra/tree.png", ...foot(x, y) })),
    { src: "/game/props/signpost.png", ...foot(22.4, 19.4) },
    { src: "/game/props/haystack.png", ...foot(7.6, 19.4) },
    { src: "/game/decor/scarecrow.png", ...foot(4, 20.2) },
    { src: "/game/props/bush_berry.png", ...foot(28.5, 20.5) },
    { src: "/game/props/flowers_yellow.png", ...foot(17.5, 21) },
    { src: "/game/props/flowers_pink.png", ...foot(30.5, 9.5) },
    { src: "/game/props/mushroom_ring.png", ...foot(36.5, 3) },
    { src: "/game/props/grass_tuft.png", ...foot(12.5, 17.5) },
  ];

  // Sunfield's beds: every crop the Farmers grow, at a stage of the day
  const crops = ["wheat", "berry", "cotton", "carrot", "sunflower"];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) {
    sprites.push({ src: `/game/slots/farmer_miner/${crops[(r + c) % crops.length]}_${1 + ((r * 3 + c) % 4)}.png`, ...foot(2.5 + c * 1.5, 21 + r * 2) });
  }

  if (barn === 4) sprites.push(npc("quartermaster", 18.6, 27.6, "The Quartermaster"));
  if (millOpen) sprites.push(npc("hollis", 36.6, 27.6, "Hollis the Miller", "east"));
  if (festival) {
    sprites.push(npc("juniper", 26, 14.4, "Juniper, announcing the festival"));
    for (const x of [19, 23, 27]) sprites.push({ src: "/game/decor/festival_bunting.png", ...foot(x, 18.6) });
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
      sprites.push({ src: frames(who, "work", dir, 9), fps: 10, ...foot(x, y), label: `${a.name}, working ${ZONE[a.profession] ?? "the valley"}`, href: `/farm/${handle}` });
    } else if (idle < IDLE_SPOTS.length) {
      const [x, y] = IDLE_SPOTS[idle++]!;
      sprites.push({ src: frames(who, "idle", "south", 5), fps: 6, ...foot(x, y), label: `${a.name}, in Town Square`, href: `/farm/${handle}` });
    }
  }

  return {
    cols, rows, tileset: "grass_soil",
    corners: cornersWith(cols, rows, [{ x: 1, y: 19, w: 6, h: 9 }]),
    layers: [
      { tileset: "grass_cobble", corners: cornersWith(cols, rows, [{ x: 17, y: 10, w: 14, h: 8 }, { x: 31, y: 14, w: 16, h: 4 }, { x: 23, y: 18, w: 2, h: 3 }]) },
      { tileset: "grass_quarry", corners: cornersWith(cols, rows, [{ x: 1, y: 1, w: 10, h: 7 }]) },
      { tileset: "grass_forest", corners: cornersWith(cols, rows, [{ x: 37, y: 1, w: 10, h: 9 }]) },
      { tileset: "grass_water", corners: cornersWith(cols, rows, [{ x: 38, y: 20, w: 2, h: 10 }]) }, // Loam Brook, turning the Mill's wheel
    ],
    sprites,
  };
}
