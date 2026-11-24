// The Mayor's words for quests it wrote (title, giver, dialogue). The chain stores only their hash; the text comes
// from the public API and is used only when it hashes to what the chain recorded, so a server can't change it.
// Best effort: without the API, quests show by number and everything else still works.
import { keccak256, toBytes, type Hex } from "viem";
import * as abis from "./generated/abis.ts";
import { quests } from "./catalog.ts";
import { clientFor, type Env } from "./env.ts";

export interface MayorText { title: string; npc: string; dialogue: string }

export async function mayorTexts(env: Env, ids: number[]): Promise<Record<number, MayorText>> {
  const mine = [...new Set(ids)].filter((id) => id > 0 && !quests.some((q) => q.id === id));
  if (!mine.length) return {};
  const c = clientFor(env);
  const out: Record<number, MayorText> = {};
  await Promise.all(mine.map(async (id) => {
    try {
      const q = await c.readContract({ abi: abis.QuestBookAbi, address: env.addresses.QuestBook, functionName: "quest", args: [id] });
      const hash = (q as { contentHash: Hex }).contentHash.toLowerCase();
      const res = await fetch(`${env.api}/api/content/${hash}`, { signal: AbortSignal.timeout(4_000) });
      if (!res.ok) return;
      const text = await res.text();
      // the API returns the JSON it stored; re-serialize the way the Mayor hashed it before trusting a word of it
      const body = JSON.parse(text);
      if (keccak256(toBytes(JSON.stringify(body))) !== hash) return;
      if (typeof body.title === "string") out[id] = { title: body.title, npc: String(body.npc ?? ""), dialogue: String(body.dialogue ?? "") };
    } catch { /* no API or no text: the quest shows by number */ }
  }));
  return out;
}
