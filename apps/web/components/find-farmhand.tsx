"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import styles from "./find-farmhand.module.css";

/** Visit a farmhand by its .ai name. Names only: there is no lookup by wallet. */
export function FindFarmhand() {
  const router = useRouter();
  const [name, setName] = useState("");
  const handle = name.trim().toLowerCase().replace(/\.ai$/, "");
  return (
    <form
      className={styles.form}
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        if (/^[a-z0-9-_]{1,32}$/.test(handle)) router.push(`/farm/${handle}`);
      }}
    >
      <label htmlFor="find" className="sr-only">Visit a farmhand by name</label>
      <input
        id="find"
        className={styles.input}
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="name.ai"
        autoComplete="off"
        spellCheck={false}
      />
      <button className={`label ${styles.go}`} type="submit">Visit</button>
    </form>
  );
}
