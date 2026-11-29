"use client";

import { useEffect, useState } from "react";

/** One switch for the page's ambient motion (drifting clouds, the ticker): it runs longer than five seconds, so
 *  it can be paused (WCAG 2.2.2). Reduced motion stills it before anyone has to ask. */
export function MotionToggle({ className = "" }: { className?: string }) {
  const [still, setStill] = useState(false);
  useEffect(() => {
    document.documentElement.toggleAttribute("data-still", still);
    return () => document.documentElement.removeAttribute("data-still");
  }, [still]);
  return (
    <button type="button" className={`label ${className}`} aria-pressed={still} onClick={() => setStill((s) => !s)}>
      {still ? "Play motion" : "Pause motion"}
    </button>
  );
}
