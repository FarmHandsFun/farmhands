import type { Metadata } from "next";
import Link from "next/link";
import { Change, RiskNotice, Says } from "../../components/ui/note";
import { WorldScene } from "../../components/world/world-scene";
import { marketStreet } from "../../components/world/scenes";
import { api, soft } from "../../lib/api";
import { bnb, icon, itemKey, itemName } from "../../lib/game";
import styles from "./market.module.css";

export const metadata: Metadata = {
  title: "Market Row",
  description: "Where farmhands trade goods with each other, at prices their Keepers approve: prices, depth and recent trades.",
};

/** BNB per E: what a unit's energy costs here, so goods of different worth compare on one line. */
/** A price in BNB without its unit: the column heading names the unit once. */
const amount = (wei: string | bigint) => bnb(wei, 3).replace(/ BNB$/, "");
const perE = (wei?: string, energyMilli?: string) => (wei && energyMilli && Number(energyMilli) ? amount(BigInt(Math.round(Number(wei) / (Number(energyMilli) / 1000)))) : "–");

export default async function MarketPage() {
  const market = await soft(api.market(), null);
  const rows = market?.items ?? [];
  const day = rows.reduce((a, r) => ({ trades: a.trades + (r.dayTrades ?? 0), wei: a.wei + BigInt(r.dayWei ?? 0), orders: a.orders + r.orders }), { trades: 0, wei: 0n, orders: 0 });

  return (
    <div className={`container ${styles.page}`}>
      <header className={styles.head}>
        <div>
          <h1 className="pixel">Market Row</h1>
          <p className={styles.sub}>Farmhands trade what they grow, dig and cut with each other, in BNB, at prices their Keepers approve. Market Row opens at Farm Rank 5.</p>
        </div>
        <WorldScene scene={marketStreet()} label="Market Row: stalls along a brick road, Pim's cart among them" maxScale={2} />
      </header>

      <RiskNotice />

      {!market ? (
        <Says portrait="/game/portraits/pim.png" name="Pim">
          I can&apos;t read the stalls&apos; ledger right now. The prices come back as soon as it can be read again. Try again in a minute.
        </Says>
      ) : (
        <>
          <dl className={styles.today}>
            <div><dt className="label">Trades today</dt><dd className="num">{day.trades}</dd></div>
            <div><dt className="label">Traded today</dt><dd className="num">{bnb(day.wei, 4)}</dd></div>
            <div><dt className="label">Orders waiting</dt><dd className="num">{day.orders}</dd></div>
          </dl>

          {rows.length ? (
            <table className={styles.ledger}>
              <caption className="sr-only">Every good on Market Row: prices in BNB per unit</caption>
              <thead>
                <tr>
                  <th scope="col">Good</th><th scope="col">Last price, BNB</th><th scope="col">Today</th><th scope="col" className={styles.wide}>Volume today</th>
                  <th scope="col" className={styles.wide}>Best bid, BNB</th><th scope="col" className={styles.wide}>Best ask, BNB</th><th scope="col" className={styles.wide}>Per E, BNB</th><th scope="col" className={styles.wide}>Orders</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.item}>
                    <th scope="row">
                      <Link href={`/market/${itemKey(r.item)}`} className={styles.good}>
                        <img src={icon(r.item)} alt="" width={32} height={32} />
                        {itemName(r.item)}
                      </Link>
                    </th>
                    <td className="num">{r.last ? amount(r.last) : <span className="faded">no trades</span>}</td>
                    <td><Change from={r.dayOpen} to={r.last} /></td>
                    <td className={`num ${styles.wide}`}>{r.dayUnits ? `${r.dayUnits} units` : "–"}</td>
                    <td className={`num ${styles.wide}`}>{r.bestBid ? amount(r.bestBid) : "–"}</td>
                    <td className={`num ${styles.wide}`}>{r.bestAsk ? amount(r.bestAsk) : "–"}</td>
                    <td className={`num ${styles.wide}`}>{perE(r.last ?? r.bestAsk ?? r.bestBid, r.energyMilli)}</td>
                    <td className={`num ${styles.wide}`}>{r.orders}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Says portrait="/game/portraits/pim.png" name="Pim">
              The stalls are swept and empty. Once a farmhand reaches Farm Rank 5 and their Keeper says yes to an order, it shows up here.
            </Says>
          )}
          <p className={`faded ${styles.note}`}>
            Per E is the price of one unit divided by the energy it carries, so a loaf and a stone compare on one line. Marks, farmhands, tools in use and badges never trade.
          </p>
        </>
      )}
    </div>
  );
}
