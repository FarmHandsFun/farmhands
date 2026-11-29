"use client";

import { useEffect, useId, useState } from "react";
import styles from "./hud.module.css";

const KEY = "farmhands.statusPlate";

/** The plate in a world's top-left corner: its title always shows, the numbers under it fold away so the map can
 *  be seen whole. The choice is remembered on this device, and a blocked storage just means it starts open. */
export function StatusPlate({ label, title, children }: { label: string; title: React.ReactNode; children: React.ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(true);
  useEffect(() => {
    try { if (localStorage.getItem(KEY) === "closed") setOpen(false); } catch { /* storage blocked: start open */ }
  }, []);
  const toggle = () => {
    setOpen((o) => {
      try { localStorage.setItem(KEY, o ? "closed" : "open"); } catch { /* not remembered, still toggles */ }
      return !o;
    });
  };
  return (
    <section className={`on-dark ${styles.status}`} aria-label={label}>
      <div className={styles.statusHead}>
        {title}
        <button type="button" className={`label ${styles.fold}`} aria-expanded={open} aria-controls={id} onClick={toggle}>
          {open ? "Hide" : "Show"}
        </button>
      </div>
      <div id={id} hidden={!open}>{children}</div>
    </section>
  );
}
