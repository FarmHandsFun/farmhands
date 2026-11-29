// Turns a SceneSpec into PixiJS display objects. Shared by WorldScene (a framed still) and ValleyMap (a map
// with a camera): terrain from Wang corners, extra terrains layered on top, sprites sorted by their feet.
import type { Application, AnimatedSprite, Container, Sprite, Texture } from "pixi.js";
import type { SceneSpec, SpriteSpec } from "./scene";
import { TILE } from "./scene";

type Pixi = typeof import("pixi.js");
type Wang = Record<string, Record<string, [number, number]> & { "*"?: [number[], number, number][] }>;

/** A wall set's vertex state: 1 upper, 2 the wall's foot (lower, right under upper), 0 lower. Edges repeat. */
function vertexState(c: number[][], x: number, y: number): number {
  const at = (vx: number, vy: number) => c[Math.max(0, Math.min(c.length - 1, vy))]![Math.max(0, Math.min(c[0]!.length - 1, vx))]!;
  if (at(x, y) === 1) return 1;
  return y > 0 && at(x, y - 1) === 1 ? 2 : 0;
}

/** The sheet position of the tile whose 4x4 vertex pattern matches the neighbourhood of tile (x, y). */
function patternTile(set: [number[], number, number][], c: number[][], x: number, y: number): [number, number] | null {
  const around = Array.from({ length: 16 }, (_, i) => vertexState(c, x - 1 + (i % 4), y - 1 + Math.floor(i / 4)));
  const hit = set.find(([p]) => p.every((v, i) => v === 255 || v === around[i]));
  return hit ? [hit[1], hit[2]] : null;
}

let wangIndex: Promise<Wang> | undefined;
const wang = () => (wangIndex ??= fetch("/game/tiles/wang.json").then((r) => r.json() as Promise<Wang>));

export interface World {
  root: Container;
  moving: AnimatedSprite[];
  /** sprites a pointer can open, with what they open */
  hotspots: { sprite: Sprite; spec: SpriteSpec }[];
}

const DARK = 0x1e1a24;
// paving laid in a pattern must not be mirrored (a mirrored cobble tile meets its twin as a diamond); the
// irregular flagstones of the square may be
const PAVED = new Set(["grass_cobble", "grass_road"]);

// A farmhand's cloth is one four-tone ramp; each Keeper's farmhand gets its own, so a crowd is not a row of twins.
// The overalls (the profession's colour) are never touched. Every tone is from the Farmhands palette.
const CREAM = [0xf7f0dc, 0xe9dcc0, 0xcbc3ae, 0xa89f8a];
export const FABRICS = [
  CREAM,
  [0xfbf7ef, 0xf4e2a1, 0xe8c872, 0xc9a26b], // oat
  [0xfbf7ef, 0xd8dde6, 0xc4bfc2, 0x98939a], // linen grey
  [0xe9dcc0, 0xc9a26b, 0xa3784c, 0x7d5838], // tan
]; // faces stay warm or neutral: a cool cloth reads as sickly on a doll's face
const recolored = new Map<string, Texture>();

/** The same frame sewn from another cloth, swapped pixel by pixel on a canvas so it stays crisp. Cached. */
function cloth(PIXI: Pixi, url: string, tex: Texture, fabric: number): Texture {
  const key = `${url}#${fabric}`;
  const hit = recolored.get(key);
  if (hit) return hit;
  const canvas = document.createElement("canvas");
  canvas.width = tex.width;
  canvas.height = tex.height;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(tex.source.resource as CanvasImageSource, 0, 0);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const to = FABRICS[fabric]!;
  for (let i = 0; i < img.data.length; i += 4) {
    const rgb = (img.data[i]! << 16) | (img.data[i + 1]! << 8) | img.data[i + 2]!;
    const k = CREAM.indexOf(rgb);
    if (k < 0) continue;
    img.data[i] = to[k]! >> 16;
    img.data[i + 1] = (to[k]! >> 8) & 0xff;
    img.data[i + 2] = to[k]! & 0xff;
  }
  ctx.putImageData(img, 0, 0);
  const out = PIXI.Texture.from(canvas);
  out.source.scaleMode = "nearest";
  recolored.set(key, out);
  return out;
}

/** next/font hashes the family name; the real one lives in the CSS variable the layout sets. */
const miniFont = () =>
  `${getComputedStyle(document.documentElement).getPropertyValue("--font-kenney-mini").trim() || "monospace"}, monospace`;

/** Flat things cast no shadow, people a blob, everything standing a slanted one. */
function shadowOf(src: string): "cast" | "blob" | "none" {
  if (src.includes("/chars/")) return "blob";
  if (/\/slots\/|\/decals\/|grass_tuft|flowers_|brick_path|caravan_rug|leaf_pile|mushroom_ring/.test(src)) return "none";
  return "cast";
}

/** A name in the world: Kenney Mini on a small dark plate, the way a painted sign reads from across the square. */
function nameTag(PIXI: Pixi, text: string, x: number, y: number) {
  const label = new PIXI.Text({ text, style: { fontFamily: miniFont(), fontSize: 8, fill: 0xf7f0dc }, resolution: 4 });
  label.anchor.set(0.5, 1);
  const pad = 3;
  const plate = new PIXI.Graphics()
    .rect(-Math.ceil(label.width / 2) - pad, -label.height - pad, Math.ceil(label.width) + pad * 2, label.height + pad * 2 - 2)
    .fill({ color: DARK, alpha: 0.78 });
  const tag = new PIXI.Container();
  tag.addChild(plate, label);
  tag.position.set(x, y);
  return tag;
}

/** Words painted on a plank: dark ink, centred, split onto two lines when one would run off the board. */
function signText(PIXI: Pixi, text: string, x: number, y: number, width: number) {
  const words = text.split(" ");
  const half = Math.ceil(words.length / 2);
  const lines = text.length > 12 && words.length > 1 ? `${words.slice(0, half).join(" ")}\n${words.slice(half).join(" ")}` : text;
  const t = new PIXI.Text({ text: lines, style: { fontFamily: miniFont(), fontSize: 8, fill: DARK, align: "center", lineHeight: 9, wordWrapWidth: width }, resolution: 4 });
  t.anchor.set(0.5, 0.5);
  t.position.set(x, y);
  return t;
}

export async function buildWorld(PIXI: Pixi, app: Application, scene: SceneSpec): Promise<World> {
  const terrains: { tileset: string; corners: number[][]; skip?: string }[] = [{ tileset: scene.tileset, corners: scene.corners }, ...(scene.layers ?? [])];
  const urls = new Set<string>(terrains.map((t) => `/game/tiles/${t.tileset}.png`));
  for (const s of scene.sprites) for (const u of Array.isArray(s.src) ? s.src : [s.src]) urls.add(u);
  // one missing picture leaves a gap, never an empty world
  const [settled, index] = await Promise.all([
    Promise.all([...urls].map((u) => PIXI.Assets.load<Texture>(u).then((t) => [u, t] as const, () => (console.warn(`missing art: ${u}`), [u, null] as const)))),
    wang(),
    document.fonts.ready,
  ]);
  const loaded: Record<string, Texture> = {};
  for (const [u, t] of settled) if (t) { t.source.scaleMode = "nearest"; loaded[u] = t; }

  const root = new PIXI.Container();
  // terrain: each tile picks its Wang variant from its four corners; a layer only draws where its own terrain shows
  terrains.forEach((t, i) => {
    const sheet = (loaded[`/game/tiles/${t.tileset}.png`] as Texture).source;
    const set = index[t.tileset]!;
    const ground = new PIXI.Container();
    for (let y = 0; y < scene.rows; y++) {
      for (let x = 0; x < scene.cols; x++) {
        const c = t.corners;
        const key = `${c[y]![x]}${c[y]![x + 1]}${c[y + 1]![x]}${c[y + 1]![x + 1]}`;
        // a wall's foot hangs one row below its upper corners, so a grass-key tile under a wall still draws
        const wallFoot = !!set["*"] && y > 0 && (c[y - 1]![x] === 1 || c[y - 1]![x + 1] === 1);
        if (i > 0 && key === (t.skip ?? "1111") && !wallFoot) continue;
        const pos = set["*"] ? patternTile(set["*"], c, x, y) : set[key] ?? set["1111"];
        if (!pos) continue;
        const [fx, fy] = pos;
        const tile = new PIXI.Sprite(new PIXI.Texture({ source: sheet, frame: new PIXI.Rectangle(fx, fy, TILE, TILE) }));
        tile.position.set(x * TILE, y * TILE);
        // a tile of one terrain all over is mirrored on a hash of its place, so a field of grass never repeats
        // (only natural ground: paving has seams that must meet)
        if (!set["*"] && !PAVED.has(t.tileset) && /^(0000|1111)$/.test(key) && ((x * 73856093) ^ (y * 19349663)) & 1) {
          tile.scale.x = -1;
          tile.x += TILE;
        }
        ground.addChild(tile);
      }
    }
    root.addChild(ground);
  });

  const groundLayer = new PIXI.Container();
  root.addChild(groundLayer);
  // shadows share one layer drawn at one alpha, so where two overlap the ground is not darkened twice
  const shadows = new PIXI.Container();
  shadows.filters = [new PIXI.AlphaFilter({ alpha: 0.32 })];
  root.addChild(shadows);
  const things = new PIXI.Container();
  root.addChild(things);
  const tags = new PIXI.Container();
  root.addChild(tags);

  const moving: AnimatedSprite[] = [];
  const hotspots: World["hotspots"] = [];
  for (const s of [...scene.sprites].sort((a, b) => a.y - b.y)) {
    const urls = Array.isArray(s.src) ? s.src : [s.src];
    if (urls.some((u) => !loaded[u])) continue;
    const list = urls.map((u) => (s.fabric ? cloth(PIXI, u, loaded[u] as Texture, s.fabric) : (loaded[u] as Texture)));
    const sprite = list.length > 1 ? new PIXI.AnimatedSprite(list) : new PIXI.Sprite(list[0]);
    sprite.anchor.set(...(s.anchor ?? [0.5, 1]));
    sprite.position.set(Math.round(s.x), Math.round(s.y));
    if (s.flipX) sprite.scale.x = -1;
    if (sprite instanceof PIXI.AnimatedSprite) {
      sprite.animationSpeed = (s.fps ?? 8) / 60;
      moving.push(sprite);
    }
    if (s.href) hotspots.push({ sprite, spec: s });
    if (s.ground) {
      groundLayer.addChild(sprite);
      continue;
    }
    things.addChild(sprite);

    const kind = s.shadow ?? shadowOf(Array.isArray(s.src) ? s.src[0]! : s.src);
    if (kind === "blob") {
      const w = Math.max(10, Math.round(list[0]!.width * 0.42));
      shadows.addChild(new PIXI.Graphics().ellipse(Math.round(s.x), Math.round(s.y) - 2, w / 2, Math.max(3, w / 5)).fill(DARK));
    } else if (kind === "cast") {
      // light from the front left: the silhouette falls back and to the right, squashed to half its height
      const sh = new PIXI.Sprite(list[0]);
      sh.anchor.set(0.5, 1);
      sh.tint = DARK;
      sh.position.set(Math.round(s.x), Math.round(s.y) - 1);
      sh.scale.set(s.flipX ? -1 : 1, 0.5);
      sh.skew.x = -0.8;
      shadows.addChild(sh);
    }
    if (s.tag && s.tagOn) tags.addChild(signText(PIXI, s.tag, Math.round(s.x), Math.round(s.y - list[0]!.height * 0.62), list[0]!.width * 0.78));
    else if (s.tag) tags.addChild(nameTag(PIXI, s.tag, Math.round(s.x), Math.round(s.y - (s.tagAt ?? list[0]!.height * (s.anchor?.[1] ?? 1))) - 3));
  }
  app.stage.addChild(root);
  return { root, moving, hotspots };
}
