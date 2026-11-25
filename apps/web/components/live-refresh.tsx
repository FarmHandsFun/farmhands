"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import styles from "./live-refresh.module.css";

/** Re-reads the page's data every `seconds` while the tab is visible: farms grow while you watch. The button
 *  stops it (WCAG 2.2.2: anything updating on its own can be paused). */
export function LiveRefresh({ seconds = 30 }: { seconds?: number }) {
  const router = useRouter();
  const [live, setLive] = useState(true);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => document.visibilityState === "visible" && router.refresh(), seconds * 1000);
    return () => clearInterval(t);
  }, [router, seconds, live]);
  return (
    <button type="button" className={`label ${styles.toggle}`} aria-pressed={!live} onClick={() => setLive(!live)}>
      <span className={live ? styles.dotLive : styles.dot} aria-hidden="true" />
      {live ? "Live: pause updates" : "Paused: resume updates"}
    </button>
  );
}
