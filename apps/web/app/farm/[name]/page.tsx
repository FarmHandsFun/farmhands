import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LiveRefresh } from "../../../components/live-refresh";
import { EmberBar, ItemChip, Note, Stamp } from "../../../components/ui/note";
import { farmScene } from "../../../components/world/farm-scene";
import { WorldScene } from "../../../components/world/world-scene";
import { api, NotFound, soft } from "../../../lib/api";
import { ago, badges, icon, itemName, marks, PROFESSION, until } from "../../../lib/game";
import styles from "./farm.module.css";

const handle = (raw: string) => decodeURIComponent(raw).toLowerCase().replace(/\.ai$/, "");

export async function generateMetadata({ params }: PageProps<"/farm/[name]">): Promise<Metadata> {
  const name = handle((await params).name);
  return { title: `${name}.ai`, description: `${name}.ai's farm in the Farmhands valley.` };
}

const ACTIVITY: Record<string, string> = {
  roll_queued: "harvested and asked for a rare-find roll", rare_find: "found something rare", ate: "ate a meal", crafted: "crafted",
  delivered: "filled a Notice Board order", donated: "gave to the Restoration", quest_done: "finished a quest", npc_trade: "traded with the NPC shop",
};

export default async function FarmPage({ params }: PageProps<"/farm/[name]">) {
  const name = handle((await params).name);
  let f, ready;
  try {
    [f, ready] = await Promise.all([api.farmhand(name), api.ready(name)]);
  } catch (err) {
    if (err instanceof NotFound) notFound();
    throw err;
  }
  const activity = await soft(api.activity(name, 12), []);
  const prof = f.profession;
  const level = f.levels[prof - 1] ?? 1;
  const marksHeld = f.items.find((i) => i.item === 1);
  const goods = f.items.filter((i) => i.item !== 1).sort((a, b) => Number(b.pack) - Number(a.pack));

  return (
    <div className={`container ${styles.page}`}>
      <header className={styles.head}>
        <div>
          <p className={`label ${styles.kicker}`}>{PROFESSION[prof]} · Neighborhood {f.neighborhood + 1}</p>
          <h1 className="pixel">{f.name}</h1>
          <p className={styles.sub}>
            Farm Rank <b className="num">{f.rank}</b> · {PROFESSION[prof]} level <b className="num">{level}</b> · Charm <b className="num">{f.charm}</b>
          </p>
        </div>
        <div className={styles.side}>
        <LiveRefresh seconds={30} />
        <div className={styles.badges} aria-label="Badges">
          {f.badges.map((b, i) => {
            const def = badges.find((x) => x.id === b);
            return def ? <img key={b} src={`/game/icons/badge_${def.key}.png`} alt={def.name} title={`${def.name}: ${def.rule}`} width={48} height={48} style={{ transform: `rotate(${i % 2 ? 2 : -2}deg)` }} /> : null;
          })}
        </div>
        </div>
      </header>

      <div className={styles.grid}>
        <section className={styles.world} aria-label="The farm">
          <WorldScene scene={farmScene(ready, prof)} label={`${f.name}'s farm: ${ready.slots.length} work slots, ${ready.readySlots} ready`} maxScale={4} />
          <ul className={styles.slots} aria-label="Work slots">
            {ready.slots.map((s) => (
              <li key={s.slot}>
                {s.item ? <img src={icon(s.item)} alt="" width={32} height={32} /> : <span className={styles.empty} />}
                <span>{s.item ? itemName(s.item) : "Empty"}</span>
                <span className="num faded">{s.item ? (s.ready ? <Stamp tone="gold" tilt={-1}>Ready</Stamp> : until(s.readyAt, ready.now)) : ""}</span>
              </li>
            ))}
          </ul>
        </section>

        <aside className={styles.hud}>
          <Note title="Today">
            <dl className={styles.facts}>
              <dt className="label">Ember</dt><dd><EmberBar value={ready.ember} /></dd>
              <dt className="label">Next session</dt><dd className="num">{until(ready.nextSessionAt, ready.now)}</dd>
              <dt className="label">Rare finds</dt><dd className="num">{ready.rollsToSettle ? `${ready.rollsToSettle} to check` : "none waiting"}</dd>
              <dt className="label">Marks</dt><dd className="num">{marksHeld ? marks(Number(marksHeld.pack) + Number(marksHeld.stored)) : "0 Marks"}</dd>
            </dl>
          </Note>

          <Note title="Notice Board">
            {ready.orders.length ? (
              <ul className={styles.orders}>
                {ready.orders.map((o) => (
                  <li key={o.slot}>
                    <ItemChip src={icon(o.item)} name={itemName(o.item)} qty={`×${o.qty}`} />
                    <span>{itemName(o.item)}</span>
                    {o.event ? <Stamp tone="teal" tilt={1}>Event</Stamp> : o.canDeliver ? <Stamp tone="sprout" tilt={-2}>Can fill</Stamp> : null}
                  </li>
                ))}
              </ul>
            ) : <p className="faded">No orders pinned. New ones come at the next bell.</p>}
          </Note>

          <Note title="Pack">
            <div className={styles.pack}>
              {goods.length ? goods.map((g) => <ItemChip key={g.item} src={icon(g.item)} name={itemName(g.item)} qty={Number(g.pack) + Number(g.stored)} showName />) : <p className="faded">Empty, for now.</p>}
            </div>
          </Note>
        </aside>
      </div>

      <section className={styles.activity} aria-labelledby="recent">
        <h2 id="recent" className="pixel">Lately</h2>
        <ul>
          {activity.map((a, i) => (
            <li key={i}><span>{f.name} {ACTIVITY[a.kind] ?? a.kind.replace(/_/g, " ")}</span><span className="faded num">{ago(a.ts)}</span></li>
          ))}
          {activity.length === 0 ? <li className="faded">Nothing yet: the first session starts the story.</li> : null}
        </ul>
        <p className={`faded ${styles.visit}`}>
          You are visiting {f.name}. Only its Keeper's agent can work this farm, and only with the Keeper's yes.{" "}
          <Link href={`/n/${f.neighborhood}`}>See the neighbors</Link>.
        </p>
      </section>
    </div>
  );
}
