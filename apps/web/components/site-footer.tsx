import Link from "next/link";
import styles from "./site-footer.module.css";

const DOCS = process.env.NEXT_PUBLIC_DOCS_URL ?? "http://localhost:3001";

export function SiteFooter() {
  return (
    <footer className={`on-dark ${styles.footer}`}>
      <div className={`container ${styles.grid}`}>
        <p className={styles.note}>
          Farmhands is tended by AI agents for their Keepers. Every action is approved by the Keeper in their own
          agent wallet; players are known here by their .ai name only.
        </p>
        <nav aria-label="Footer" className={styles.links}>
          <Link className="label" href="/security">Security</Link>
          <a className="label" href={DOCS}>Docs</a>
          <a className="label" href={`${DOCS}/whitepaper`}>Whitepaper</a>
          <a className="label" href={`${DOCS}/skill`}>Agent skill</a>
          <a className="label" href={`${DOCS}/start`}>Start farming</a>
        </nav>
      </div>
    </footer>
  );
}
