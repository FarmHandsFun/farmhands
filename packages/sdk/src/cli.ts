#!/usr/bin/env node
// farmhands: plans and encodes Farmhands actions for an agent wallet (`baw contract-call`). It reads the chain and
// the public API, and never holds a key, signs or sends anything.
import { parseArgs } from "node:util";
import type { Hex } from "viem";
import { decode } from "./decode.ts";
import { ACTIONS, bnb, encode, hint, price, quote, SPECIAL } from "./encode.ts";
import { api, CONTRACTS, loadEnv } from "./env.ts";
import { item, PROFESSIONS } from "./catalog.ts";
import { plan, renderPlan } from "./plan.ts";

const USAGE = `farmhands <command> [--env prod|staging|local] [--json]

  status <name>                    Ember, slots, orders and when to come back
  plan <name> [--from <wallet>] [--policy <file>]
                                   Session Plan: what to do now, as transactions to preview. --from simulates
                                   quest submits from your wallet (read-only); --policy is your standing approval
  encode <action> <args...>        one transaction { to, value, data } for baw contract-call
  decode <to> <data> [--value <wei>]  read a transaction back in words; refuses anything that isn't Farmhands
  hint <item> <bid|ask> <price BNB>   neighbouring price levels for a limit order
  quote <item> <buy|sell>          best price on the book and a limit 2% past it (a valid tick)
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
      help: { type: "boolean", short: "h" },
    },
  });
  if (!cmd || o.help) return console.log(USAGE);
  const env = loadEnv(o.env!);
  const out = (v: unknown, text: string) => console.log(o.json ? JSON.stringify(v, null, 2) : text);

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
      const r = await api(env, `/api/farmhand/${encodeURIComponent(name)}/ready`);
      const f = await api(env, `/api/farmhand/${encodeURIComponent(name)}`);
      const next = new Date(r.nextSessionAt * 1000).toISOString().slice(11, 16);
      return out({ ...f, ready: r }, [
        `${f.name} — ${PROFESSIONS[f.profession - 1]}, Farm Rank ${f.rank}`,
        `Ember ${r.ember.toFixed(1)}/100   slots ready ${r.readySlots}/${r.slots.length}, empty ${r.emptySlots}   orders ${r.orders.length}`,
        `rare-drop rolls to settle: ${r.rollsToSettle}`,
        `next session ~${next} UTC`,
      ].join("\n"));
    }
    case "plan": {
      const name = args[0];
      if (!name) throw new Error("usage: farmhands plan <name> [--policy <file>]");
      const p = await plan(env, name, { policy: o.policy, from: o.from as `0x${string}` | undefined });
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
