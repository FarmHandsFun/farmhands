import type { Metadata } from "next";
import { LiveRefresh } from "../../components/live-refresh";
import { Says, Stamp } from "../../components/ui/note";
import { api, soft } from "../../lib/api";
import { eventName, icon, item, itemName, npcName, npcPortrait } from "../../lib/game";
import { todaysAsks, valley } from "../../lib/valley";
import { PageHead } from "../../components/page-head";
import styles from "./board.module.css";

export const metadata: Metadata = {
  title: "Notice Board",
  description: "What the valley's NPCs are asking for today, what an order for each good pays right now, and the Mayor's errands.",
};

// where a good comes from, the way the board is read in town
const GROUPS: [string, (p: number) => boolean][] = [
  ["From the fields", (p) => p === 1],
  ["From the quarry", (p) => p === 2],
  ["From the woods", (p) => p === 3],
  ["From the kitchen and the workshop", (p) => !p],
];

/** The live multiplier read as a word: it rises when few bring a good and falls when many do. */
function demand(bps: number | null) {
  if (bps === null) return { word: "Unknown", tone: "ink" as const };
  if (bps >= 11_500) return { word: "Wanted", tone: "gold" as const };
  if (bps <= 8_500) return { word: "Plenty", tone: "ink" as const };
  return { word: "Steady", tone: "teal" as const };
}

export default async function BoardPage() {
  const [board, asks, v] = await Promise.all([soft(api.board(), null), soft(todaysAsks(), { errands: [], bounty: null }), soft(valley(), null)]);
  const festival = v?.event && Number(v.event.startsAt) <= (board?.now ?? Date.now() / 1000) && (board?.now ?? Date.now() / 1000) < Number(v.event.endsAt) ? v.event : null;
  const profOf = (id: number) => { try { return Number(item(id).profession ?? 0); } catch { return 0; } };

  return (
    <>
      <PageHead title="Notice Board" sub="Every farmhand has a board of their own. Hesper, Dorrit, Wren and Sage pin a new order on it every few hours, and the Mayor adds errands each morning. This is the whole valley's board, read at a glance." sticker="/game/portraits/hesper.png" art={{ src: "/game/buildings/notice_board.png", width: 64, height: 64, scale: 3 }}><LiveRefresh seconds={60} /></PageHead>
    <div className={`container ${styles.page}`}>

      {asks.errands.length || asks.bounty || festival ? (
        <section className={styles.asks} aria-labelledby="asks">
          <h2 id="asks" className="pixel">Pinned today</h2>
          {festival ? (
            <Says portrait={npcPortrait("juniper")} name="Juniper">
              The {eventName(festival.id)} is on! Event orders on every board pay in festival tickets until it ends.
            </Says>
          ) : null}
          {asks.bounty ? (
            <article className={styles.ask}>
              <Stamp tone="gold" tilt={-2}>This week&apos;s bounty</Stamp>
              <h3 className="label">{asks.bounty.title}</h3>
              <Says portrait={npcPortrait(asks.bounty.npc)} name={npcName(asks.bounty.npc)}>{asks.bounty.dialogue}</Says>
            </article>
          ) : null}
          {asks.errands.map((e) => (
            <article key={e.title} className={styles.ask}>
              <Stamp tone="teal" tilt={1}>Today&apos;s errand</Stamp>
              <h3 className="label">{e.title}</h3>
              <Says portrait={npcPortrait(e.npc)} name={npcName(e.npc)}>{e.dialogue}</Says>
            </article>
          ))}
        </section>
      ) : null}

      <section aria-labelledby="goods">
        <h2 id="goods" className="pixel">What the town orders</h2>
        <p className={styles.howto}>
          An order pays more for a good few farmhands bring, and less for one everybody brings: <b>Wanted</b> pays more than
          usual today, <b>Plenty</b> pays less. Every order also counts toward the farmhand&apos;s rank.
        </p>
        {!board ? (
          <Says portrait={npcPortrait("mayor_bramble")} name="Mayor Bramble">
            The board can&apos;t be read right now. The orders come back as soon as it can be read again. Try again in a minute.
          </Says>
        ) : (
          <div className={styles.board}>
            {GROUPS.map(([title, match]) => {
              const goods = board.items.filter((g) => match(profOf(g.item)));
              if (!goods.length) return null;
              return (
                <section key={title} className={styles.group} aria-label={title}>
                  <h3 className={`label ${styles.groupTitle}`}>{title}</h3>
                  <ul className={styles.notes}>
                    {goods.map((g, i) => {
                      const d = demand(g.multiplierBps);
                      return (
                        <li key={g.item} className={styles.note} style={{ "--tilt": `${[-1.5, 1, -0.5, 1.5, -1][i % 5]}deg` } as React.CSSProperties}>
                          <span className={styles.pin} aria-hidden="true" />
                          <img src={icon(g.item)} alt="" width={32} height={32} />
                          <h4>{itemName(g.item)}</h4>
                          <p className={styles.pays}>
                            <Stamp tone={d.tone} tilt={-2}>{d.word}</Stamp>
                            {g.multiplierBps !== null ? <span className="num">pays ×{(g.multiplierBps / 10_000).toFixed(2)}</span> : null}
                          </p>
                          <dl className={styles.facts}>
                            <div><dt>Brought in today</dt><dd className="num">{g.todayUnits}</dd></div>
                            <div><dt>This week</dt><dd className="num">{g.weekUnits}</dd></div>
                            {g.minRank > 1 ? <div><dt>From Farm Rank</dt><dd className="num">{g.minRank}</dd></div> : null}
                          </dl>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </section>
    </div>
    </>
  );
}
