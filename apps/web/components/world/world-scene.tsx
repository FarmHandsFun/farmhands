"use client";

import { useEffect, useRef, useState } from "react";
import type { SceneSpec } from "./scene";
import { buildWorld } from "./render";
import { TILE } from "./scene";
import styles from "./world-scene.module.css";

/** Draws a scene with PixiJS at the smallest whole-number scale that fills its frame, cropping the edges, so
 *  pixel art never blurs and never sits small in an empty box. */
/** `controls={false}` drops the pause button where a page decided against it (the landing's snapshots); the
 *  scene still starts still under reduced motion. */
export function WorldScene({ scene, label, maxScale = 4, controls = true }: { scene: SceneSpec; label: string; maxScale?: number; controls?: boolean }) {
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
      const world = await buildWorld(PIXI, app, scene);
      if (destroyed) return;
      moving.current = world.moving;
      if (playingRef.current) for (const m of world.moving) m.play();
    })();
    return () => {
      destroyed = true;
      app?.destroy(true, { children: true });
    };
  }, [scene, scale, w, h]);

  return (
    <div className={styles.frame}>
      <div ref={host} className={styles.host} style={{ aspectRatio: `${w} / ${h}` }} role="img" aria-label={label} />
      {playing === null || !controls ? null : (
        <button type="button" className={`label ${styles.toggle}`} onClick={() => setPlaying(!playing)}>
          {playing ? "Pause animation" : "Play animation"}
        </button>
      )}
    </div>
  );
}
