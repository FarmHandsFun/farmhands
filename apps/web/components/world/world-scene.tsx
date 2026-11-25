"use client";

import { useEffect, useRef, useState } from "react";
import type { SceneSpec } from "./scene";
import { TILE } from "./scene";
import styles from "./world-scene.module.css";

/** Draws a scene with PixiJS at the smallest whole-number scale that fills its frame, cropping the edges, so
 *  pixel art never blurs and never sits small in an empty box. */
export function WorldScene({ scene, label, maxScale = 4 }: { scene: SceneSpec; label: string; maxScale?: number }) {
  const host = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  // null until mounted: reduced motion starts still, everyone can pause or play (WCAG 2.2.2)
  const [playing, setPlaying] = useState<boolean | null>(null);
  const moving = useRef<import("pixi.js").AnimatedSprite[]>([]);
  const playingRef = useRef(false);
  playingRef.current = !!playing;

  useEffect(() => setPlaying(!window.matchMedia("(prefers-reduced-motion: reduce)").matches), []);
  useEffect(() => {
    for (const s of moving.current) if (playing) s.play(); else s.stop();
  }, [playing]);
  const w = scene.cols * TILE, h = scene.rows * TILE;

  // the scale follows the frame's width: 2x on phones, up to maxScale on wide screens
  useEffect(() => {
    const el = host.current!;
    const fit = () => setScale(Math.max(1, Math.min(maxScale, Math.ceil(el.clientWidth / w))));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [w, maxScale]);

  useEffect(() => {
    if (!scale) return;
    let destroyed = false;
    let app: import("pixi.js").Application | undefined;
    (async () => {
      const PIXI = await import("pixi.js");
      app = new PIXI.Application();
      await app.init({ width: w * scale, height: h * scale, background: scene.background ?? "#457a3c", antialias: false, roundPixels: true, resolution: 1 });
      if (destroyed) return app.destroy(true);
      host.current!.replaceChildren(app.canvas);
      app.canvas.setAttribute("aria-hidden", "true");
      app.stage.scale.set(scale);

      const urls = new Set<string>([`/game/tiles/${scene.tileset}.png`]);
      for (const s of scene.sprites) for (const u of Array.isArray(s.src) ? s.src : [s.src]) urls.add(u);
      const loaded = await PIXI.Assets.load([...urls]);
      for (const t of Object.values(loaded) as import("pixi.js").Texture[]) t.source.scaleMode = "nearest";
      const wang: Record<string, Record<string, [number, number]>> = await (await fetch("/game/tiles/wang.json")).json();
      if (destroyed) return;

      // terrain: each tile picks its Wang variant from its four corners
      const sheet = (loaded[`/game/tiles/${scene.tileset}.png`] as import("pixi.js").Texture).source;
      const set = wang[scene.tileset]!;
      const ground = new PIXI.Container();
      for (let y = 0; y < scene.rows; y++) {
        for (let x = 0; x < scene.cols; x++) {
          const c = scene.corners;
          const key = `${c[y]![x]}${c[y]![x + 1]}${c[y + 1]![x]}${c[y + 1]![x + 1]}`;
          const [fx, fy] = set[key] ?? set["1111"]!;
          const tile = new PIXI.Sprite(new PIXI.Texture({ source: sheet, frame: new PIXI.Rectangle(fx, fy, TILE, TILE) }));
          tile.position.set(x * TILE, y * TILE);
          ground.addChild(tile);
        }
      }
      app.stage.addChild(ground);

      moving.current = [];
      // sprites, drawn back to front by their feet so nearer things cover farther ones
      for (const s of [...scene.sprites].sort((a, b) => a.y - b.y)) {
        const list = (Array.isArray(s.src) ? s.src : [s.src]).map((u) => loaded[u] as import("pixi.js").Texture);
        const sprite = list.length > 1 ? new PIXI.AnimatedSprite(list) : new PIXI.Sprite(list[0]);
        sprite.anchor.set(...(s.anchor ?? [0.5, 1]));
        sprite.position.set(Math.round(s.x), Math.round(s.y));
        if (s.flipX) sprite.scale.x = -1;
        if (sprite instanceof PIXI.AnimatedSprite) {
          sprite.animationSpeed = (s.fps ?? 8) / 60;
          moving.current.push(sprite);
          if (playingRef.current) sprite.play();
        }
        app.stage.addChild(sprite);
      }
    })();
    return () => {
      destroyed = true;
      app?.destroy(true, { children: true });
    };
  }, [scene, scale, w, h]);

  return (
    <div className={styles.frame}>
      <div ref={host} className={styles.host} style={{ aspectRatio: `${w} / ${h}` }} role="img" aria-label={label} />
      {playing === null ? null : (
        <button type="button" className={`label ${styles.toggle}`} onClick={() => setPlaying(!playing)}>
          {playing ? "Pause animation" : "Play animation"}
        </button>
      )}
    </div>
  );
}
