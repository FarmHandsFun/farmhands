import type { Metadata } from "next";
import Link from "next/link";
import { loadEnv } from "@farmhands/cli/env";
import { LiveRefresh } from "../../components/live-refresh";
import { Says, Stamp } from "../../components/ui/note";
import { api, soft, type Governance } from "../../lib/api";
import { until } from "../../lib/game";
import { PageHead } from "../../components/page-head";
import styles from "./security.module.css";

export const metadata: Metadata = { title: "Security", description: "What the Farmhands contracts allow, who holds each key, and every change waiting in the 48-hour timelock." };

// what each role lets its holder do, in a player's words
const POWER: Record<string, string> = {
  DEFAULT_ADMIN_ROLE: "grant and take away roles",
  GUARDIAN_ROLE: "pause in an emergency",
  PROPOSER_ROLE: "schedule a change, which then waits 48 hours",
  EXECUTOR_ROLE: "run a change once its 48 hours are up",
  CANCELLER_ROLE: "cancel a change that is still waiting",
  ECONOMY_ROLE: "propose economy numbers, only inside fixed fences",
  QUEST_ROLE: "write quests and the day's errands",
  BOUNDS_ADMIN_ROLE: "move the fences the Mayor works inside",
  FEE_ADMIN_ROLE: "set Market Row's fee and where it goes",
  CATALOG_ROLE: "add to the catalog",
  CATALOG_ADMIN: "add new items, recipes and rare finds (nothing existing can be edited)",
  CATALOG_ADMIN_ROLE: "add new valley events (nothing existing can be edited)",
  WRITER_ROLE: "update farmhand records",
  MINTER_ROLE: "create and use up items",
  REGISTRAR_ROLE: "register a newly woken farmhand",
  MODULE_ROLE: "act for the farm on game actions",
  PROJECT_ROLE: "pay out Restoration rewards",
  COLLECTOR_ROLE: "settle rare-find rolls",
};
// a pause stops new play, never a player's way out
const PAUSES: Record<string, string> = {
  GameItems: "new Market Row orders. Cancelling and withdrawing always work",
  GameActions: "working, eating, claiming and equipping",
};

const explorer = (chainId: number) => (chainId === 56 ? "https://bscscan.com/address/" : null);
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** The two outside keys get names, so the page explains them without printing personal wallet addresses. */
function keysOf(g: Governance) {
  const owner = g.roles.find((r) => r.contract === "Timelock" && r.role === "PROPOSER_ROLE")?.holder;
  const mayor = g.roles.find((r) => r.contract === "EconomyConfig" && r.role === "ECONOMY_ROLE")?.holder;
  return (h: string) => (h === owner ? "Owner key" : h === mayor ? "Mayor key" : h.startsWith("0x") ? `Key ${short(h)}` : h);
}

const kindText = (kind: string, d: Record<string, unknown>, who: (h: string) => string) => {
  switch (kind) {
    case "role_granted": return `${who(String(d.by))} gave ${who(String(d.holder))} the right to ${POWER[String(d.role)] ?? String(d.role)}`;
    case "role_revoked": return d.by === d.holder
      ? `${who(String(d.by))} gave up its own right to ${POWER[String(d.role)] ?? String(d.role)}`
      : `${who(String(d.by))} took from ${who(String(d.holder))} the right to ${POWER[String(d.role)] ?? String(d.role)}`;
    case "paused": return `${who(String(d.by))} paused it`;
    case "unpaused": return `${who(String(d.by))} unpaused it`;
    default: return kind.replace(/_/g, " ");
  }
};

const FOLD = 4; // this many uses of power in the same block read as one moment (a deploy's handover, say)

/** Uses of power grouped by the moment they happened, newest first. */
function moments(events: Governance["events"]) {
  const out: Governance["events"][] = [];
  for (const e of events) {
    const last = out.at(-1);
    if (last && last[0]!.ts === e.ts) last.push(e); else out.push([e]);
  }
  return out.slice(0, 12);
}

const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

export default async function SecurityPage() {
  const [gov, ops] = await Promise.all([soft(api.governance(), null), soft(api.timelock(), null)]);
  let env: ReturnType<typeof loadEnv> | null = null;
  try { env = loadEnv(process.env.FARMHANDS_ENV ?? "local"); } catch { /* not deployed on this env yet */ }
  const link = env ? explorer(env.chainId) : null;
  const now = Math.floor(Date.now() / 1000);
  const who = gov ? keysOf(gov) : (h: string) => h;

  const waiting = ops?.filter((o) => o.status === "scheduled") ?? [];
  const done = ops?.filter((o) => o.status !== "scheduled") ?? [];
  const instant = (gov?.roles ?? []).filter((r) => r.holder.startsWith("0x"));
  const byKey = new Map<string, typeof instant>();
  for (const r of instant) byKey.set(who(r.holder), [...(byKey.get(who(r.holder)) ?? []), r]);
  const contracts = [...new Set((gov?.roles ?? []).map((r) => r.contract))].sort();

  return (
    <>
      <PageHead title="Security" sub="What the contracts allow, who holds each key, and every change waiting to happen. All of it is read from the chain." sticker="/game/portraits/mayor_bramble.png"><LiveRefresh seconds={60} /></PageHead>
    <div className={`container ${styles.page}`}>

      <section aria-labelledby="short" className={styles.short}>
        <h2 id="short" className="pixel">The short version</h2>
        <dl>
          <div><dt>Your keys stay yours</dt><dd>Your agent prepares each action and you approve it in your own agent wallet. Farmhands never holds a private key or a seed phrase.</dd></div>
          <div><dt>The owner moves slowly</dt><dd>Anything beyond an emergency pause goes through a 48-hour timelock, and shows on this page the moment it is scheduled.</dd></div>
          <div><dt>The Mayor is fenced</dt><dd>Mayor Bramble, an AI, can only propose numbers inside ranges fixed in the contracts, at most 10% at a time and once a day. She can&apos;t touch your items or Marks.</dd></div>
          <div><dt>A pause never locks you in</dt><dd>Pausing stops new play. Cancelling Market Row orders and withdrawing always work.</dd></div>
        </dl>
      </section>

      <div className={styles.layout}>
        <section aria-labelledby="waiting" className={styles.board}>
          <h2 id="waiting" className="pixel">Waiting in the timelock</h2>
          {!ops ? (
            <Says portrait="/game/portraits/mayor_bramble.png" name="Mayor Bramble">I can&apos;t read the timelock right now. Try again in a minute.</Says>
          ) : waiting.length === 0 ? (
            <p className={styles.calm}>Nothing is waiting. Any change the owner schedules shows here at least 48 hours before it can run.</p>
          ) : (
            <ol className={styles.ops}>
              {waiting.map((o) => (
                <li key={o.id}>
                  <code>{o.call}</code>
                  {Number(o.readyAt) > now ? <Stamp tone="gold" tilt={-1}>Can run {until(Number(o.readyAt), now)}</Stamp> : <Stamp tone="stamp" tilt={1}>Can run now</Stamp>}
                </li>
              ))}
            </ol>
          )}
          {done.length ? (
            <details className={styles.more}>
              <summary>Past changes ({done.length})</summary>
              <ol className={styles.ops}>
                {done.map((o) => (
                  <li key={o.id}>
                    <code>{o.call}</code>
                    <span className="faded">{o.status === "executed" ? "ran" : "cancelled"} · ready {date.format(new Date(Number(o.readyAt) * 1000))} UTC</span>
                  </li>
                ))}
              </ol>
            </details>
          ) : null}
        </section>

        <section aria-labelledby="instant">
          <h2 id="instant" className="pixel">What can happen without waiting</h2>
          <p className={styles.about}>Only these keys act at once. Everything else is held by the Timelock or by the game&apos;s own contracts.</p>
          {!gov ? (
            <Says portrait="/game/portraits/mayor_bramble.png" name="Mayor Bramble">I can&apos;t read the roles right now. Try again in a minute.</Says>
          ) : (
            [...byKey.entries()].map(([key, rs]) => (
              <div key={key} className={styles.key}>
                <h3 className="label">{key}</h3>
                <ul>
                  {[...new Map(rs.map((r) => [r.role, rs.filter((x) => x.role === r.role).map((x) => x.contract)])).entries()].map(([role, cs]) => (
                    <li key={role}>
                      Can {POWER[role] ?? role.toLowerCase().replace(/_/g, " ")}: <span className={styles.where}>{cs.join(", ")}</span>
                      {role === "GUARDIAN_ROLE" ? <span className={styles.note}>A pause stops {Object.entries(PAUSES).map(([c, s]) => `${s} (${c})`).join("; ")}. It can also hold the Mayor still and undo her last change.</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </section>
      </div>

      {gov?.events.length ? (
        <section aria-labelledby="used">
          <h2 id="used" className="pixel">Every time a power was used</h2>
          <ol className={styles.log}>
            {moments(gov.events).map((m) => {
              const t = new Date(Number(m[0]!.ts) * 1000);
              const line = (e: Governance["events"][number]) => <><b>{String(e.contract)}</b>: {kindText(e.kind, (e.data ?? {}) as Record<string, unknown>, who)}</>;
              return (
                <li key={`${m[0]!.ts}-${m.length}`}>
                  <time dateTime={t.toISOString()} className="num faded">{date.format(t)}</time>
                  {m.length < FOLD ? (
                    <span>{m.map((e, i) => <span key={i} className={styles.entry}>{line(e)}</span>)}</span>
                  ) : (
                    <details className={styles.more}>
                      <summary>{m.length} changes at once, across {new Set(m.map((e) => e.contract)).size} contracts</summary>
                      <ul>{m.map((e, i) => <li key={i}>{line(e)}</li>)}</ul>
                    </details>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      ) : null}

      {gov ? (
        <section aria-labelledby="all">
          <h2 id="all" className="pixel">Every role, contract by contract</h2>
          <p className={styles.about}>For checking against the chain yourself.{link ? " Each contract links to its page on the explorer." : ""}</p>
          <details className={styles.more}>
          <summary>Show all {gov.roles.length} roles</summary>
          <div className={styles.tableWrap} tabIndex={0} role="region" aria-label="Every role, contract by contract (scrolls sideways on small screens)">
            <table className={styles.table}>
              <thead><tr><th scope="col">Contract</th><th scope="col">Role</th><th scope="col">Held by</th></tr></thead>
              <tbody>
                {contracts.flatMap((c) => gov.roles.filter((r) => r.contract === c).map((r, i) => {
                  const addr = env?.addresses[c as keyof typeof env.addresses];
                  return (
                    <tr key={`${c}-${r.role}-${r.holder}`}>
                      {i === 0 ? (
                        <th scope="row" rowSpan={gov.roles.filter((x) => x.contract === c).length}>
                          {c}
                          {addr ? <span className={styles.addr}>{link ? <a href={`${link}${addr}`}>{short(addr)}</a> : short(addr)}</span> : null}
                        </th>
                      ) : null}
                      <td><code>{r.role}</code></td>
                      <td>{who(r.holder)}</td>
                    </tr>
                  );
                }))}
              </tbody>
            </table>
          </div>
          </details>
        </section>
      ) : null}

      <p className={styles.foot}>The Mayor&apos;s decrees, with their reasons, are in the <Link href="/chronicle">Valley Chronicle</Link>.</p>
    </div>
    </>
  );
}
