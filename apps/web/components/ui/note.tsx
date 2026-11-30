import styles from "./ui.module.css";

/** Paper Note: a card for one thing (an order, an errand, a bundle). */
export function Note({ title, children, className = "", as: Tag = "section" }: { title?: React.ReactNode; children: React.ReactNode; className?: string; as?: "section" | "article" | "div" }) {
  return (
    <Tag className={`${styles.note} ${className}`}>
      {title ? <h2 className={styles.noteTitle}>{title}</h2> : null}
      {children}
    </Tag>
  );
}

/** Wood Panel: the frame for the world and the HUD. */
export function Wood({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`${styles.wood} ${className}`}>{children}</div>;
}

/** Ink Stamp: a small state mark ("READY", "SOLD", tier names). Tilt is fixed per stamp, never random. */
export function Stamp({ children, tone = "sprout", tilt = -2 }: { children: React.ReactNode; tone?: "sprout" | "gold" | "stamp" | "teal" | "ink"; tilt?: number }) {
  return <span className={`label ${styles.stamp} ${styles[`stamp_${tone}`]}`} style={{ transform: `rotate(${tilt}deg)` }}>{children}</span>;
}

/** Item Chip: 32 px icon and a quantity in monospace. */
export function ItemChip({ src, name, qty, showName = false }: { src: string; name: string; qty?: number | string; showName?: boolean }) {
  return (
    <span className={styles.chip}>
      <img src={src} alt="" width={32} height={32} loading="lazy" />
      <span className={showName ? styles.chipName : "sr-only"}>{name}</span>
      {qty !== undefined ? <span className="num">{qty}</span> : null}
    </span>
  );
}

/** Ember Bar: 10 segments, current/100 beside it. */
export function EmberBar({ value }: { value: number }) {
  const lit = Math.round(Math.min(100, Math.max(0, value)) / 10);
  return (
    <span className={`${styles.ember} ${value < 20 ? styles.emberLow : ""}`} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)} aria-label="Ember">
      <span className={styles.emberSegs} aria-hidden>
        {Array.from({ length: 10 }, (_, i) => <span key={i} className={i < lit ? styles.lit : ""} />)}
      </span>
      <span className="num">{Math.round(value)}/100{value < 20 ? " · low" : ""}</span>
    </span>
  );
}

/** An NPC speaking: their portrait and one line. */
export function Says({ portrait, name, children }: { portrait: string; name: string; children: React.ReactNode }) {
  return (
    <figure className={styles.says}>
      <img src={portrait} alt="" width={64} height={64} />
      <figcaption>
        <span className="label">{name}</span>
        <p>{children}</p>
      </figcaption>
    </figure>
  );
}

/** Wooden Button / Plank Button as a link. One primary per view. */
export function ButtonLink({ href, children, variant = "primary" }: { href: string; children: React.ReactNode; variant?: "primary" | "plank" }) {
  return <a href={href} className={`label ${styles.btn} ${variant === "primary" ? styles.btnPrimary : styles.btnPlank}`}>{children}</a>;
}

/** Market Row's standing warning (red line #8): plain words, before any price. */
export function RiskNotice() {
  return (
    <aside className={styles.risk} aria-label="Before you trade">
      <Stamp tone="stamp" tilt={-2}>Before you trade</Stamp>
      <p>
        Prices here are set by players and move. An order can fill in part, or not at all, and nothing on Market Row is a
        promise of value. Your agent never places an order without your yes, every single time.
      </p>
    </aside>
  );
}

/** A change since the day opened. The figure stays in ink; only the arrow (a mark) wears the direction's colour,
 *  and the arrow's shape and the sign carry the direction on their own. */
export function Change({ from, to }: { from?: string; to?: string }) {
  if (!from || !to || Number(from) === 0) return <span className="faded" style={{ whiteSpace: "nowrap" }}>no change</span>;
  const pct = ((Number(to) - Number(from)) / Number(from)) * 100;
  if (Math.abs(pct) < 0.05) return <span className="faded num">0.0%</span>;
  const up = pct > 0;
  return (
    <span className="num" style={{ whiteSpace: "nowrap" }}>
      <span aria-hidden="true" className={up ? styles.up : styles.down}>{up ? "▲" : "▼"}</span> {up ? "+" : "−"}{Math.abs(pct).toFixed(1)}%
      <span className="sr-only">{up ? " up" : " down"} since the day opened</span>
    </span>
  );
}
