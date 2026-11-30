import { decodeFunctionData, type Hex } from "viem";
import * as abis from "./generated/abis.ts";
import { itemName, PROFESSIONS, questTitle, recipeName } from "./catalog.ts";
import { contractAt, type Env } from "./env.ts";
import { bnb, PLAYER_FUNCTIONS } from "./encode.ts";

export interface Decoded {
  contract: string;
  fn: string;
  text: string; // what the transaction does, in words, to compare with the wallet preview
  value: string;
}

const items = (ids: readonly number[], qtys: readonly bigint[]) => ids.map((id, i) => `${qtys[i]} × ${itemName(id)}`).join(", ");
const prof = (p: number) => PROFESSIONS[p - 1] ?? `profession ${p}`;
const ACT = ["", "collect", "start", "collect + restart"];
const MAX_WORK_VALUE = 10n ** 16n; // 0.01 BNB

/** Reads a transaction back into words. Throws for any `to` outside Farmhands and for any function that isn't a
 *  player action (roles, upgrades, admin), so a tampered or mistaken transaction is refused before signing. */
export function decode(env: Env, to: string, data: Hex, value: bigint | string = 0n): Decoded {
  const contract = contractAt(env, to);
  if (!contract) throw new Error(`REFUSE: ${to} is not a Farmhands contract on ${env.name}`);
  // cast: the ABI is chosen by contract name at runtime
  const { functionName: fn, args = [] } = decodeFunctionData({ abi: (abis as any)[`${contract}Abi`], data });
  if (!PLAYER_FUNCTIONS.has(`${contract}.${fn}`)) throw new Error(`REFUSE: ${contract}.${fn} is not a player action`);
  const a = args as any[];
  const v = BigInt(value);
  const t: Record<string, () => string> = {
    claim: () => `Claim a farmhand as a ${prof(a[0])}`,
    work: () => a[0].map((o: any) => `slot ${o.slot}: ${ACT[o.action]}${o.action & 2 ? ` ${itemName(o.item)}` : ""}`).join("; "),
    plantGoldenSeed: () => `Plant a Golden Seed in slot ${a[0]}`,
    eat: () => `Eat ${a[1]} × ${itemName(a[0])}`,
    equip: () => `Equip ${itemName(a[0])}`,
    repair: () => `Repair the ${prof(a[0])} tool`,
    craft: () => `Craft ${recipeName(a[0])} × ${a[1]}`,
    discard: () => `Throw away ${a[1]} × ${itemName(a[0])}`,
    deliver: () => `Deliver order slot ${a[0]}: ${a[2]} × ${itemName(a[1])}`,
    reroll: () => `Reroll order slot ${a[0]} (reroll fee in Marks)`,
    npcBuy: () => `Buy ${a[1]} × ${itemName(a[0])} from the NPC shop for Marks`,
    npcSell: () => `Sell ${a[1]} × ${itemName(a[0])} to the NPC collector for Marks`,
    pimBuy: () => `Buy ${itemName(a[0])} from Pim's cart for Marks`,
    eventShopBuy: () => "Buy this event's decor with Festival Tickets",
    upgradeSlots: () => "Upgrade work slots",
    upgradePack: () => "Upgrade the Pack",
    switchProfession: () => `Switch profession to ${prof(a[0])} (500 Marks)`,
    placeDecor: () => `Place ${itemName(a[0])} on plot ${a[1]}`,
    removeDecor: () => `Take back the decor on plot ${a[0]} (10 Marks)`,
    stash: () => `Move to storage: ${items(a[0], a[1])}`,
    unstash: () => `Take from storage: ${items(a[0], a[1])}`,
    donate: () => `Donate ${a[1]} × ${itemName(a[0])} to the open bundle`,
    claimBundleReward: () => `Claim the reward of bundle ${a[0]}`,
    claimTier: () => `Claim contributor tiers of project ${a[0]}`,
    poke: () => "Refresh the open bundle's requirement",
    accept: () => `Accept quest "${questTitle(a[0])}"`,
    submit: () => `Submit quest "${questTitle(a[0])}"`,
    abandon: () => `Abandon quest "${questTitle(a[0])}"`,
    submitDeliverAny: () => `Hand over for quest "${questTitle(a[0])}": ${items(a[1], a[2])}`,
    settle: () => `Settle rare-drop rolls of character ${a[0]}`,
    cancel: () => `Cancel market order ${a[0]}`,
    withdraw: () => "Withdraw this wallet's claimable market proceeds",
    // the listing fee is charged when any of the order rests on the book, and stays spent if it is cancelled later
    placeLimit: () => `${a[1] ? "Bid for" : "Ask for"} ${a[3]} × ${itemName(a[0])} at ${bnb(a[2])} each${a[4] ? " (post-only)" : ""}; if it rests on the book it costs the listing fee in Marks, kept on cancel`,
    marketBuy: () => `Buy up to ${a[1]} × ${itemName(a[0])} at most ${bnb(a[2])} each`,
    marketSell: () => `Sell up to ${a[1]} × ${itemName(a[0])} at least ${bnb(a[2])} each`,
  };
  // the BNB a transaction may carry: the VRF fee on work, the full budget on bids and market buys, else none
  const expect = fn === "placeLimit" && a[1] ? a[2] * BigInt(a[3]) : fn === "marketBuy" ? a[2] * BigInt(a[1]) : undefined;
  // work carries only the rare-drop fee (a fraction of a cent, refunded beyond the quote): far more is a mistake
  if (fn === "work" && v > MAX_WORK_VALUE) throw new Error(`REFUSE: a work batch carrying ${bnb(v)} (the roll fee is far below ${bnb(MAX_WORK_VALUE)})`);
  if (fn !== "work" && (expect ?? 0n) !== v) {
    throw new Error(`REFUSE: ${contract}.${fn} must carry ${bnb(expect ?? 0n)}, this one carries ${bnb(v)}`);
  }
  const pay = v === 0n ? "" : fn === "work" ? ` — sends ${bnb(v)} for the rare-drop roll (any excess comes back)` : ` — sends ${bnb(v)}`;
  return { contract, fn, text: t[fn]!() + pay, value: v.toString() };
}
