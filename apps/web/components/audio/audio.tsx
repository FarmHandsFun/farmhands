"use client";

// Sound for the valley (PRD AV-2..AV-4). Music loops per screen (town by day, the farm, a quiet night, the
// festival while an event runs) and short cues for clicks and for what the valley just did. Nothing plays until
// the visitor's first click or key press (browser autoplay rules), and the choice to mute and the volume are kept
// in this browser only. All tracks are CC0, listed in CREDITS.md.
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import styles from "./audio.module.css";

export type Sfx = "click" | "harvest" | "mine" | "chop" | "craft" | "marks" | "levelup" | "rare" | "bundle";
type Track = "town" | "farm" | "night" | "festival";

const KEY = "fh-sound";
const MUSIC_LEVEL = 0.55; // music sits under the cues
const FADE_MS = 900;

interface Sound { on: boolean; volume: number; play: (cue: Sfx, level?: number) => void; setOn: (on: boolean) => void; setVolume: (v: number) => void }
const SoundContext = createContext<Sound>({ on: false, volume: 0, play: () => {}, setOn: () => {}, setVolume: () => {} });
export const useSound = () => useContext(SoundContext);

function load(): { on: boolean; volume: number } {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (v && typeof v.on === "boolean" && typeof v.volume === "number") return { on: v.on, volume: Math.min(1, Math.max(0, v.volume)) };
  } catch {}
  return { on: true, volume: 0.5 };
}

function trackFor(path: string, festival: boolean): Track {
  if (festival) return "festival";
  const h = new Date().getHours();
  if (h >= 21 || h < 6) return "night";
  return /^\/(farm|n)\//.test(path) ? "farm" : "town";
}

export function AudioProvider({ festival, children }: { festival: boolean; children: React.ReactNode }) {
  const path = usePathname();
  const [{ on, volume }, setState] = useState({ on: false, volume: 0.5 });
  const [ready, setReady] = useState(false); // a first gesture happened
  const music = useRef<HTMLAudioElement | null>(null);
  const cues = useRef(new Map<Sfx, HTMLAudioElement>());
  const level = useRef({ on, volume });
  level.current = { on, volume };

  useEffect(() => setState(load()), []);
  // saved only when the visitor changes it, so a first render never overwrites what this browser chose
  const save = (next: { on: boolean; volume: number }) => {
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch {}
    return next;
  };

  // the first click or key press unlocks audio for the whole visit
  useEffect(() => {
    if (ready) return;
    const go = () => setReady(true);
    window.addEventListener("pointerdown", go, { once: true });
    window.addEventListener("keydown", go, { once: true });
    return () => { window.removeEventListener("pointerdown", go); window.removeEventListener("keydown", go); };
  }, [ready]);

  // music: one element, cross-faded when the screen's track changes
  const track = trackFor(path, festival);
  useEffect(() => {
    if (!ready) return;
    const el = music.current ?? (music.current = Object.assign(new Audio(), { loop: true, preload: "none" }));
    const target = on ? volume * MUSIC_LEVEL : 0;
    const src = `/game/audio/music/${track}.mp3`;
    let raf = 0;
    const fade = (to: number, done?: () => void) => {
      const from = el.volume, t0 = performance.now();
      const step = (t: number) => {
        const k = Math.min(1, (t - t0) / FADE_MS);
        el.volume = from + (to - from) * k;
        if (k < 1) raf = requestAnimationFrame(step); else done?.();
      };
      raf = requestAnimationFrame(step);
    };
    if (!on) { fade(0, () => el.pause()); return () => cancelAnimationFrame(raf); }
    if (!el.src.endsWith(src)) {
      fade(0, () => { el.src = src; el.volume = 0; el.play().catch(() => {}); fade(target); });
    } else {
      if (el.paused) el.play().catch(() => {});
      fade(target);
    }
    return () => cancelAnimationFrame(raf);
  }, [ready, on, volume, track]);

  const play = useCallback((cue: Sfx, lvl = 1) => {
    const { on, volume } = level.current;
    if (!on || volume === 0) return;
    let base = cues.current.get(cue);
    if (!base) { base = new Audio(`/game/audio/sfx/${cue}.mp3`); base.preload = "auto"; cues.current.set(cue, base); }
    const a = base.cloneNode() as HTMLAudioElement; // overlapping cues each get their own voice
    a.volume = Math.min(1, volume * lvl);
    a.play().catch(() => {});
  }, []);

  // a soft tick for every button and link, so the valley answers a click
  useEffect(() => {
    const tick = (e: MouseEvent) => {
      if ((e.target as Element | null)?.closest?.("a, button, summary, [role=tab]")) play("click", 0.35);
    };
    document.addEventListener("click", tick, true);
    return () => document.removeEventListener("click", tick, true);
  }, [play]);

  const value = useMemo<Sound>(() => ({
    on, volume, play,
    setOn: (on) => setState((s) => save({ ...s, on })),
    setVolume: (volume) => setState((s) => save({ ...s, volume })),
  }), [on, volume, play]);
  return <SoundContext.Provider value={value}>{children}</SoundContext.Provider>;
}

/** Header control: sound on or off, and the volume. Kept in this browser. */
export function SoundControl() {
  const { on, volume, setOn, setVolume } = useSound();
  return (
    <details className={styles.sound}>
      <summary className={`label ${styles.summary}`}>{on ? "Sound on" : "Sound off"}</summary>
      <div className={styles.panel}>
        <label className={styles.row}>
          <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />
          <span>Play music and sounds</span>
        </label>
        <label className={styles.row}>
          <span>Volume</span>
          <input type="range" min={0} max={100} step={5} value={Math.round(volume * 100)} disabled={!on}
            onChange={(e) => setVolume(Number(e.target.value) / 100)} aria-valuetext={`${Math.round(volume * 100)} percent`} />
        </label>
        <p className={styles.note}>Music starts after your first click. Saved in this browser only.</p>
      </div>
    </details>
  );
}
