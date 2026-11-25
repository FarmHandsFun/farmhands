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
    <span className={styles.ember} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)} aria-label="Ember">
      <span className={styles.emberSegs} aria-hidden>
        {Array.from({ length: 10 }, (_, i) => <span key={i} className={i < lit ? styles.lit : ""} />)}
      </span>
      <span className="num">{Math.round(value)}/100</span>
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
