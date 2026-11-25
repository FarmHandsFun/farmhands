// Turns a SceneSpec into PixiJS display objects. Shared by WorldScene (a framed still) and ValleyMap (a map
// with a camera): terrain from Wang corners, extra terrains layered on top, sprites sorted by their feet.
import type { Application, AnimatedSprite, Container, Sprite, Texture } from "pixi.js";
import type { SceneSpec, SpriteSpec } from "./scene";
import { TILE } from "./scene";

type Pixi = typeof import("pixi.js");
type Wang = Record<string, Record<string, [number, number]>>;

let wangIndex: Promise<Wang> | undefined;
const wang = () => (wangIndex ??= fetch("/game/tiles/wang.json").then((r) => r.json() as Promise<Wang>));

export interface World {
  root: Container;
  moving: AnimatedSprite[];
  /** sprites a pointer can open, with what they open */
  hotspots: { sprite: Sprite; spec: SpriteSpec }[];
}

export async function buildWorld(PIXI: Pixi, app: Application, scene: SceneSpec): Promise<World> {
  const terrains = [{ tileset: scene.tileset, corners: scene.corners }, ...(scene.layers ?? [])];
  const urls = new Set<string>(terrains.map((t) => `/game/tiles/${t.tileset}.png`));
  for (const s of scene.sprites) for (const u of Array.isArray(s.src) ? s.src : [s.src]) urls.add(u);
  const [loaded, index] = await Promise.all([PIXI.Assets.load([...urls]), wang()]);
  for (const t of Object.values(loaded) as Texture[]) t.source.scaleMode = "nearest";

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
        if (i > 0 && key === "1111") continue;
        const [fx, fy] = set[key] ?? set["1111"]!;
        const tile = new PIXI.Sprite(new PIXI.Texture({ source: sheet, frame: new PIXI.Rectangle(fx, fy, TILE, TILE) }));
        tile.position.set(x * TILE, y * TILE);
        ground.addChild(tile);
      }
    }
    root.addChild(ground);
  });

  const moving: AnimatedSprite[] = [];
  const hotspots: World["hotspots"] = [];
  for (const s of [...scene.sprites].sort((a, b) => a.y - b.y)) {
    const list = (Array.isArray(s.src) ? s.src : [s.src]).map((u) => loaded[u] as Texture);
    const sprite = list.length > 1 ? new PIXI.AnimatedSprite(list) : new PIXI.Sprite(list[0]);
    sprite.anchor.set(...(s.anchor ?? [0.5, 1]));
    sprite.position.set(Math.round(s.x), Math.round(s.y));
    if (s.flipX) sprite.scale.x = -1;
    if (sprite instanceof PIXI.AnimatedSprite) {
      sprite.animationSpeed = (s.fps ?? 8) / 60;
      moving.push(sprite);
    }
    if (s.href) hotspots.push({ sprite, spec: s });
    root.addChild(sprite);
  }
  app.stage.addChild(root);
  return { root, moving, hotspots };
}
