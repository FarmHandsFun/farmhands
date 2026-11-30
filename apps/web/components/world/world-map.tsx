"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { buildWorld } from "./render";
import type { SceneSpec } from "./scene";
import { TILE } from "./scene";
import styles from "./world-map.module.css";

const ELASTIC = 0.2; // how far past the edge a drag may pull, as a share of the overshoot
const STEPS = 3; // zoom levels above the one that fills the frame
const TAP = 6; // CSS px a pointer may travel and still count as a tap

/** A world (the valley, a farm) as a full-screen map with a camera (the HUD rides on top as children): drag to look around, wheel or pinch to zoom in whole steps (pixel art stays
 *  crisp), arrow keys and the buttons do the same without a pointer. Places with a page open on tap. */
export function WorldMap({ scene, label, focus, children }: { scene: SceneSpec; label: string; focus: [number, number]; children?: React.ReactNode }) {
  const router = useRouter();
  const host = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState<boolean | null>(null);
  const [zoom, setZoom] = useState({ level: 0, of: 0 });
  const [tip, setTip] = useState<{ text: string; left: number; top: number } | null>(null);
  const playingRef = useRef(false);
  playingRef.current = !!playing;
  // the camera outlives a rebuild: live data re-renders the scene every 30 s, the viewer's place must not jump
  const saved = useRef<{ x: number; y: number; z: number } | null>(null);
  const sceneKey = useMemo(() => JSON.stringify(scene), [scene]);
  const [fx, fy] = focus;
  const controls = useRef<{ zoomBy: (d: number) => void; pan: (dx: number, dy: number) => void; reset: () => void; play: (on: boolean) => void } | null>(null);

  useEffect(() => setPlaying(!window.matchMedia("(prefers-reduced-motion: reduce)").matches), []);
  useEffect(() => controls.current?.play(!!playing), [playing]);

  useEffect(() => {
    const el = host.current!;
    const W = scene.cols * TILE, H = scene.rows * TILE;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let destroyed = false;
    let cleanup = () => {};

    (async () => {
      const PIXI = await import("pixi.js");
      const app = new PIXI.Application();
      await app.init({ width: el.clientWidth, height: el.clientHeight, background: scene.background ?? "#457a3c", antialias: false, roundPixels: true, resolution: 1 });
      if (destroyed) return app.destroy(true);
      el.querySelector("canvas")?.remove();
      el.prepend(app.canvas);
      app.canvas.setAttribute("aria-hidden", "true");
      const world = await buildWorld(PIXI, app, scene);
      if (destroyed) return app.destroy(true, { children: true });
      for (const m of world.moving) if (playingRef.current) m.play();

      // camera: x, y = the art pixel at the frame's top-left; z = whole-number zoom
      const cam = { x: 0, y: 0, z: 1, vx: 0, vy: 0, settling: false };
      let zMin = 1;
      const view = () => ({ w: el.clientWidth / cam.z, h: el.clientHeight / cam.z });
      const range = (size: number, world: number) => (size >= world ? [(world - size) / 2, (world - size) / 2] : [0, world - size]) as [number, number];
      const bounds = () => { const v = view(); return { x: range(v.w, W), y: range(v.h, H) }; };
      const clamp = (v: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, v));
      const rubber = (v: number, [lo, hi]: [number, number]) => (v < lo ? lo - (lo - v) * ELASTIC : v > hi ? hi + (v - hi) * ELASTIC : v);
      const apply = () => {
        saved.current = { x: cam.x, y: cam.y, z: cam.z };
        world.root.scale.set(cam.z);
        world.root.position.set(Math.round(-cam.x * cam.z), Math.round(-cam.y * cam.z));
      };
      const announce = () => setZoom({ level: cam.z - zMin + 1, of: STEPS + 1 });
      const zoomAt = (z: number, sx: number, sy: number) => {
        z = Math.max(zMin, Math.min(zMin + STEPS, z));
        if (z === cam.z) return;
        const ax = cam.x + sx / cam.z, ay = cam.y + sy / cam.z; // the art pixel under the pointer stays under it
        cam.z = z;
        const b = bounds();
        cam.x = clamp(ax - sx / z, b.x);
        cam.y = clamp(ay - sy / z, b.y);
        cam.vx = cam.vy = 0;
        apply();
        announce();
      };
      let size = { w: el.clientWidth, h: el.clientHeight };
      const fit = () => {
        // keep the art pixel at the frame's centre where it is when the frame resizes (a phone turning sideways)
        const mid = { x: cam.x + size.w / 2 / cam.z, y: cam.y + size.h / 2 / cam.z };
        size = { w: el.clientWidth, h: el.clientHeight };
        app.renderer.resize(size.w, size.h);
        zMin = Math.max(1, Math.ceil(Math.max(size.w / W, size.h / H)));
        cam.z = Math.max(zMin, Math.min(zMin + STEPS, cam.z));
        const b = bounds();
        cam.x = clamp(mid.x - size.w / 2 / cam.z, b.x);
        cam.y = clamp(mid.y - size.h / 2 / cam.z, b.y);
        apply();
        announce();
      };
      const reset = () => {
        cam.z = zMin;
        const v = view(), b = bounds();
        cam.x = clamp(fx * TILE - v.w / 2, b.x);
        cam.y = clamp(fy * TILE - v.h / 2, b.y);
        cam.vx = cam.vy = 0;
        apply();
        announce();
      };
      const keep = saved.current; // read before fit() writes the default camera over it
      fit();
      if (keep) {
        Object.assign(cam, keep);
        fit();
      } else reset();
      const ro = new ResizeObserver(fit);
      ro.observe(el);

      // release phase: the camera keeps the drag's speed and slows down, then springs back inside the edges
      app.ticker.add((t) => {
        if (!cam.settling) return;
        const b = bounds();
        const dt = t.deltaMS / 16.67;
        let still = true;
        for (const [k, vk, r] of [["x", "vx", b.x], ["y", "vy", b.y]] as const) {
          const out = cam[k] < r[0] ? r[0] - cam[k] : cam[k] > r[1] ? r[1] - cam[k] : 0;
          if (reduce) { cam[k] += out; cam[vk] = 0; continue; }
          cam[vk] = out ? cam[vk] * 0.6 + out * 0.18 : cam[vk] * Math.pow(0.92, dt);
          cam[k] += cam[vk] * dt;
          if (Math.abs(cam[vk]) > 0.05 || Math.abs(out) > 0.5) still = false;
        }
        if (still) { cam.x = clamp(cam.x, b.x); cam.y = clamp(cam.y, b.y); cam.settling = false; }
        apply();
      });

      // track phase: the map follows the finger 1:1, with rubber-banding past the edges
      const pointers = new Map<number, { x: number; y: number }>();
      let drag: { sx: number; sy: number; cx: number; cy: number; moved: boolean; trail: { x: number; y: number; t: number }[] } | null = null;
      let pinch: { d: number } | null = null;
      const local = (e: PointerEvent | WheelEvent) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
      const spread = () => { const [a, b] = [...pointers.values()]; return Math.hypot(a!.x - b!.x, a!.y - b!.y); };
      const down = (e: PointerEvent) => {
        if (e.target !== app.canvas) return;
        app.canvas.setPointerCapture(e.pointerId);
        pointers.set(e.pointerId, local(e));
        cam.settling = false;
        if (pointers.size === 1) drag = { sx: e.clientX, sy: e.clientY, cx: cam.x, cy: cam.y, moved: false, trail: [{ x: e.clientX, y: e.clientY, t: e.timeStamp }] };
        else if (pointers.size === 2) { pinch = { d: spread() }; if (drag) drag.moved = true; }
      };
      const move = (e: PointerEvent) => {
        if (!pointers.has(e.pointerId)) return;
        pointers.set(e.pointerId, local(e));
        if (pinch && pointers.size === 2) {
          const ratio = spread() / pinch.d;
          if (ratio > 1.35 || ratio < 0.74) {
            const [a, b] = [...pointers.values()];
            zoomAt(cam.z + (ratio > 1 ? 1 : -1), (a!.x + b!.x) / 2, (a!.y + b!.y) / 2);
            pinch.d = spread();
          }
          return;
        }
        if (!drag) return;
        const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
        if (Math.hypot(dx, dy) > TAP) drag.moved = true;
        const b = bounds();
        cam.x = rubber(drag.cx - dx / cam.z, b.x);
        cam.y = rubber(drag.cy - dy / cam.z, b.y);
        drag.trail.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
        if (drag.trail.length > 6) drag.trail.shift();
        apply();
      };
      const up = (e: PointerEvent) => {
        pointers.delete(e.pointerId);
        if (pointers.size < 2) pinch = null;
        if (pointers.size || !drag) return;
        const first = drag.trail[0]!, last = drag.trail[drag.trail.length - 1]!;
        const ms = Math.max(1, last.t - first.t);
        const fresh = e.timeStamp - last.t < 80; // a drag that stopped before release throws nothing
        cam.vx = reduce || !fresh ? 0 : -((last.x - first.x) / ms) * 16.67 / cam.z;
        cam.vy = reduce || !fresh ? 0 : -((last.y - first.y) / ms) * 16.67 / cam.z;
        cam.settling = true;
        lastDragMoved = drag.moved;
        drag = null;
      };
      let lastDragMoved = false;
      let wheel = 0, wheelAt = 0;
      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        wheel += e.deltaY;
        const step = e.ctrlKey ? 24 : 80; // trackpad pinch arrives as ctrl+wheel in small deltas
        if (Math.abs(wheel) < step || e.timeStamp - wheelAt < 140) return;
        const p = local(e);
        zoomAt(cam.z + (wheel < 0 ? 1 : -1), p.x, p.y);
        wheel = 0;
        wheelAt = e.timeStamp;
      };
      el.addEventListener("pointerdown", down);
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", up);
      el.addEventListener("wheel", onWheel, { passive: false });

      // places with a page: a tap opens it, hovering names it
      for (const { sprite, spec } of world.hotspots) {
        sprite.eventMode = "static";
        sprite.cursor = "pointer";
        sprite.on("pointertap", () => { if (!lastDragMoved && spec.href) router.push(spec.href); });
        sprite.on("pointerover", () => {
          const r = sprite.getBounds();
          setTip({ text: spec.label ?? "", left: r.x + r.width / 2, top: Math.max(8, r.y) });
        });
        sprite.on("pointerout", () => setTip(null));
      }

      controls.current = {
        zoomBy: (d) => zoomAt(cam.z + d, el.clientWidth / 2, el.clientHeight / 2),
        pan: (dx, dy) => {
          const b = bounds();
          cam.x = clamp(cam.x + dx / cam.z, b.x);
          cam.y = clamp(cam.y + dy / cam.z, b.y);
          apply();
        },
        reset,
        play: (on) => { for (const m of world.moving) if (on) m.play(); else m.stop(); },
      };
      cleanup = () => {
        ro.disconnect();
        el.removeEventListener("pointerdown", down);
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", up);
        el.removeEventListener("pointercancel", up);
        el.removeEventListener("wheel", onWheel);
        controls.current = null;
        app.destroy(true, { children: true });
      };
    })();
    return () => {
      destroyed = true;
      cleanup();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sceneKey stands for scene's content
  }, [sceneKey, fx, fy, router]);

  const onKey = (e: React.KeyboardEvent) => {
    const c = controls.current;
    if (!c) return;
    const step = 160; // screen px per key press
    const keys: Record<string, () => void> = {
      ArrowLeft: () => c.pan(-step, 0), ArrowRight: () => c.pan(step, 0), ArrowUp: () => c.pan(0, -step), ArrowDown: () => c.pan(0, step),
      "+": () => c.zoomBy(1), "=": () => c.zoomBy(1), "-": () => c.zoomBy(-1), "0": () => c.reset(),
    };
    const fn = keys[e.key];
    if (fn) { e.preventDefault(); fn(); }
  };

  return (
    <div className={styles.frame} data-world-map>
      <div
        ref={host}
        className={styles.host}
        tabIndex={0}
        role="region"
        aria-roledescription="map"
        aria-label={label}
        aria-describedby="world-map-keys"
        onKeyDown={onKey}
      >
        {tip ? <span className={`label ${styles.tip}`} style={{ left: tip.left, top: tip.top }}>{tip.text}</span> : null}
      </div>
      <p id="world-map-keys" className="sr-only">Arrow keys move around the map, plus and minus zoom, zero resets the view. Every place on the map is also listed in the panels.</p>
      <div className={`on-dark ${styles.bar}`}>
        <span className={`num ${styles.level}`} role="status">{zoom.of ? `Zoom ${zoom.level} of ${zoom.of}` : ""}</span>
        <button type="button" className={`label ${styles.btn}`} onClick={() => controls.current?.zoomBy(1)} disabled={zoom.level >= zoom.of}>Zoom in</button>
        <button type="button" className={`label ${styles.btn}`} onClick={() => controls.current?.zoomBy(-1)} disabled={zoom.level <= 1}>Zoom out</button>
        <button type="button" className={`label ${styles.btn}`} onClick={() => controls.current?.reset()}>Reset view</button>
        {playing === null ? null : (
          <button type="button" className={`label ${styles.btn}`} onClick={() => setPlaying(!playing)}>{playing ? "Pause animation" : "Play animation"}</button>
        )}
      </div>
      {children}
    </div>
  );
}
