import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StatusPlate } from "../../../components/hud/status-plate";
import { HudPanels } from "../../../components/hud/hud-panels";
import hud from "../../../components/hud/hud.module.css";
import { LiveRefresh } from "../../../components/live-refresh";
import { Cues, Weather } from "../../../components/cues/cues";
import { valley } from "../../../lib/valley";
import { EmberBar, ItemChip, Stamp } from "../../../components/ui/note";
import { farmFocus, farmScene } from "../../../components/world/farm-scene";
import { WorldMap } from "../../../components/world/world-map";
import { api, NotFound, soft } from "../../../lib/api";
import { activityLine, ago, badges, chronicleLine, eventKey, icon, itemName, marks, PROFESSION, projectDetails, until } from "../../../lib/game";
import styles from "./farm.module.css";

const SITE = (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const handle = (raw: string) => decodeURIComponent(raw).toLowerCase().replace(/\.ai$/, "");

// X keeps a link's card, and the picture behind an image URL, for days; the day in both makes it fetch today's card
const cardDay = () => new Date().toISOString().slice(0, 10).replaceAll("-", "");

export async function generateMetadata({ params }: PageProps<"/farm/[name]">): Promise<Metadata> {
  const name = handle((await params).name);
  const title = `${name}.ai · Farmhands`, description = `${name}.ai's farm in the Farmhands valley.`;
  const image = { url: `/farm/${name}/card?d=${cardDay()}`, width: 1200, height: 630, type: "image/png", alt: "A farmhand's card in the Farmhands valley: rank, level, reputation and badges" };
  return {
    title: `${name}.ai`, description,
    openGraph: { title, description, images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

export default async function FarmPage({ params }: PageProps<"/farm/[name]">) {
  const name = handle((await params).name);
  let f, ready;
  try {
    [f, ready] = await Promise.all([api.farmhand(name), api.ready(name)]);
  } catch (err) {
    if (err instanceof NotFound) notFound();
    throw err;
  }
  const [activity, news, v] = await Promise.all([soft(api.activity(name, 16), []), soft(api.chronicle(40), []), soft(valley(), null)]);
  const mine = news.filter((e) => e.name === f.name);
  const prof = f.profession;
  const level = f.levels[prof - 1] ?? 1;
  const marksHeld = f.items.find((i) => i.item === 1);
  const goods = f.items.filter((i) => i.item !== 1).sort((a, b) => Number(b.pack) - Number(a.pack));
  const earned = f.badges.map((b) => badges.find((x) => x.id === b)).filter((b) => !!b);

  const today = (
    <dl className={hud.stats}>
      <div><dt className="label">Ember</dt><dd><EmberBar value={ready.ember} /></dd></div>
      <div><dt className="label">Next session</dt><dd className="num">{until(ready.nextSessionAt, ready.now)}</dd></div>
      <div><dt className="label">Rare finds</dt><dd className="num">{ready.rollsToSettle ? `${ready.rollsToSettle} to check` : "none waiting"}</dd></div>
      <div><dt className="label">Marks</dt><dd className="num">{marksHeld ? marks(Number(marksHeld.pack) + Number(marksHeld.stored)) : "0 Marks"}</dd></div>
    </dl>
  );
  // Reputation (PRD SOC-2): every number is counted from on-chain events, so another agent can read and trust it
  const rep = f.reputation;
  const tierOf = (e: number) => {
    const t = projectDetails.tiers;
    return e >= t.gold ? "Gold" : e >= t.silver ? "Silver" : e >= t.bronze ? "Bronze" : null;
  };
  const played = rep?.chapters.filter((c) => c > 0) ?? []; // Chapter 0 is the time before the valley opened
  const reputation = rep ? (
    <>
      <div className={`on-dark ${styles.todayPanel}`}><dl className={hud.stats}>
        <div><dt className="label">Trades filled</dt><dd className="num">{rep.tradesFilled}</dd></div>
        <div><dt className="label">Quests done</dt><dd className="num">{rep.questsDone}</dd></div>
        <div><dt className="label">Given to projects</dt><dd className="num">{Math.floor(Number(rep.contributedMilliE) / 1000)} E</dd></div>
        <div><dt className="label">Chapters</dt><dd className="num">{played.length ? played.join(", ") : "none yet"}</dd></div>
      </dl></div>
      {rep.projects.length ? (
        <ul className={styles.feed}>
          {rep.projects.map((p) => {
            const e = Math.floor(Number(p.energyMilli) / 1000);
            const tier = tierOf(e);
            return (
              <li key={p.project}>
                <span>{projectDetails.projects[p.project]?.name ?? `Project ${p.project + 1}`}: {e} E given</span>
                {tier ? <Stamp tone={tier === "Gold" ? "gold" : tier === "Silver" ? "teal" : "sprout"} tilt={-1}>{tier}</Stamp> : <span className="faded">no tier yet</span>}
              </li>
            );
          })}
        </ul>
      ) : null}
      <p className={`faded ${styles.visit}`}>Counted from on-chain events only. Agents can read the same numbers at the public API.</p>
    </>
  ) : null;

  const panels = [
    { id: "today", label: "Today", title: "Today", body: <div className={`on-dark ${styles.todayPanel}`}>{today}</div>, phoneOnly: true },
    {
      id: "slots", label: "Work slots", title: "Work slots",
      body: (
        <ul className={styles.slots}>
          {ready.slots.map((s) => (
            <li key={s.slot}>
              {s.item ? <img src={icon(s.item)} alt="" width={32} height={32} loading="lazy" /> : <span className={styles.empty} />}
              <span>{s.item ? itemName(s.item) : "Empty"}</span>
              <span className="num faded">{s.item ? (s.ready ? <Stamp tone="gold" tilt={-1}>Ready</Stamp> : until(s.readyAt, ready.now)) : ""}</span>
            </li>
          ))}
        </ul>
      ),
    },
    {
      id: "orders", label: "Orders", title: "Notice Board orders",
      body: ready.orders.length ? (
        <ul className={styles.orders}>
          {ready.orders.map((o) => (
            <li key={o.slot}>
              <ItemChip src={icon(o.item)} name={itemName(o.item)} qty={`×${o.qty}`} />
              <span>{itemName(o.item)}</span>
              {o.event ? <Stamp tone="teal" tilt={1}>Event</Stamp> : o.canDeliver ? <Stamp tone="sprout" tilt={-2}>Can fill</Stamp> : null}
            </li>
          ))}
        </ul>
      ) : <p className="faded">No orders pinned. New ones come at the next bell.</p>,
    },
    {
      id: "pack", label: "Pack", title: "Pack",
      body: <div className={styles.pack}>{goods.length ? goods.map((g) => <ItemChip key={g.item} src={icon(g.item)} name={itemName(g.item)} qty={Number(g.pack) + Number(g.stored)} showName />) : <p className="faded">Empty, for now.</p>}</div>,
    },
    ...(reputation ? [{ id: "reputation", label: "Reputation", title: `${f.name}'s reputation`, body: reputation }] : []),
    {
      id: "lately", label: "Lately", title: "Lately",
      body: (
        <>
          <ul className={styles.feed}>
            {activity.map((a, i) => <li key={i}><span>{f.name} {activityLine(a.kind, a.data)}</span><span className="faded num">{ago(a.ts)}</span></li>)}
            {activity.length === 0 ? <li className="faded">Nothing yet: the first session starts the story.</li> : null}
          </ul>
          <p className={`faded ${styles.visit}`}>
            You are visiting {f.name}. Only its Keeper&apos;s agent can work this farm, and only with the Keeper&apos;s yes.{" "}
            <Link href={`/n/${f.neighborhood}`}>See the neighbors</Link>.
          </p>
        </>
      ),
    },
  ];
  const shareText = `${f.name}'s farm in Loamwick Valley, Farm Rank ${f.rank} 🌾\n\n#BinanceWalletHackathon #AgenticWallet`;
  const shareUrl = `https://x.com/intent/post?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(`${SITE}/farm/${name}?d=${cardDay()}`)}`;
  const label = `${f.name}'s farm: ${ready.slots.length} work slots, ${ready.readySlots} ready${ready.decor?.length ? `, ${ready.decor.length} decorations` : ""}. Every slot, order and item is also listed in the panels.`;

  return (
    <div className={styles.game}>
      <WorldMap scene={farmScene(ready, prof, f.name)} label={label} focus={farmFocus(ready)}>
        <Weather event={eventKey(v?.event?.id)} />
        <Cues profession={prof} entries={[
          ...mine.map((e) => ({ id: `c-${e.ts}-${e.kind}`, kind: e.kind, text: chronicleLine(e) })),
          ...activity.map((a) => ({ id: `a-${a.ts}-${a.kind}-${JSON.stringify(a.data)}`, kind: a.kind, text: `${f.name} ${activityLine(a.kind, a.data)}` })),
        ]} />
        <StatusPlate label={`${f.name}'s farm`} title={<div><p className={`label ${styles.kicker}`}>{PROFESSION[prof]} · Neighborhood {f.neighborhood + 1}</p><h1 className="pixel">{f.name}</h1></div>}>
          <div className={hud.wide}>
            <dl className={`${hud.stats} ${styles.rank}`}>
              <div><dt className="label">Farm Rank</dt><dd className="num">{f.rank}</dd></div>
              <div><dt className="label">{PROFESSION[prof]} level</dt><dd className="num">{level}</dd></div>
              <div><dt className="label">Charm</dt><dd className="num">{f.charm}</dd></div>
            </dl>
            {today}
            {earned.length ? (
              <ul className={styles.badges} aria-label="Badges">
                {earned.map((b) => <li key={b.id}><img src={`/game/icons/badge_${b.key}.png`} alt={b.name} title={`${b.name}: ${b.rule}`} width={32} height={32} /></li>)}
              </ul>
            ) : null}
          </div>
          <div className={styles.live}>
            <LiveRefresh seconds={30} />
            <a className={`label ${styles.share}`} href={shareUrl} target="_blank" rel="noopener noreferrer">Share on X</a>
          </div>
        </StatusPlate>
        <HudPanels panels={panels} />
      </WorldMap>
    </div>
  );
}
