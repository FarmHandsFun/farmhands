#!/usr/bin/env node
// farmhands: plans and encodes Farmhands actions for an agent wallet (`baw contract-call`). It reads the chain and
// the public API, and never holds a key, signs or sends anything.
import { parseArgs } from "node:util";
import type { Hex } from "viem";
import { decode } from "./decode.ts";
import { ACTIONS, bnb, encode, hint, price, quote, SPECIAL } from "./encode.ts";
import { CONTRACTS, loadEnv } from "./env.ts";
import { howToMake, item, itemName, PROFESSIONS, recipeName } from "./catalog.ts";
import { project, quest, shop, upgrades } from "./info.ts";
import { plan, renderPlan } from "./plan.ts";
import { readState } from "./state.ts";
import { receipt, renderReceipt } from "./receipt.ts";

const USAGE = `farmhands <command> [--json]          (BNB Smart Chain mainnet; --env staging|local is for development)

  status <name>                    Ember, slots, orders and when to come back
  plan <name> [--from <wallet>] [--strategy <file>] [--policy <file>]
                                   Session Plan: what to do now, as transactions to preview. --from is your wallet
                                   (gas estimates, read-only); --strategy your preferences; --policy your standing
                                   approval
  encode <action> <args...>        one transaction { to, value, data } for baw contract-call
  decode <to> <data> [--value <wei>]  read a transaction back in words; refuses anything that isn't Farmhands
  hint <item> <bid|ask> <price BNB>   neighbouring price levels for a limit order
  quote <item> <buy|sell>          best price on the book and a limit 2% past it (a valid tick)
  item <id|name>                   name an item and how it's made (Marks are item 1, counted in thousandths)
  shop [name]                      NPC prices, Pim's cart, decor fees, the event shop (with a name: what's left today)
  upgrades <name>                  next work slot and Pack upgrades against what the farmhand has; storage, decor
  project [name]                   the open Restoration Project bundle and what it still needs
  quest <id|key> [name]            a quest's conditions, rewards and steps
  receipt <txHash>                 what a sent transaction did: Pack and Marks in and out, orders placed (their ids),
                                   fills, rare finds, quests, badges
  contracts                        the pinned Farmhands contract addresses for --env

actions:
${[...Object.values(ACTIONS).map((s) => s.help), ...Object.values(SPECIAL)].map((h) => `  ${h}`).join("\n")}`;

async function main() {
  const { values: o, positionals: [cmd, ...args] } = parseArgs({
    allowPositionals: true,
    options: {
      env: { type: "string", default: "prod" },
      json: { type: "boolean", default: false },
      value: { type: "string" },
      "post-only": { type: "boolean", default: false },
      policy: { type: "string" },
      from: { type: "string" },
      strategy: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (!cmd || o.help) return console.log(USAGE);
  const out = (v: unknown, text: string) => console.log(o.json ? JSON.stringify(v, null, 2) : text);
  if (cmd === "item") {
    // the catalog is the same on every env, so this works before (and without) a deployment
    const it = item(args[0] ?? "");
    // Marks (item 1) are counted in thousandths on chain: a preview's 50000 is 50 Marks
    const made = howToMake(it.id);
    return out({ ...it, recipes: made }, [`${it.id} ${it.name}${it.id === 1 ? " (counted in thousandths: 1000 = 1 Mark)" : ""}`, ...made.map((m) => `  ${m}`)].join("\n"));
  }
  const env = loadEnv(o.env!);

  switch (cmd) {
    case "contracts":
      return out(env.addresses, CONTRACTS.map((c) => `${c.padEnd(18)} ${env.addresses[c]}`).join("\n"));
    case "encode": {
      const [action, ...rest] = args;
      if (!action) throw new Error("usage: farmhands encode <action> <args...>");
      const tx = await encode(env, action, rest, { value: o.value, postOnly: o["post-only"] });
      const d = decode(env, tx.to, tx.data, tx.value);
      return out({ ...tx, text: d.text }, `${d.text}\nto     ${tx.to}\nvalue  ${tx.value}\ndata   ${tx.data}`);
    }
    case "receipt": {
      const [hash] = args;
      if (!hash) throw new Error("usage: farmhands receipt <txHash>");
      const x = await receipt(env, hash as Hex);
      return out(x, renderReceipt(x));
    }
    case "decode": {
      const [to, data] = args;
      if (!to || !data) throw new Error("usage: farmhands decode <to> <data> [--value <wei>]");
      const d = decode(env, to, data as Hex, o.value ?? "0");
      return out(d, `${d.contract}.${d.fn}: ${d.text}`);
    }
    case "hint": {
      const [it, side, p] = args;
      const [better, worse] = await hint(env, item(it!).id, side === "bid", price(p));
      return out({ better: better.toString(), worse: worse.toString() }, `better ${better}  worse ${worse}`);
    }
    case "quote": {
      const [it, side] = args;
      if (side !== "buy" && side !== "sell") throw new Error("usage: farmhands quote <item> <buy|sell>");
      const q = await quote(env, item(it!).id, side);
      if (q.best === 0n) return out({ best: null, limit: null }, `nobody is ${side === "buy" ? "selling" : "buying"} that right now`);
      return out(
        { best: q.best.toString(), limit: q.limit.toString(), bestBnb: bnb(q.best), limitBnb: bnb(q.limit) },
        `best ${bnb(q.best)} — ${side === "buy" ? "pay at most" : "accept at least"} ${bnb(q.limit)} (2% slippage)`,
      );
    }
    case "status": {
      const name = args[0];
      if (!name) throw new Error("usage: farmhands status <name>");
      const s = await readState(env, name);
      const { owner, ...shown } = s; // the wallet stays out of the output (red line #9)
      const ready = s.slots.filter((x) => x.item && x.readyAt <= s.now).length;
      return out(shown, [
        `${s.name} — ${PROFESSIONS[s.profession - 1]} Lv ${s.levels[s.profession - 1]}, Farm Rank ${s.rank}`,
        `Ember ${s.ember.toFixed(1)}/100   slots ready ${ready}/${s.slots.length}, empty ${s.slots.filter((x) => !x.item).length}   orders ${s.orders.length}   Pack ${s.packSlots.used}/${s.packSlots.capacity}`,
        `rare-drop rolls: ${s.rollsToSettle} answered, ${s.rollsWaiting} waiting   quests to submit: ${s.quests.filter((q) => q.ready).length}`,
        `Marks ${((s.pack[1] ?? 0) / 1000).toFixed(2)}`,
        `Pack: ${Object.entries(s.pack).filter(([id]) => id !== "1").map(([id, n]) => `${n} ${itemName(Number(id))}`).join(", ") || "empty"}`,
        // recipes known from the start or by Rank / profession level are implied; these are the ones learned since
        s.known.length ? `Recipes learned: ${s.known.map((r) => recipeName(r)).join(", ")}` : "",
      ].filter(Boolean).join("\n"));
    }
    case "shop":
    case "upgrades":
    case "project":
    case "quest": {
      if ((cmd === "upgrades" || cmd === "quest") && !args[0]) throw new Error(`usage: farmhands ${cmd} <${cmd === "quest" ? "id|key" : "name"}>`);
      const r = cmd === "shop" ? await shop(env, args[0]) : cmd === "upgrades" ? await upgrades(env, args[0]!)
        : cmd === "project" ? await project(env, args[0]) : await quest(env, args[0]!, args[1]);
      return out(r.json, r.text);
    }
    case "plan": {
      const name = args[0];
      if (!name) throw new Error("usage: farmhands plan <name> [--from <wallet>] [--strategy <file>] [--policy <file>]");
      const p = await plan(env, name, { policy: o.policy, strategy: o.strategy, from: o.from as `0x${string}` | undefined });
      return out(p, renderPlan(p));
    }
    default:
      throw new Error(`unknown command "${cmd}"\n\n${USAGE}`);
  }
}

main().catch((e: Error) => {
  console.error(`error: ${e.message}`);
  process.exit(1);
});
