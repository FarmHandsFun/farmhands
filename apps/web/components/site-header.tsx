import Link from "next/link";
import { FindFarmhand } from "./find-farmhand";
import styles from "./site-header.module.css";

const NAV = [
  { href: "/valley", label: "Valley" },
  { href: "/market", label: "Market Row" },
  { href: "/board", label: "Notice Board" },
  { href: "/restoration", label: "Restoration" },
  { href: "/leaderboards", label: "Leaderboards" },
  { href: "/chronicle", label: "Chronicle" },
];

export function SiteHeader() {
  return (
    <header className={`on-dark ${styles.bar}`}>
      <a className="label skip" href="#main">Skip to the valley</a>
      <div className={styles.inner}>
        <Link href="/" className={styles.logo} aria-label="Farmhands home">
          <img src="/game/brand/logo.png" alt="" width={136} height={42} />
        </Link>
        <nav aria-label="Main" className={styles.nav}>
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className={`label ${styles.link}`}>{n.label}</Link>
          ))}
        </nav>
        <FindFarmhand />
      </div>
    </header>
  );
}
