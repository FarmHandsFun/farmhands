import type { Metadata } from "next";
import Link from "next/link";
import { LiveRefresh } from "../../components/live-refresh";
import { Says, Stamp } from "../../components/ui/note";
import { api, soft, type ChronicleEntry, type Decree } from "../../lib/api";
import { badges, chronicleLine, icon, itemName, PROFESSION, professionKey, projectDetails } from "../../lib/game";
import { PageHead } from "../../components/page-head";
import styles from "./chronicle.module.css";

export const metadata: Metadata = { title: "Chronicle", description: "What happened in the valley, day by day, and every decree Mayor Bramble has written." };

// EconomyConfig.Param, in a player's words. Values are basis points (10,000 = 100%) except the median rank.
const PARAMS = [
  "Shop ceiling", "Shop floor", "Notice Board targets", "Valley fees", "Rare find chances", "Water power at the Old Mill", "Valley median Farm Rank", "Weekly quest Marks cap",
];
const MEDIAN_RANK = 6;
const NO_REASON = /^0x0+$/;

const day = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const at = (ts: string) => new Date(Number(ts) * 1000);

function art(e: ChronicleEntry): string {
  const project = projectDetails.projects[Number(e.project)]?.key ?? "grand_barn";
  switch (e.kind) {
    case "claimed": return `/game/chars/farmhand_${professionKey(Number(e.profession))}/south.png`;
    case "badge": return `/game/icons/badge_${badges.find((b) => b.id === Number(e.badge))?.key ?? "chapter_1"}.png`;
    case "rare_find": return icon(Number(e.item));
    case "bundle": return `/game/icons/badge_${project}_bronze.png`;
    case "project": case "gold_contributor": return `/game/icons/badge_${project}_gold.png`;
    default: return "/game/icons/banner.png";
  }
}

/** One Chronicle line, with the farmhand's name linked to its farm. */
function Line({ e }: { e: ChronicleEntry }) {
  const text = chronicleLine(e);
  if (!e.name || !text.startsWith(e.name)) return <>{text}</>;
  return <><Link href={`/farm/${e.name.replace(/\.ai$/, "")}`}>{e.name}</Link>{text.slice(e.name.length)}</>;
}

const WAKE_RUN = 4; // this many wake-ups in a row read as one line, not a wall

/** A day's lines, with a run of wake-ups folded into one. */
type Row = { one: ChronicleEntry } | { woke: ChronicleEntry[] };
function rows(list: ChronicleEntry[]): Row[] {
  const out: Row[] = [];
  for (let i = 0; i < list.length;) {
    let j = i;
    while (j < list.length && list[j]!.kind === "claimed") j++;
    if (j - i >= WAKE_RUN) { out.push({ woke: list.slice(i, j) }); i = j; }
    else { out.push({ one: list[i]! }); i++; }
  }
  return out;
}

function Woke({ list }: { list: ChronicleEntry[] }) {
  const by = [1, 2, 3].map((p) => list.filter((e) => Number(e.profession) === p).length);
  const mix = by.flatMap((n, k) => (n ? [`${n} ${PROFESSION[k + 1]}${n === 1 ? "" : "s"}`] : [])).join(", ");
  return (
    <>
      <span className={styles.stack} aria-hidden="true">
        {[1, 2, 3].filter((p, k) => by[k]).map((p) => <img key={p} src={`/game/chars/farmhand_${professionKey(p)}/south.png`} alt="" width={48} height={48} loading="lazy" />)}
      </span>
      <span className={styles.line}>
        {list.length} farmhands woke up: {mix}
        <details className={styles.names}>
          <summary>Show all names</summary>
          <ul>{list.map((e) => <li key={e.name}><Link href={`/farm/${e.name!.replace(/\.ai$/, "")}`}>{e.name}</Link></li>)}</ul>
        </details>
      </span>
    </>
  );
}

const shown = (param: number, v: number, weight: boolean) =>
  weight ? `×${(v / 10_000).toFixed(2)}` : param === MEDIAN_RANK ? `Rank ${v}` : `${(v / 100).toLocaleString("en", { maximumFractionDigits: 1 })}%`;

type Reason = { summary?: string; params?: { param: string; reason: string }[]; weights?: { item: string; reason: string }[] };

export default async function ChroniclePage() {
  const [entries, decrees] = await Promise.all([soft(api.chronicle(80), null), soft(api.decrees(), null)]);

  // one morning's decree is one signed reason text and several changes, so group the changes by its hash
  const mornings = new Map<string, Decree[]>();
  for (const d of decrees ?? []) mornings.set(d.reasonHash, [...(mornings.get(d.reasonHash) ?? []), d]);
  const groups = [...mornings.entries()].slice(0, 6);
  const reasons = new Map(await Promise.all(groups.map(async ([h]) =>
    [h, NO_REASON.test(h) ? null : await (api.content(h) as Promise<Reason>).catch(() => null) /* words not published yet: the changes still show */] as const)));

  const days = new Map<string, ChronicleEntry[]>();
  for (const e of entries ?? []) {
    const k = day.format(at(e.ts));
    days.set(k, [...(days.get(k) ?? []), e]);
  }

  return (
    <>
      <PageHead title="The Valley Chronicle" sub="Everything worth remembering in Loamwick, written down as it happens, and every decree the Mayor has signed." sticker="/game/portraits/lumen.png" art={{ src: "/game/buildings/ledger_hall.png", width: 192, height: 192, scale: 1 }}><LiveRefresh seconds={60} /></PageHead>
    <div className={`container ${styles.page}`}>

      <div className={styles.layout}>
        <section aria-labelledby="days" className={styles.days}>
          <h2 id="days" className="pixel">Day by day</h2>
          {!entries ? (
            <Says portrait="/game/portraits/mayor_bramble.png" name="Mayor Bramble">I can&apos;t read the Chronicle right now. Try again in a minute.</Says>
          ) : days.size === 0 ? (
            <Says portrait="/game/portraits/tock.png" name="Tock">Nothing written yet. The first farmhand to wake up starts the Chronicle.</Says>
          ) : (
            [...days.entries()].map(([d, list]) => (
              <section key={d} aria-label={d} className={styles.day}>
                <h3 className="label">{d}</h3>
                <ol>
                  {rows(list).map((r, i) => {
                    const e = "one" in r ? r.one : r.woke[0]!; // newest first, so a run is timed by its latest
                    return (
                      <li key={`${e.ts}-${i}`}>
                        {"one" in r ? (
                          <>
                            <img src={art(e)} alt="" width={e.kind === "claimed" ? 48 : 32} height={e.kind === "claimed" ? 48 : 32} loading="lazy" />
                            <span className={styles.line}><Line e={e} /></span>
                          </>
                        ) : <Woke list={r.woke} />}
                        <time dateTime={at(e.ts).toISOString()} className="num faded">{time.format(at(e.ts))}</time>
                      </li>
                    );
                  })}
                </ol>
              </section>
            ))
          )}
          {entries?.length ? <p className="faded">Times are UTC.</p> : null}
        </section>

        <aside aria-labelledby="decrees" className={styles.decrees}>
          <h2 id="decrees" className="pixel">Decrees</h2>
          <p className={styles.about}>
            Mayor Bramble is an AI. Each morning she reads the valley&apos;s numbers and may nudge a few of them. The contracts hold her
            to fences: every value stays inside its range, moves at most 10% at a time, and changes once a day at most.
          </p>
          {!decrees ? (
            <Says portrait="/game/portraits/mayor_bramble.png" name="Mayor Bramble">I can&apos;t read my own ledger right now. Try again in a minute.</Says>
          ) : groups.length === 0 ? (
            <Says portrait="/game/portraits/mayor_bramble.png" name="Mayor Bramble">No decrees yet. I write my first once the valley has a day behind it.</Says>
          ) : (
            <ol className={styles.decreeList}>
              {groups.map(([hash, list]) => {
                const why = reasons.get(hash);
                const vetoed = list.every((d) => d.kind === "veto");
                const live = list.every((d) => d.applied);
                return (
                  <li key={hash} className={styles.decree}>
                    <div className={styles.decreeHead}>
                      <time dateTime={at(list[0]!.ts).toISOString()} className="label">{day.format(at(list[0]!.ts))}</time>
                      {vetoed ? <Stamp tone="stamp" tilt={2}>Vetoed</Stamp> : live ? <Stamp tone="sprout" tilt={-2}>In effect</Stamp> : <Stamp tone="ink" tilt={1}>Recorded only</Stamp>}
                    </div>
                    {why?.summary ? <p className={styles.summary}>{why.summary}</p> : null}
                    <ul className={styles.changes}>
                      {list.map((d) => {
                        const weight = d.kind === "weight";
                        const name = weight ? `${itemName(d.param)} on the Notice Board` : PARAMS[d.param] ?? `Setting ${d.param}`;
                        const reason = weight
                          ? why?.weights?.find((w) => itemName(d.param).toLowerCase().replace(/ /g, "_") === w.item)?.reason
                          : why?.params?.[list.filter((x) => x.kind === "param").indexOf(d)]?.reason;
                        return (
                          <li key={d.id}>
                            <span className={styles.what}>{name}</span>
                            <span className="num">
                              {d.kind === "veto" ? <>back to {shown(d.param, d.newValue, false)}</> : <>{shown(d.param, d.oldValue, weight)} <span aria-hidden="true">→</span><span className="sr-only">to</span> {shown(d.param, d.newValue, weight)}</>}
                            </span>
                            {reason ? <span className={styles.reason}>{reason}</span> : null}
                          </li>
                        );
                      })}
                    </ul>
                    {vetoed ? (
                      <p className={styles.proof}>The owner stepped in and set this back.</p>
                    ) : why ? (
                      <p className={styles.proof}>These words match the hash the Mayor signed on chain. <code title={hash}>{hash.slice(0, 10)}…{hash.slice(-6)}</code></p>
                    ) : (
                      <p className={styles.proof}>The words for this decree aren&apos;t available yet. The changes above are read straight from the chain.</p>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
          {groups.some(([, l]) => !l.every((d) => d.applied)) ? (
            <p className="faded">&ldquo;Recorded only&rdquo; means the Mayor is still in her trial period: her decrees are written down, but nothing changes until she is switched on.</p>
          ) : null}
          <p><Link href="/security">What the owner and the Mayor can and can&apos;t change</Link></p>
        </aside>
      </div>
    </div>
    </>
  );
}
