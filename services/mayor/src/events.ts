// Event Writer: on Mondays, when no event is running or waiting, the model picks one of the catalog's events and
// writes its opening words. The event's effects are the catalog's, never the model's (EconomyConfig.scheduleEvent).
import { keccak256, toBytes, type Hex } from "viem";
import { z } from "zod";
import { events } from "@farmhands/cli/catalog";

const BANNED = /\b(earn|earnings|profit|passive income|roi|invest|investment|jackpot|gamble|guaranteed|airdrop|token|crypto|wallet|bnb|binance)\b/i;
export const Pick = z.object({ event: z.string(), narrative: z.string().min(20).max(500) }).strict();

/** UTC day numbers start on a Thursday: Monday is day % 7 == 4. */
export const isMonday = (day: number) => day % 7 === 4;

export function checkEvent(raw: unknown, lastId: number) {
  const p = Pick.safeParse(raw);
  if (!p.success) return { id: 0, narrative: "", issues: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) };
  const id = events.findIndex((e) => e.toLowerCase() === p.data.event.toLowerCase()) + 1;
  const issues = [
    ...(id === 0 ? [`"${p.data.event}" is not a catalog event`] : []),
    ...(id !== 0 && id === lastId ? ["the same event as last time"] : []),
    ...(BANNED.test(p.data.narrative) || /https?:|www\.|@/.test(p.data.narrative) ? ["the narrative uses words or links the valley never uses"] : []),
  ];
  return { id: issues.length ? 0 : id, narrative: p.data.narrative, issues };
}

export function eventPrompt(lastId: number): string {
  return [
    `Event Writer: pick this week's valley event from the catalog and write its opening words for the Keepers (2-3 sentences,`,
    `warm, no numbers about rewards). Catalog: ${events.join(", ")}.${lastId ? ` Last time it was ${events[lastId - 1]}: pick another.` : ""}`,
    `JSON only: {"event":"<one name from the catalog>","narrative":"..."}`,
  ].join("\n");
}

export function eventContent(id: number, narrative: string, model: string, day: number) {
  const c = { kind: "event", day, event: events[id - 1], narrative, model };
  return { content: c, hash: keccak256(toBytes(JSON.stringify(c))) as Hex };
}
