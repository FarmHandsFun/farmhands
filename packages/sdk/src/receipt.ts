import { decodeEventLog, type Hex } from "viem";
import * as abis from "./generated/abis.ts";
import { badges, itemName, questTitle, recipeName } from "./catalog.ts";
import { clientFor, contractAt, type Env } from "./env.ts";
import { bnb } from "./encode.ts";

export interface Receipt {
  ok: boolean;
  lines: string[]; // what happened, in the game's words
  net: Record<string, number>; // item name -> change for the sender (Marks in whole Marks)
  orderIds: string[]; // Market Row orders this transaction placed
}

const REMOVED = ["filled", "cancelled", "expired", "cancelled to avoid trading with yourself"];
const SKIPPED = ["no roll fee was sent", "the roll queue was full", "no randomness router"];

/** Reads a sent transaction back from its receipt: what came in and went out of the sender's Pack, Marks, orders
 *  placed (with their ids, for `cancel`), fills, rare finds, quests and badges. The wallet preview shows only BNB,
 *  so this is how an agent reports one step. Only Farmhands logs are read; no address is printed. */
export async function receipt(env: Env, hash: Hex): Promise<Receipt> {
  const r = await clientFor(env).getTransactionReceipt({ hash });
  const me = r.from.toLowerCase();
  const lines: string[] = [];
  const net = new Map<number, bigint>();
  const orderIds: string[] = [];
  const harvested = new Map<number, bigint>();
  const add = (id: number, d: bigint) => net.set(id, (net.get(id) ?? 0n) + d);

  for (const log of r.logs) {
    const c = contractAt(env, log.address);
    if (!c) continue;
    let ev: { eventName: string; args: any };
    try {
      // cast: the ABI is chosen by contract name at runtime
      ev = decodeEventLog({ abi: (abis as any)[`${c}Abi`], data: log.data, topics: log.topics }) as any;
    } catch {
      continue;
    }
    const a = ev.args;
    switch (ev.eventName) {
      case "InventoryChanged":
        if (a.from.toLowerCase() === me) add(a.item, 0n - BigInt(a.amount));
        if (a.to.toLowerCase() === me) add(a.item, a.amount);
        break;
      case "OrderPlaced":
        orderIds.push(a.id.toString());
        lines.push(`Market Row order #${a.id} placed: ${a.isBid ? "bid for" : "ask for"} ${a.qty} × ${itemName(a.item)} at ${bnb(a.price)} each`);
        break;
      case "OrderFilled": {
        const mine = a.taker.toLowerCase() === me ? (a.takerIsBid ? "bought" : "sold") : a.maker.toLowerCase() === me ? (a.takerIsBid ? "sold" : "bought") : null;
        if (mine) lines.push(`Market Row: ${mine} ${a.qty} × ${itemName(a.item)} at ${bnb(a.price)} each`);
        break;
      }
      case "OrderRemoved":
        lines.push(`Market Row order #${a.id} ${REMOVED[a.reason] ?? "removed"}${a.reason === 0 ? "" : ": an ask's goods are back in the Pack; a bid's BNB waits in market proceeds until withdraw"}`);
        break;
      case "Withdrawn":
        if (a.account.toLowerCase() === me) lines.push(`${bnb(a.amount)} withdrawn to the wallet`);
        break;
      case "Gathered":
        harvested.set(a.item, (harvested.get(a.item) ?? 0n) + a.qty);
        break;
      case "ActionSkipped":
        lines.push(`slot ${a.slot}: not started, not enough Ember (the rest of the batch ran)`);
        break;
      case "RollQueued":
        lines.push(`rare-find roll asked for ${a.collects} collect(s); its finds land on a later work or settle`);
        break;
      case "RollSkipped":
        lines.push(`no rare-find roll for ${a.collects} collect(s): ${SKIPPED[a.reason] ?? "skipped"}`);
        break;
      case "DropFound":
        lines.push(`rare find: ${itemName(a.item)}`);
        break;
      case "OrderDelivered":
        lines.push(`Notice Board order delivered: ${a.qty} × ${itemName(a.item)}`);
        break;
      case "QuestCompleted":
        lines.push(`quest done: ${questTitle(a.questId)}`);
        break;
      case "BadgeAwarded":
        lines.push(`badge: ${badges.find((b) => b.id === a.badgeId)?.name ?? `#${a.badgeId}`}`);
        break;
      case "RecipeLearned":
        lines.push(`recipe learned: ${recipeName(a.recipeId)}`);
        break;
    }
  }
  for (const [id, q] of harvested) lines.unshift(`harvested ${q} × ${itemName(id)}`);
  // Marks are item 1, counted in thousandths on chain
  const shown: Record<string, number> = {};
  for (const [id, d] of net) if (d !== 0n) shown[itemName(id)] = id === 1 ? Number(d) / 1000 : Number(d);
  return { ok: r.status === "success", lines, net: shown, orderIds };
}

export const renderReceipt = (x: Receipt) =>
  [
    x.ok ? "succeeded" : "REVERTED: nothing changed",
    ...x.lines.map((l) => `  ${l}`),
    Object.keys(x.net).length
      ? `Pack and Marks: ${Object.entries(x.net).map(([n, d]) => `${d > 0 ? "+" : "−"}${n === "Marks" ? Math.abs(d).toFixed(2) : Math.abs(d)} ${n}`).join(", ")}`
      : "Pack and Marks: no change",
  ].join("\n");
