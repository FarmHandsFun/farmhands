import type { Metadata } from "next";
import Link from "next/link";
import { LiveRefresh } from "../../components/live-refresh";
import { Says, Stamp } from "../../components/ui/note";
import { stageOf } from "../../components/world/valley-scene";
import { restorationSite } from "../../components/world/scenes";
import { api, type Projects, soft } from "../../lib/api";
import { icon, items, projectDetails } from "../../lib/game";
import { PageHead } from "../../components/page-head";
import styles from "./restoration.module.css";
import { shareMeta } from "../../lib/share";

export const metadata: Metadata = {
  title: "Restoration",
  description: "The valley rebuilds the Founders' work together: the Grand Barn, the Old Mill and the Silverfell Bridge, bundle by bundle.",
  ...shareMeta("Restoration · Farmhands", "The valley rebuilds the Founders' work together, bundle by bundle.", "/restoration/card", "Restoration in the Farmhands valley: the project the whole valley is rebuilding, and how far it has come"),
};

// what a finished project changes, in a player's words (LORE §7, ECONOMY)
const UNLOCKS: Record<string, string> = {
  VALLEY_STOREHOUSE: "The Valley Storehouse: 16 more storage slots for every farmhand",
  GROWTH_5: "Barn-dried seed: crops grow 5% faster, for good",
  QUARTERMASTER: "The Quartermaster arrives, with bulk orders",
  WATER_POWER: "Water power: Flour and Plank come out 10% more",
  HOLLIS: "Hollis the Miller, and his own quest chain",
  HIGHLAND_ROAD: "The Highland Road: Silverfell's crops, veins and stands grow 15% faster",
};
const TIER_E = projectDetails.tiers;
const byKey = (key: string) => items.find((i) => i.key === key);
const units = (milli: string | number) => Math.floor(Number(milli) / 1000);
const tierOf = (e: number) => (e >= TIER_E.gold ? "Gold" : e >= TIER_E.silver ? "Silver" : e >= TIER_E.bronze ? "Bronze" : null);

function reward(r: { recipe?: string; items?: readonly (readonly [string, number])[] }) {
  const parts = [...(r.recipe ? [`the ${byKey(r.recipe)?.name ?? r.recipe} recipe`] : []), ...(r.items ?? []).map(([k, n]) => `${n} ${byKey(k)?.name ?? k}`)];
  return parts.join(", ");
}

function ProjectCard({ p, projects, n }: { p: (typeof projectDetails.projects)[number]; projects: Projects; n: number }) {
  const done = projects.completed.some((c) => c.project === n);
  const open = !done && projects.activeProject === n;
  const status = done ? { word: "Restored", tone: "sprout" as const } : open ? { word: "Rebuilding", tone: "gold" as const } : { word: "Waiting", tone: "ink" as const };
  const prev = projectDetails.projects[n - 1];
  return (
    <article className={`${styles.project} ${open ? styles.open : ""}`} aria-labelledby={`p${n}`}>
      <header className={styles.projectHead}>
        <h2 id={`p${n}`} className="pixel">{p.name}</h2>
        <Stamp tone={status.tone} tilt={-2}>{status.word}</Stamp>
      </header>
      {!done && !open ? <p className="faded">Its turn comes once {prev?.name ?? "the project before it"} is restored.</p> : null}
      <ol className={styles.bundles}>
        {p.bundles.map((b) => {
          const state = projects.bundles.find((x) => x.idx === b.idx);
          const finished = done || !!state?.completedAt;
          return (
            <li key={b.idx} className={finished ? styles.doneBundle : state ? styles.openBundle : styles.lockedBundle}>
              <div className={styles.bundleHead}>
                <h3 className="label">{b.name}</h3>
                <span className="faded">{finished ? "Given in full" : state ? "Open now" : "Not open yet"}</span>
              </div>
              <ul className={styles.needs}>
                {b.items.map((k, i) => {
                  const it = byKey(k);
                  const need = state ? units(state.required[i] ?? 0) : 0;
                  const given = state ? Math.min(need, units(state.donated[i] ?? 0)) : 0;
                  return (
                    <li key={k}>
                      {it ? <img src={icon(it.id)} alt="" width={32} height={32} loading="lazy" /> : null}
                      <span>{it?.name ?? k}</span>
                      {finished ? (
                        <span className="num">done</span>
                      ) : state && need > 0 ? (
                        <span className={styles.progress}>
                          <span className={styles.bar} role="progressbar" aria-label={`${it?.name ?? k} given`} aria-valuemin={0} aria-valuemax={need} aria-valuenow={given}>
                            <span style={{ width: `${(given / need) * 100}%` }} />
                          </span>
                          <span className="num">{given} of {need}</span>
                        </span>
                      ) : (
                        <span className={`faded ${styles.later}`}>set when it opens</span>
                      )}
                    </li>
                  );
                })}
              </ul>
              {reward(b.reward) ? <p className={styles.reward}>Everyone who gives gets {reward(b.reward)} when it is complete.</p> : null}
            </li>
          );
        })}
      </ol>
      <div className={styles.unlocks}>
        <h3 className="label">When it stands</h3>
        <ul>
          {p.unlocks.map((u) => <li key={u}>{UNLOCKS[u] ?? u.toLowerCase().replace(/_/g, " ")}</li>)}
          {p.recipes.map((r) => <li key={r}>The {byKey(r)?.name ?? r} recipe for those who helped</li>)}
        </ul>
      </div>
    </article>
  );
}

export default async function RestorationPage() {
  const projects = await soft(api.projects(), null);
  const active = projects?.activeProject ?? 0;
  const contributors = projects ? await soft(api.leaderboard("restoration", `?project=${active}&limit=20`), null) : null;

  return (
    <>
      <PageHead title="Restoration" sub="The Founders left a barn, a mill and a bridge half fallen. The whole valley rebuilds them together, one bundle at a time: farmhands give what is asked, and every giver shares the reward when a bundle is complete." sticker="/game/portraits/wren.png" art={projects ? { scene: restorationSite(active, stageOf(projects, active)), label: `${projectDetails.projects[active]?.name}: the site as it stands today, with Mayor Bramble`, caption: `${projectDetails.projects[active]?.name}, ${stageOf(projects, active)} of 4 bundles` } : undefined}><LiveRefresh seconds={60} /></PageHead>
    <div className={`container ${styles.page}`}>

      {!projects ? (
        <Says portrait="/game/portraits/mayor_bramble.png" name="Mayor Bramble">
          I can&apos;t read the Restoration ledger right now. It comes back as soon as it can be read again. Try again in a minute.
        </Says>
      ) : (
        <div className={styles.layout}>
          <div className={styles.projects}>
            {projectDetails.projects.map((p, n) => <ProjectCard key={p.key} p={p} projects={projects} n={n} />)}
          </div>
          <aside className={styles.side} aria-labelledby="givers">
            <h2 id="givers" className="pixel">Who is giving</h2>
            <p className="faded">To {projectDetails.projects[active]?.name}. Bronze from {TIER_E.bronze} E given, Silver from {TIER_E.silver} E, Gold from {TIER_E.gold} E.</p>
            {contributors?.entries.length ? (
              <ol className={styles.givers}>
                {contributors.entries.map((e) => {
                  const given = Number(e.points) / 1000, tier = tierOf(given);
                  return (
                    <li key={e.name}>
                      <span className="num faded">{e.rank}</span>
                      <Link href={`/farm/${e.name.replace(/\.ai$/, "")}`}>{e.name}</Link>
                      <span className="num">{given.toLocaleString("en", { maximumFractionDigits: 1 })} E</span>
                      {tier ? <Stamp tone={tier === "Gold" ? "gold" : tier === "Silver" ? "teal" : "ink"} tilt={1}>{tier}</Stamp> : <span />}
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className="faded">No one has given yet. The first gift starts the list.</p>
            )}
          </aside>
        </div>
      )}
    </div>
    </>
  );
}
