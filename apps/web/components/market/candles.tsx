"use client";

import { useEffect, useRef, useState } from "react";
import type { Candle } from "../../lib/api";
import styles from "./market.module.css";

const H = 260, PAD = { top: 12, right: 96, bottom: 28, left: 8 };
const price = (wei: number) => `${(wei / 1e18).toLocaleString("en", { maximumSignificantDigits: 3 })}`;
const hourLabel = (s: string) => new Date(Number(s) * 1000).toISOString().slice(11, 16);
const dayLabel = (s: string) => new Date(Number(s) * 1000).toISOString().slice(5, 10);

/** Hourly candles, price per unit in BNB. A rising hour is a hollow blue body, a falling one a filled clay body, so
 *  the shape carries direction as well as the colour. Hover or the arrow keys read any hour out; the table below
 *  holds every number. */
export function Candles({ candles: all, item, from, hours }: { candles: Candle[]; item: string; from: number; hours: number }) {
  // the axis is real time: one slot per hour of the window, so an hour without trades shows as a gap
  const candles = all.filter((c) => Number(c.hour) >= from && Number(c.hour) < from + hours * 3600);
  const slotOf = (c: Candle) => Math.round((Number(c.hour) - from) / 3600);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState<number | null>(null);

  // the plot only mounts once the window has a trade, so the observer follows it in and out
  const empty = candles.length === 0;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setWidth(el.clientWidth);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [empty]);

  if (candles.length === 0) return <p className="faded">No trades in this window, so no price history to draw. The first trade starts the chart.</p>;

  const lows = candles.map((c) => Number(c.low)), highs = candles.map((c) => Number(c.high));
  const min = Math.min(...lows), max = Math.max(...highs);
  const pad = (max - min) * 0.08 || max * 0.05;
  const lo = min - pad, hi = max + pad;
  const plotW = Math.max(0, width - PAD.left - PAD.right), plotH = H - PAD.top - PAD.bottom;
  const slot = plotW / hours;
  const body = Math.max(3, Math.min(14, slot * 0.6));
  const y = (wei: number) => PAD.top + (1 - (wei - lo) / (hi - lo)) * plotH;
  const x = (i: number) => PAD.left + slot * slotOf(candles[i]!) + slot / 2;
  const xHour = (h: number) => PAD.left + slot * h + slot / 2;
  const ticks = Array.from({ length: 4 }, (_, i) => lo + ((hi - lo) * (i + 0.5)) / 4);
  const every = Math.max(1, Math.ceil(hours / Math.max(1, Math.floor(plotW / 72))));
  const hourAt = (h: number) => String(from + h * 3600);
  const cur = at === null ? null : candles[at]!;

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const i = at ?? candles.length - 1;
    setAt(Math.max(0, Math.min(candles.length - 1, i + (e.key === "ArrowLeft" ? -1 : 1))));
  };

  return (
    <figure className={styles.chart}>
      <div
        ref={box}
        className={styles.plot}
        tabIndex={0}
        role="img"
        aria-label={`${item}: hourly price chart over the last ${hours} hours, ${candles.length} with trades, from ${price(Number(candles[0]!.open))} to ${price(Number(candles.at(-1)!.close))} BNB. Arrow keys read each hour.`}
        onKeyDown={onKey}
        onMouseLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
      >
        {width > 0 ? (
          <svg width={width} height={H} aria-hidden="true">
            {ticks.map((t) => (
              <g key={t}>
                <line x1={PAD.left} x2={PAD.left + plotW} y1={y(t)} y2={y(t)} className={styles.grid} />
                <text x={PAD.left + plotW + 8} y={y(t) + 4} className={styles.axis}>{price(t)}</text>
              </g>
            ))}
            {candles.map((c, i) => {
              const o = Number(c.open), cl = Number(c.close), up = cl >= o;
              const top = y(Math.max(o, cl)), h = Math.max(2, Math.abs(y(o) - y(cl)));
              return (
                <g key={c.hour} className={up ? styles.rise : styles.fall} opacity={at === null || at === i ? 1 : 0.45}>
                  <line x1={x(i)} x2={x(i)} y1={y(Number(c.high))} y2={y(Number(c.low))} strokeWidth={2} />
                  <rect x={x(i) - body / 2} y={top} width={body} height={h} rx={1} strokeWidth={2} />
                  {/* the hit target is the whole hour's column, far bigger than the mark */}
                  <rect x={PAD.left + slot * slotOf(c) - Math.max(0, (12 - slot) / 2)} y={PAD.top} width={Math.max(slot, 12)} height={plotH} fill="transparent" stroke="none" onMouseEnter={() => setAt(i)} />
                </g>
              );
            })}
            {Array.from({ length: hours }, (_, h) => (h % every === 0 ? (
              <text key={`t${h}`} x={xHour(h)} y={H - 8} textAnchor="middle" className={styles.axis}>
                {h === 0 || hourLabel(hourAt(h)) === "00:00" ? dayLabel(hourAt(h)) : hourLabel(hourAt(h))}
              </text>
            ) : null))}
          </svg>
        ) : null}
        {cur ? (
          <div className={styles.tip} style={{ left: Math.min(Math.max(x(at!) - 90, 0), Math.max(0, width - 196)) }}>
            <b className="label">{dayLabel(cur.hour)} {hourLabel(cur.hour)} UTC</b>
            <span>Open</span><span className="num">{price(Number(cur.open))}</span>
            <span>High</span><span className="num">{price(Number(cur.high))}</span>
            <span>Low</span><span className="num">{price(Number(cur.low))}</span>
            <span>Close</span><span className="num">{price(Number(cur.close))}</span>
            <span>Traded</span><span className="num">{Number(cur.volume)} units</span>
          </div>
        ) : null}
      </div>
      <figcaption className={styles.caption}>
        <span><span className={styles.keyRise} aria-hidden="true" /> hour closed higher</span>
        <span><span className={styles.keyFall} aria-hidden="true" /> hour closed lower</span>
        <span className="faded">Price per unit in BNB, hourly, UTC</span>
      </figcaption>
      <p className="sr-only" role="status">{cur ? `${dayLabel(cur.hour)} ${hourLabel(cur.hour)}: opened ${price(Number(cur.open))}, high ${price(Number(cur.high))}, low ${price(Number(cur.low))}, closed ${price(Number(cur.close))} BNB, ${cur.volume} units.` : ""}</p>
      <details className={styles.table}>
        <summary className="label">Show the hours as a table</summary>
        <table>
          <caption className="sr-only">{item}: hourly prices in BNB per unit</caption>
          <thead><tr><th scope="col">Hour (UTC)</th><th scope="col">Open</th><th scope="col">High</th><th scope="col">Low</th><th scope="col">Close</th><th scope="col">Units</th></tr></thead>
          <tbody>
            {[...candles].reverse().map((c) => (
              <tr key={c.hour}>
                <th scope="row" className="num">{dayLabel(c.hour)} {hourLabel(c.hour)}</th>
                <td className="num">{price(Number(c.open))}</td><td className="num">{price(Number(c.high))}</td>
                <td className="num">{price(Number(c.low))}</td><td className="num">{price(Number(c.close))}</td>
                <td className="num">{Number(c.volume)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
