import { encodeFunctionData, formatEther, parseEther, type Address, type Hex } from "viem";
import * as abis from "./generated/abis.ts";
import { item, profession, quest, recipe } from "./catalog.ts";
import { clientFor, type ContractName, type Env } from "./env.ts";

export interface Tx {
  chainId: number;
  to: Address;
  value: string; // wei, as `baw contract-call --value` wants it
  data: Hex;
  contract: ContractName;
  fn: string;
}

type Arg = "item" | "recipe" | "quest" | "profession" | "int" | "id";
interface Spec {
  contract: ContractName;
  fn: string;
  args: Arg[];
  help: string;
}

/** Every player action the CLI encodes. Anything else (admin, roles, upgrades) is never encoded or accepted. */
export const ACTIONS: Record<string, Spec> = {
  claim: { contract: "GameActions", fn: "claim", args: ["profession"], help: "claim <farmer|miner|woodcutter>" },
  "golden-seed": { contract: "GameActions", fn: "plantGoldenSeed", args: ["int"], help: "golden-seed <slot>" },
  eat: { contract: "GameActions", fn: "eat", args: ["item", "int"], help: "eat <food> <qty>" },
  equip: { contract: "GameActions", fn: "equip", args: ["item"], help: "equip <tool>" },
  repair: { contract: "GameActions", fn: "repair", args: ["profession"], help: "repair <profession>" },
  craft: { contract: "Workshop", fn: "craft", args: ["recipe", "int"], help: "craft <recipe> <times>" },
  discard: { contract: "Workshop", fn: "discard", args: ["item", "int"], help: "discard <item> <qty>" },
  deliver: { contract: "Board", fn: "deliver", args: ["int", "item", "int"], help: "deliver <order slot> <item> <qty>" },
  reroll: { contract: "Board", fn: "reroll", args: ["int"], help: "reroll <order slot>" },
  "npc-buy": { contract: "Shop", fn: "npcBuy", args: ["item", "int"], help: "npc-buy <item> <qty>" },
  "npc-sell": { contract: "Shop", fn: "npcSell", args: ["item", "int"], help: "npc-sell <item> <qty>" },
  "pim-buy": { contract: "Shop", fn: "pimBuy", args: ["item"], help: "pim-buy <decor>" },
  "event-shop": { contract: "Shop", fn: "eventShopBuy", args: [], help: "event-shop" },
  "upgrade-slots": { contract: "Homestead", fn: "upgradeSlots", args: [], help: "upgrade-slots" },
  "upgrade-pack": { contract: "Homestead", fn: "upgradePack", args: [], help: "upgrade-pack" },
  "switch-profession": { contract: "Homestead", fn: "switchProfession", args: ["profession"], help: "switch-profession <profession>" },
  "place-decor": { contract: "Homestead", fn: "placeDecor", args: ["item", "int"], help: "place-decor <decor> <plot>" },
  "remove-decor": { contract: "Homestead", fn: "removeDecor", args: ["int"], help: "remove-decor <plot>" },
  donate: { contract: "ProjectBoard", fn: "donate", args: ["item", "int"], help: "donate <item> <qty>" },
  "claim-bundle": { contract: "ProjectBoard", fn: "claimBundleReward", args: ["int"], help: "claim-bundle <bundle>" },
  "claim-tier": { contract: "ProjectBoard", fn: "claimTier", args: ["int"], help: "claim-tier <project>" },
  poke: { contract: "ProjectBoard", fn: "poke", args: [], help: "poke" },
  accept: { contract: "QuestBoard", fn: "accept", args: ["quest"], help: "accept <quest>" },
  submit: { contract: "QuestBoard", fn: "submit", args: ["quest"], help: "submit <quest>" },
  abandon: { contract: "QuestBoard", fn: "abandon", args: ["quest"], help: "abandon <quest>" },
  settle: { contract: "Drops", fn: "settle", args: ["id"], help: "settle <character id>" },
  cancel: { contract: "GameItems", fn: "cancel", args: ["id"], help: "cancel <order id>" },
  withdraw: { contract: "GameItems", fn: "withdraw", args: [], help: "withdraw" },
  // special forms, encoded below: work, stash, unstash, deliver-any, limit, buy, sell
};
export const SPECIAL = {
  work: "work <slot:c|s|cs[:item]>... [--value <wei>]  (c collect, s start; the VRF fee goes in --value)",
  stash: "stash <item:qty>...",
  unstash: "unstash <item:qty>...",
  "deliver-any": "deliver-any <quest> <item:qty>...",
  limit: "limit <item> <bid|ask> <price BNB> <qty> [--post-only]",
  buy: "buy <item> <qty> <max price BNB>",
  sell: "sell <item> <qty> <min price BNB>",
};

/** Function names the decoder accepts per contract: the player surface above, nothing else. */
export const PLAYER_FUNCTIONS = new Set([
  ...Object.values(ACTIONS).map((s) => `${s.contract}.${s.fn}`),
  "GameActions.work", "Homestead.stash", "Homestead.unstash", "QuestBoard.submitDeliverAny",
  "GameItems.placeLimit", "GameItems.marketBuy", "GameItems.marketSell",
]);

const int = (v: string | undefined, what = "number") => {
  if (v === undefined || !/^\d+$/.test(v)) throw new Error(`expected a whole ${what}, got "${v ?? ""}"`);
  return BigInt(v);
};

function parse(kind: Arg, v: string | undefined): number | bigint {
  if (v === undefined) throw new Error("missing argument");
  if (kind === "item") return item(v).id;
  if (kind === "recipe") return recipe(v).id;
  if (kind === "quest") return quest(v).id;
  if (kind === "profession") return profession(v);
  const n = int(v);
  return kind === "id" ? n : Number(n);
}

const pairs = (args: string[]) => {
  if (args.length === 0) throw new Error("expected at least one <item:qty>");
  const ids: number[] = [];
  const qtys: bigint[] = [];
  for (const a of args) {
    const [k, q] = a.split(":");
    ids.push(item(k!).id);
    qtys.push(int(q, "quantity"));
  }
  return [ids, qtys] as const;
};

/** A price in BNB per unit, as the order book takes it: wei with at most 3 significant digits. */
export function price(v: string | undefined): bigint {
  if (!v || !/^\d*\.?\d+$/.test(v)) throw new Error(`expected a price in BNB, got "${v ?? ""}"`);
  const wei = parseEther(v);
  let p = wei;
  while (p >= 1000n && p % 10n === 0n) p /= 10n;
  if (wei === 0n || p >= 1000n) throw new Error(`price ${v} BNB has more than 3 significant digits (e.g. 0.000123 is fine, 0.0001234 is not)`);
  return wei;
}

const ops = (args: string[]) =>
  args.map((a) => {
    const [slot, act, it] = a.split(":");
    const action = act === "c" ? 1 : act === "s" ? 2 : act === "cs" ? 3 : 0;
    if (!action) throw new Error(`work op "${a}": use slot:c, slot:s:<item> or slot:cs:<item>`);
    if (action & 2 && !it) throw new Error(`work op "${a}" starts a slot: name the item`);
    return { slot: Number(int(slot, "slot")), action, item: it ? item(it).id : 0 };
  });

/** Encodes one player action into the transaction an agent wallet previews and sends. */
export async function encode(env: Env, action: string, args: string[], opts: { value?: string; postOnly?: boolean } = {}): Promise<Tx> {
  const tx = (contract: ContractName, fn: string, a: readonly unknown[], value = 0n): Tx => ({
    chainId: env.chainId,
    to: env.addresses[contract],
    value: value.toString(),
    // cast: the ABI is picked by name at runtime, so viem can't narrow functionName/args here
    data: encodeFunctionData({ abi: (abis as Record<string, readonly unknown[]>)[`${contract}Abi`], functionName: fn, args: a } as any),
    contract,
    fn,
  });

  if (action === "work") return tx("GameActions", "work", [ops(args)], opts.value ? int(opts.value, "wei value") : 0n);
  if (action === "stash" || action === "unstash") return tx("Homestead", action, pairs(args));
  if (action === "deliver-any") return tx("QuestBoard", "submitDeliverAny", [quest(args[0]!).id, ...pairs(args.slice(1))]);
  if (action === "buy" || action === "sell") {
    const [it, q, p] = [item(args[0]!).id, int(args[1], "quantity"), price(args[2])];
    return action === "buy" ? tx("GameItems", "marketBuy", [it, q, p], p * q) : tx("GameItems", "marketSell", [it, q, p]);
  }
  if (action === "limit") {
    const side = args[1];
    if (side !== "bid" && side !== "ask") throw new Error(`side must be bid or ask, got "${side ?? ""}"`);
    const [it, p, q, isBid] = [item(args[0]!).id, price(args[2]), int(args[3], "quantity"), side === "bid"];
    const [better, worse] = await hint(env, it, isBid, p);
    return tx("GameItems", "placeLimit", [it, isBid, p, q, opts.postOnly ?? false, better, worse], isBid ? p * q : 0n);
  }
  const spec = ACTIONS[action];
  if (!spec) throw new Error(`unknown action "${action}"`);
  if (args.length !== spec.args.length) throw new Error(`usage: farmhands encode ${spec.help}`);
  return tx(spec.contract, spec.fn, spec.args.map((k, i) => parse(k, args[i])));
}

/** Neighbouring price levels for a new limit order, read from the book (GameItems.findHint). */
export async function hint(env: Env, it: number, isBid: boolean, p: bigint): Promise<readonly [bigint, bigint]> {
  return clientFor(env).readContract({
    abi: abis.GameItemsAbi, address: env.addresses.GameItems, functionName: "findHint", args: [it, isBid, p],
  });
}

/** Best price on the other side of the book and a limit `slippageBps` worse, snapped to a valid tick (toward
 *  the taker: a buy rounds its ceiling down, a sell rounds its floor up), so the order never pays past it. */
export async function quote(env: Env, it: number, side: "buy" | "sell", slippageBps = 200n) {
  const best = await clientFor(env).readContract({
    abi: abis.GameItemsAbi, address: env.addresses.GameItems, functionName: "bestPrice", args: [it, side === "sell"],
  });
  if (best === 0n) return { best, limit: 0n };
  const raw = side === "buy" ? (best * (10_000n + slippageBps)) / 10_000n : (best * (10_000n - slippageBps) + 9_999n) / 10_000n;
  return { best, limit: snap(raw, side === "buy") };
}

/** The nearest price with at most 3 significant digits, rounded down (or up). */
export function snap(wei: bigint, down: boolean): bigint {
  let scale = 1n;
  while (wei / scale >= 1000n) scale *= 10n;
  const lo = (wei / scale) * scale;
  return down || lo === wei ? lo : lo + scale;
}

export const bnb = (wei: bigint | string) => `${formatEther(BigInt(wei))} BNB`;
