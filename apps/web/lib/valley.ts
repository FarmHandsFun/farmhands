// Valley-wide reads that combine endpoints: the landing summary and the Mayor's latest words.
import { api } from "./api";

const API = (process.env.INDEXER_URL ?? "http://127.0.0.1:42069").replace(/\/$/, "");

export interface Valley { farmhands: number; activeToday: number; chapter: number; professions: Record<string, number>; event: { id: number; startsAt: string; endsAt: string } | null }

export async function valley(): Promise<Valley> {
  const res = await fetch(`${API}/api/valley`, { next: { revalidate: 30 } });
  if (!res.ok) throw new Error(`indexer ${res.status}`);
  return res.json();
}

/** The newest errand the Mayor wrote that has its words published: title, giver and dialogue. */
export async function latestErrand(): Promise<{ title: string; npc: string; dialogue: string } | null> {
  const m = await api.mayor();
  for (const q of m.quests) {
    if (!q.contentHash || /^0x0+$/.test(q.contentHash)) continue;
    const c = await api.content(q.contentHash).catch(() => null);
    if (c && typeof c.title === "string") return { title: c.title, npc: String(c.npc), dialogue: String(c.dialogue) };
  }
  return null;
}

export interface Ask { title: string; npc: string; dialogue: string }

/** What the Mayor pinned for today: the day's errands (from the newest errand pool) and the week's bounty, each
 *  with its published words. Words that can't be found or don't match their on-chain hash are left out. */
export async function todaysAsks(): Promise<{ errands: Ask[]; bounty: Ask | null }> {
  const m = await api.mayor();
  const words = async (hash: string) => {
    if (!hash || /^0x0+$/.test(hash)) return null;
    const c = await api.content(hash).catch(() => null);
    return c && typeof c.title === "string" ? { title: c.title, npc: String(c.npc), dialogue: String(c.dialogue) } : null;
  };
  const pool = new Set(m.errandPools[0]?.questIds ?? []);
  const errands = (await Promise.all(m.quests.filter((q) => q.kind === 3 && pool.has(q.questId)).map((q) => words(q.contentHash)))).filter((a): a is Ask => !!a);
  const latestBounty = m.quests.find((q) => q.kind === 2);
  return { errands, bounty: latestBounty ? await words(latestBounty.contentHash) : null };
}
