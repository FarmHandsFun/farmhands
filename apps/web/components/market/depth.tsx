import { bnb } from "../../lib/game";
import styles from "./market.module.css";

type Level = { price: string; qty: number };

/** The book's top ten levels each side. Bids (who will buy, and at most what) and asks (who will sell, and at least
 *  what) sit in two labelled columns; a bar behind each row shows its size against the largest level. */
export function Depth({ bids, asks }: { bids: Level[]; asks: Level[] }) {
  const most = Math.max(1, ...bids.map((b) => b.qty), ...asks.map((a) => a.qty));
  const spread = bids[0] && asks[0] ? Number(asks[0].price) - Number(bids[0].price) : null;
  const side = (rows: Level[], kind: "bid" | "ask", title: string, empty: string) => (
    <div className={styles.side}>
      <table>
        <caption className="label">{title}</caption>
        <thead><tr><th scope="col">Price per unit</th><th scope="col">Units</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.price} style={{ "--fill": `${(r.qty / most) * 100}%` } as React.CSSProperties} className={kind === "bid" ? styles.bidRow : styles.askRow}>
              <td className="num">{bnb(r.price, 3)}</td>
              <td className="num">{r.qty}</td>
            </tr>
          ))}
          {rows.length === 0 ? <tr><td colSpan={2} className="faded">{empty}</td></tr> : null}
        </tbody>
      </table>
    </div>
  );
  return (
    <div className={styles.depth}>
      {side(bids, "bid", "Bids: buyers waiting", "No one is bidding yet.")}
      {side(asks, "ask", "Asks: sellers waiting", "No one is selling yet.")}
      <p className={`faded ${styles.spread}`}>
        {spread === null ? "The spread shows once both sides have orders." : <>Spread <span className="num">{bnb(BigInt(spread), 3)}</span> between the best bid and the best ask.</>}
      </p>
    </div>
  );
}
