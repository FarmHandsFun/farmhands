import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Candles } from "../../../components/market/candles";
import { Depth } from "../../../components/market/depth";
import { LiveRefresh } from "../../../components/live-refresh";
import { PageHead } from "../../../components/page-head";
import { Change, RiskNotice } from "../../../components/ui/note";
import { api, soft } from "../../../lib/api";
import { ago, bnb, icon, items } from "../../../lib/game";
import styles from "../market.module.css";
import { shareMeta } from "../../../lib/share";

const byKey = (key: string) => items.find((i) => i.key === decodeURIComponent(key).toLowerCase() && i.tradable);

export async function generateMetadata({ params }: PageProps<"/market/[item]">): Promise<Metadata> {
  const it = byKey((await params).item);
  if (!it) return {};
  const description = `${it.name}: price history, the order book and recent trades on Market Row.`;
  return {
    title: `${it.name} on Market Row`, description,
    ...shareMeta(`${it.name} on Market Row · Farmhands`, description, `/market/${it.key}/card`, "An item on Market Row: its last price and what it carries in energy"),
  };
}

const RANGES = { "24h": 24, "7d": 168 } as const;

export default async function MarketItemPage({ params, searchParams }: PageProps<"/market/[item]">) {
  const it = byKey((await params).item);
  const range = (await searchParams).range === "7d" ? "7d" : "24h";
  if (!it) notFound();
  const [book, candles, market] = await Promise.all([soft(api.book(it.id), null), soft(api.candles(it.id), []), soft(api.market(), null)]);
  const row = market?.items.find((r) => r.item === it.id);
  const now = market?.now ?? Date.now() / 1000;
  const energy = Number(it.energyMilli) / 1000;
  const last = row?.last;
  const hours = RANGES[range];
  const from = Math.floor(now / 3600) * 3600 - (hours - 1) * 3600; // the window ends with the current hour, in chain time

  return (
    <>
    <PageHead
      title={it.name}
      sticker="/game/portraits/pim.png"
      art={{ src: icon(it.id), width: 32, height: 32, scale: 4 }}
    >
      <p className={styles.quote}>
        <strong>{last ? bnb(last, 3) : "No trades yet"}</strong>
        {last ? <Change from={row?.dayOpen} to={last} /> : null}
        <span className="faded">
          Carries {energy} E{last ? <>, so <span className="num">{bnb(BigInt(Math.round(Number(last) / energy)), 3)}</span> per E</> : null}
        </span>
      </p>
      <Link href="/market" className={`label ${styles.back}`}>Back to Market Row</Link>
    </PageHead>
    <div className={`container ${styles.page}`}>
      <RiskNotice />
      <div className={styles.live}><LiveRefresh seconds={30} /></div>

      <section className={styles.section} aria-labelledby="price">
        <div className={styles.sectionHead}>
          <h2 id="price" className="pixel">Price</h2>
          <nav aria-label="Time range" className={styles.ranges}>
            {(Object.keys(RANGES) as (keyof typeof RANGES)[]).map((r) => (
              <Link key={r} href={r === "24h" ? `/market/${it.key}` : `/market/${it.key}?range=${r}`} aria-current={r === range ? "page" : undefined} className="label">
                {r === "24h" ? "24 hours" : "7 days"}
              </Link>
            ))}
          </nav>
        </div>
        <Candles candles={candles} item={it.name} from={from} hours={hours} />
      </section>

      <section className={styles.section} aria-labelledby="book">
        <h2 id="book" className="pixel">Order book</h2>
        {book ? <Depth bids={book.bids} asks={book.asks} /> : <p className="faded">The book can&apos;t be read right now. Try again in a minute.</p>}
      </section>

      <section className={styles.section} aria-labelledby="tape">
        <h2 id="tape" className="pixel">Recent trades</h2>
        {book?.trades.length ? (
          <ul className={styles.tape}>
            {book.trades.map((t, i) => (
              <li key={i}>
                <span>
                  <Link href={`/farm/${t.buyer.replace(/\.ai$/, "")}`}>{t.buyer}</Link> bought {t.qty} from{" "}
                  <Link href={`/farm/${t.seller.replace(/\.ai$/, "")}`}>{t.seller}</Link>
                </span>
                <span className="num">{bnb(t.price, 3)} each</span>
                <span className="num faded">{ago(t.ts, now)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="faded">No one has traded {it.name.toLowerCase()} yet.</p>
        )}
      </section>
    </div>
    </>
  );
}
