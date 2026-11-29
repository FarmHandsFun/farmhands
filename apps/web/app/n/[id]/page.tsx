import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StatusPlate } from "../../../components/hud/status-plate";
import { HudPanels } from "../../../components/hud/hud-panels";
import hud from "../../../components/hud/hud.module.css";
import { LiveRefresh } from "../../../components/live-refresh";
import { Says } from "../../../components/ui/note";
import { neighborhoodFocus, neighborhoodScene } from "../../../components/world/neighborhood-scene";
import { WorldMap } from "../../../components/world/world-map";
import { api, soft } from "../../../lib/api";
import { PROFESSION } from "../../../lib/game";
import styles from "./neighborhood.module.css";

const idOf = (raw: string) => (/^\d{1,4}$/.test(raw) ? Number(raw) : null);

export async function generateMetadata({ params }: PageProps<"/n/[id]">): Promise<Metadata> {
  const id = idOf((await params).id);
  return id === null ? {} : { title: `Neighborhood ${id + 1}`, description: `The farms of Neighborhood ${id + 1} in the Farmhands valley.` };
}

export default async function NeighborhoodPage({ params }: PageProps<"/n/[id]">) {
  const id = idOf((await params).id);
  if (id === null) notFound();
  const [farms, next] = await Promise.all([soft(api.neighborhood(id), null), soft(api.neighborhood(id + 1), [])]);
  const title = `Neighborhood ${id + 1}`;

  if (!farms || farms.length === 0) {
    return (
      <div className={`container ${styles.page}`}>
        <h1 className="pixel">{title}</h1>
        {!farms ? (
          <Says portrait="/game/portraits/tock.png" name="Tock">I can&apos;t read this neighborhood right now. Try again in a minute.</Says>
        ) : (
          <Says portrait="/game/portraits/tock.png" name="Tock">No farms here yet. A neighborhood fills with the next hundred farmhands to wake up, in the order they wake.</Says>
        )}
        <p><Link href="/valley">Back to the valley</Link></p>
      </div>
    );
  }

  const count = (p: number) => farms.filter((f) => f.profession === p).length;
  const top = Math.max(...farms.map((f) => f.rank));
  const stats = (
    <dl className={hud.stats}>
      <div><dt className="label">Farms</dt><dd className="num">{farms.length} of 100</dd></div>
      {[1, 2, 3].map((p) => <div key={p}><dt className="label">{PROFESSION[p]}s</dt><dd className="num">{count(p)}</dd></div>)}
      <div><dt className="label">Highest rank</dt><dd className="num">{top}</dd></div>
    </dl>
  );
  const panels = [
    { id: "today", label: "At a glance", title: title, body: <div className={styles.todayPanel}>{stats}</div>, phoneOnly: true },
    {
      id: "farms", label: "Farms", title: `The farms of ${title}`,
      body: (
        <ol className={styles.farms}>
          {farms.map((f) => (
            <li key={f.name}>
              <img src={`/game/chars/farmhand_${["", "farmer", "miner", "woodcutter"][f.profession]}/south.png`} alt="" width={48} height={48} loading="lazy" />
              <Link href={`/farm/${f.name.replace(/\.ai$/, "")}`}>{f.name}</Link>
              <span className="faded">{PROFESSION[f.profession]} · Rank {f.rank}</span>
            </li>
          ))}
        </ol>
      ),
    },
    {
      id: "around", label: "Nearby", title: "Other neighborhoods",
      body: (
        <ul className={styles.around}>
          {id > 0 ? <li><Link href={`/n/${id - 1}`}>Neighborhood {id}</Link></li> : null}
          {next.length ? <li><Link href={`/n/${id + 1}`}>Neighborhood {id + 2}</Link></li> : null}
          <li><Link href="/valley">The valley</Link></li>
        </ul>
      ),
    },
  ];
  const label = `Map of ${title}: ${farms.length} farms in the order they were claimed, each with its cottage, work bed and farmhand. Every farm is also listed in the Farms panel.`;

  return (
    <div className={styles.game}>
      <WorldMap scene={neighborhoodScene(farms)} label={label} focus={neighborhoodFocus(farms.length)}>
        <StatusPlate label={title} title={<div><p className={`label ${styles.kicker}`}>Every hundred farmhands share a neighborhood</p><h1 className="pixel">{title}</h1></div>}>
          <div className={hud.wide}>{stats}</div>
          <div className={styles.live}><LiveRefresh seconds={60} /></div>
        </StatusPlate>
        <HudPanels panels={panels} />
      </WorldMap>
    </div>
  );
}
