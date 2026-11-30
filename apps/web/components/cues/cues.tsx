"use client";

// What the valley just did, as a cue (PRD AV-1, AV-3): when a live refresh brings in something new, a short sound
// plays and a small sign pops up over the map (a harvest, a rare find, a rank, a bundle). Nothing fires for what
// was already there when the page opened. Under reduced motion the sign fades in place instead of rising.
import { useEffect, useRef, useState } from "react";
import { useSound, type Sfx } from "../audio/audio";
import styles from "./cues.module.css";

export interface CueEntry { id: string; kind: string; text: string }
type Tone = "harvest" | "rare" | "rank" | "bundle" | "marks";

const TOOL: Record<number, Sfx> = { 1: "harvest", 2: "mine", 3: "chop" };
function cueOf(kind: string, profession: number): { sfx: Sfx; tone: Tone } | null {
  switch (kind) {
    case "roll_queued": case "roll_skipped": return { sfx: TOOL[profession] ?? "harvest", tone: "harvest" };
    case "rare_find": return { sfx: "rare", tone: "rare" };
    case "rank": case "badge": return { sfx: "levelup", tone: "rank" };
    case "bundle": case "project": case "bundle_reward": case "tier": case "gold_reward": case "gold_contributor": return { sfx: "bundle", tone: "bundle" };
    case "npc_sell": case "npc_buy": case "pim_buy": case "event_shop": return { sfx: "marks", tone: "marks" };
    case "work_slots_upgraded": case "pack_upgraded": return { sfx: "craft", tone: "harvest" };
    default: return null;
  }
}

export function Cues({ entries, profession = 1 }: { entries: CueEntry[]; profession?: number }) {
  const { play } = useSound();
  const seen = useRef<Set<string> | null>(null);
  const [pops, setPops] = useState<(CueEntry & { tone: Tone; at: number })[]>([]);

  useEffect(() => {
    if (!seen.current) { seen.current = new Set(entries.map((e) => e.id)); return; } // the page's first data is history
    const fresh = entries.filter((e) => !seen.current!.has(e.id));
    for (const e of entries) seen.current.add(e.id);
    const shown = fresh.map((e) => ({ e, c: cueOf(e.kind, profession) })).filter((x) => x.c).slice(0, 3);
    shown.forEach(({ c }, i) => setTimeout(() => play(c!.sfx), i * 220));
    if (shown.length) {
      const at = Date.now();
      setPops((p) => [...p, ...shown.map(({ e, c }) => ({ ...e, tone: c!.tone, at }))].slice(-4));
    }
  }, [entries, profession, play]);

  useEffect(() => {
    if (!pops.length) return;
    const t = setTimeout(() => setPops((p) => p.filter((x) => Date.now() - x.at < 2600)), 2700);
    return () => clearTimeout(t);
  }, [pops]);

  return (
    <div className={styles.layer} aria-hidden="true">
      {pops.map((p) => (
        <div key={`${p.id}-${p.at}`} className={`${styles.pop} ${styles[p.tone]}`}>
          {p.tone === "rare" || p.tone === "rank" || p.tone === "bundle" ? <span className={styles.sparks} /> : null}
          <span className={`label ${styles.sign}`}>{p.text}</span>
        </div>
      ))}
    </div>
  );
}

/** Weather over the map while an event runs (PRD AV-1): rain, petals, frost or fireflies, from the event's key. */
const WEATHER: Record<string, "rain" | "petals" | "frost" | "fireflies"> = {
  rainy_week: "rain", bloom_festival: "petals", founders_day: "petals", frost_snap: "frost",
  whisperwood_wakes: "fireflies", harvest_moon_fair: "fireflies",
};
export function Weather({ event }: { event: string | null | undefined }) {
  const kind = event ? WEATHER[event] : undefined;
  if (!kind) return null;
  return (
    <div className={`${styles.weather} ${styles[kind]}`} aria-hidden="true">
      {Array.from({ length: kind === "fireflies" ? 18 : 36 }, (_, i) => (
        <span key={i} style={{ "--i": i, "--x": `${(i * 37) % 100}%`, "--d": `${(i * 53) % 100}` } as React.CSSProperties} />
      ))}
    </div>
  );
}
