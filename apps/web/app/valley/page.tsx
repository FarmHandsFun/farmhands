import type { Metadata } from "next";
import Link from "next/link";
import { LiveRefresh } from "../../components/live-refresh";
import { Cues, Weather } from "../../components/cues/cues";
import { StatusPlate } from "../../components/hud/status-plate";
import { HudPanels } from "../../components/hud/hud-panels";
import hud from "../../components/hud/hud.module.css";
import { Says } from "../../components/ui/note";
import { WorldMap } from "../../components/world/world-map";
import { SQUARE, stageOf, valleyScene } from "../../components/world/valley-scene";
import { api, soft } from "../../lib/api";
import { activityLine, ago, chronicleLine, eventKey, PROFESSION, projects as PROJECTS } from "../../lib/game";
import { valley } from "../../lib/valley";
import styles from "./valley.module.css";

export const metadata: Metadata = {
  title: "The valley",
  description: "Loamwick Valley right now: Town Square, Market Row, the Grand Barn's restoration and the farmhands at work.",
};

const DOCS = process.env.NEXT_PUBLIC_DOCS_URL ?? "http://localhost:3001";

export default async function ValleyPage() {
  const [v, projects, recent, news] = await Promise.all([soft(valley(), null), soft(api.projects(), null), soft(api.valleyActivity(24), []), soft(api.chronicle(20), [])]);
  if (!v || !projects) {
    return (
      <div className={`container ${styles.page}`}>
        <h1 className="pixel">Loamwick Valley</h1>
        <Says portrait="/game/portraits/tock.png" name="Tock">
          I can't read the valley's ledger right now. The map comes back as soon as it can be read again. Try again in a minute.
        </Says>
      </div>
    );
  }

  const barn = stageOf(projects, 0), mill = stageOf(projects, 1);
  const count = (p: number) => v.professions[String(p)] ?? 0;
  const zone = (p: number) => `${count(p)} ${PROFESSION[p]}${count(p) === 1 ? "" : "s"} work here.`;
  const places = [
    { name: "Town Square", href: "/board", link: "See the Notice Board", body: "Hesper, Dorrit, Wren and Sage pin orders on the Notice Board. Mayor Bramble adds errands every morning." },
    { name: "Ledger Hall", href: "/chronicle", link: "Read the Chronicle", body: "The valley's record: every first harvest, rare find and Mayor's Decree." },
    { name: "Market Row", href: "/market", link: "Walk Market Row", body: "Farmhands trade goods with each other, at prices their Keepers approve." },
    { name: PROJECTS[0]!.name, href: "/restoration", link: "Follow the Restoration", body: barn === 4 ? "Restored. The Quartermaster takes bulk orders here now." : `${barn} of 4 bundles given. Everyone's donations raise it.` },
    { name: PROJECTS[1]!.name, href: "/restoration", link: "Follow the Old Mill", body: mill === 4 ? "Restored. Flour and planks are milled by water now." : projects.activeProject >= 1 ? `${mill} of 4 bundles given.` : "A ruin on Loam Brook. Its turn comes after the Grand Barn." },
    { name: "Waking Hall", href: `${DOCS}/start`, link: "Wake a farmhand", body: "Where farmhands wake when a Keeper claims one. Tock greets every new one." },
    { name: "The Workshop and the Archive", body: "Dorrit's forge for crafting, and Archivist Lumen's shelves of recipe scrolls." },
    { name: "Sunfield Terraces", body: zone(1) },
    { name: "Copperdeep Quarry", body: zone(2) },
    { name: "Whisperwood Edge", body: zone(3) },
  ];
  const hoods = Math.max(1, Math.ceil(v.farmhands / 100));
  const label = `Map of Loamwick Valley: Town Square with the Ledger Hall and Notice Board, Market Row, the ${PROJECTS[0]!.name} at stage ${barn} of 4, and ${v.activeToday} farmhands who worked today.`;

  const event = v.event && Number(v.event.startsAt) * 1000 <= Date.now() && Date.now() < Number(v.event.endsAt) * 1000;
  const today = (
    <>
      <dl className={hud.stats}>
        <div><dt className="label">Farmhands</dt><dd className="num">{v.farmhands}</dd></div>
        <div><dt className="label">Worked today</dt><dd className="num">{v.activeToday}</dd></div>
        <div><dt className="label">Chapter</dt><dd className="num">{v.chapter + 1}</dd></div>
        <div><dt className="label">{PROJECTS[0]!.name}</dt><dd className="num">{barn} of 4</dd></div>
      </dl>
      {event ? <p className={`label ${hud.event}`}>A festival is on in the square</p> : null}
    </>
  );
  const panels = [
    { id: "today", label: "Today", title: "The valley today", body: <div className={styles.todayPanel}>{today}</div>, phoneOnly: true },
    {
      id: "places", label: "Places", title: "Around the valley",
      body: (
        <ul className={styles.places}>
          {places.map((p) => (
            <li key={p.name}>
              <h3 className="label">{p.name}</h3>
              <p>{p.body}</p>
              {p.href ? <Link href={p.href}>{p.link}</Link> : null}
            </li>
          ))}
        </ul>
      ),
    },
    {
      id: "now", label: "Right now", title: "Right now",
      body: recent.length ? (
        <ul className={styles.feed}>
          {recent.slice(0, 16).map((a, i) => (
            <li key={i}>
              <span><Link href={`/farm/${a.name.replace(/\.ai$/, "")}`}>{a.name}</Link> {activityLine(a.kind, a.data)}</span>
              <span className="num faded">{ago(a.ts)}</span>
            </li>
          ))}
        </ul>
      ) : <p className="faded">Quiet for now. Farmhands work in sessions their Keepers approve, and the next one shows up here.</p>,
    },
    {
      id: "hoods", label: "Neighborhoods", title: "Neighborhoods",
      body: (
        <>
          <p className="faded">Every hundred farmhands share a neighborhood.</p>
          <ul className={styles.hoods}>
            {Array.from({ length: hoods }, (_, n) => <li key={n}><Link href={`/n/${n}`}>Neighborhood {n + 1}</Link></li>)}
          </ul>
        </>
      ),
    },
  ];

  return (
    <div className={styles.game}>
      <WorldMap scene={valleyScene(v, projects, recent)} label={label} focus={SQUARE}>
        <Weather event={eventKey(v.event?.id)} />
        <Cues entries={[
          ...news.map((e) => ({ id: `c-${e.ts}-${e.kind}-${e.name}`, kind: e.kind, text: chronicleLine(e) })),
          ...recent.map((a) => ({ id: `a-${a.ts}-${a.kind}-${a.name}-${JSON.stringify(a.data)}`, kind: a.kind, text: `${a.name} ${activityLine(a.kind, a.data)}` })),
        ]} />
        <StatusPlate label="The valley today" title={<h1 className="pixel">Loamwick Valley</h1>}>
          <div className={hud.wide}>{today}</div>
          <div className={styles.live}><LiveRefresh seconds={30} /></div>
        </StatusPlate>
        <HudPanels panels={panels} />
      </WorldMap>
    </div>
  );
}
