"use client";

import { useRef, useState } from "react";
import styles from "./hud.module.css";

/** HUD buttons that each open a side panel over the world. A native modal <dialog> gives focus trapping, Escape
 *  and focus return for free; the panels' content is rendered on the server and handed in. */
export function HudPanels({ panels }: { panels: { id: string; label: string; title: string; body: React.ReactNode; phoneOnly?: boolean }[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState<string | null>(null);
  const show = (id: string) => {
    setOpen(id);
    if (!dialog.current?.open) dialog.current?.showModal();
  };
  const panel = panels.find((p) => p.id === open);
  return (
    <>
      <nav className={styles.menu} aria-label="Valley panels">
        {panels.map((p) => (
          <button key={p.id} type="button" className={`label ${styles.menuBtn} ${p.phoneOnly ? styles.phoneOnly : ""}`} aria-haspopup="dialog" onClick={() => show(p.id)}>{p.label}</button>
        ))}
      </nav>
      <dialog
        ref={dialog}
        className={styles.sheet}
        aria-labelledby="hud-sheet-title"
        onClose={() => setOpen(null)}
        onClick={(e) => { if (e.target === dialog.current) dialog.current.close(); }}
      >
        <div className={`on-dark ${styles.sheetHead}`}>
          <h2 id="hud-sheet-title" className="pixel">{panel?.title}</h2>
          <button type="button" className={`label ${styles.close}`} onClick={() => dialog.current?.close()}>Close</button>
        </div>
        <div className={styles.sheetBody}>{panel?.body}</div>
      </dialog>
    </>
  );
}
