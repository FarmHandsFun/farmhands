// A scene is plain data: a terrain of Wang corners and a list of sprites in art pixels. Pages build scenes from
// chain data; WorldScene draws them. Keeping it data makes the same scene testable and reusable (farm, valley).

export interface SpriteSpec {
  src: string | string[]; // one image, or the frames of an animation
  x: number; // art pixels, the sprite's anchor point (bottom centre by default)
  y: number;
  fps?: number;
  anchor?: [number, number];
  label?: string; // shown on hover/focus, read by screen readers
  href?: string;
  flipX?: boolean;
  /** "cast" (buildings, trees, props: a slanted silhouette), "blob" (people: a soft ellipse at the feet) or
   *  "none" (things lying flat: crops, paths, rugs). Left out, it follows the art's folder. */
  shadow?: "cast" | "blob" | "none";
  /** a name painted in the world above the sprite (places, NPCs) */
  tag?: string;
  /** paint the tag on the sprite's face (a signboard's plank) instead of on a plate above it */
  tagOn?: boolean;
  /** art px above the feet where the tag sits, for art whose top is mostly empty (an unbuilt site) */
  tagAt?: number;
}

export interface SceneSpec {
  cols: number; // tiles of 32 art px
  rows: number;
  tileset: string; // a Wang set in public/game/tiles (e.g. "grass_soil")
  /** (rows + 1) × (cols + 1) corner values: 1 = the set's upper terrain (grass), 0 = lower (soil, water, ...) */
  corners: number[][];
  /** more terrains over the base, each with its own corners (cobble squares, brooks, quarries) */
  layers?: { tileset: string; corners: number[][]; skip?: string }[]; // skip: the corner key left undrawn (the grass), "1111" by default
  sprites: SpriteSpec[];
  background?: string;
}

export const TILE = 32;

/** All-grass corners with rectangular patches of the lower terrain (soil beds, paths, ponds). `fill` swaps the two
 *  for sets whose grass is the lower terrain: the patches become the upper one (groves) on a grass ground. */
export function cornersWith(cols: number, rows: number, patches: { x: number; y: number; w: number; h: number }[], fill: 0 | 1 = 0): number[][] {
  const c = Array.from({ length: rows + 1 }, () => Array.from({ length: cols + 1 }, () => 1 - fill));
  for (const p of patches) {
    for (let y = p.y; y <= p.y + p.h; y++) for (let x = p.x; x <= p.x + p.w; x++) if (c[y]?.[x] !== undefined) c[y]![x] = fill;
  }
  return c;
}

/** The frames of a character animation: /game/chars/<who>/anim/<kind>/<dir>/frame_000.png … */
export const frames = (who: string, kind: "idle" | "work", dir: "south" | "east" | "north" | "west", count: number) =>
  Array.from({ length: count }, (_, i) => `/game/chars/${who}/anim/${kind}/${dir}/frame_${String(i).padStart(3, "0")}.png`);
