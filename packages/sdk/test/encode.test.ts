import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeFunctionData } from "viem";
import * as abis from "../src/generated/abis.ts";
import { decode } from "../src/decode.ts";
import { encode, price } from "../src/encode.ts";
import { CONTRACTS, type Env } from "../src/env.ts";

// fixed fake addresses: encode/decode never touch the network except for limit-order hints
const env: Env = {
  name: "local",
  chainId: 31337,
  rpc: ["http://127.0.0.1:1"],
  api: "http://127.0.0.1:1",
  addresses: Object.fromEntries(CONTRACTS.map((c, i) => [c, `0x${(i + 1).toString(16).padStart(40, "0")}`])) as Env["addresses"],
};

test("work batch round-trips with the VRF fee", async () => {
  const tx = await encode(env, "work", ["0:cs:wheat", "1:c", "2:s:2"], { value: "16000000000000" });
  assert.equal(tx.to, env.addresses.GameActions);
  assert.equal(tx.value, "16000000000000");
  const d = decode(env, tx.to, tx.data, tx.value);
  assert.match(d.text, /slot 0: collect \+ restart Wheat; slot 1: collect; slot 2: start Wheat/);
  assert.match(d.text, /rare-drop roll/);
});

test("items, recipes and quests by key or id", async () => {
  const a = await encode(env, "deliver", ["0", "wheat", "2"]);
  const b = await encode(env, "deliver", ["0", "2", "2"]);
  assert.equal(a.data, b.data);
  assert.match(decode(env, a.to, a.data).text, /Deliver order slot 0: 2 × Wheat/);
  assert.match(decode(env, ...txOf(await encode(env, "craft", ["bread", "3"]))).text, /Craft Bread/);
  assert.match(decode(env, ...txOf(await encode(env, "submit", ["tut_first_harvest"]))).text, /First Harvest/);
  await assert.rejects(encode(env, "deliver", ["0", "gold bar", "1"]), /unknown item/);
});

test("market buys carry exactly their budget, and prices keep 3 significant digits", async () => {
  const tx = await encode(env, "buy", ["wheat", "10", "0.000123"]);
  assert.equal(tx.value, (123_000_000_000_000n * 10n).toString());
  assert.throws(() => price("0.0001234"), /3 significant digits/);
  assert.throws(() => decode(env, tx.to, tx.data, "1"), /REFUSE: GameItems.marketBuy must carry/);
  const sell = await encode(env, "sell", ["wheat", "1", "0.0001"]);
  assert.equal(sell.value, "0");
});

test("anything outside the player surface is refused", () => {
  assert.throws(() => decode(env, "0x00000000000000000000000000000000000000ff", "0x"), /not a Farmhands contract/);
  const grant = encodeFunctionData({
    abi: abis.GameItemsAbi, functionName: "grantRole",
    args: ["0x0000000000000000000000000000000000000000000000000000000000000000", env.addresses.GameActions],
  });
  assert.throws(() => decode(env, env.addresses.GameItems, grant), /grantRole is not a player action/);
  const pay = encodeFunctionData({ abi: abis.BoardAbi, functionName: "deliver", args: [0, 2, 2] });
  assert.throws(() => decode(env, env.addresses.Board, pay, "1000"), /must carry 0/);
});

const txOf = (t: { to: string; data: `0x${string}`; value: string }) => [t.to, t.data, t.value] as const;

test("slippage limits snap to a valid tick toward the taker", async () => {
  const { snap } = await import("../src/encode.ts");
  assert.equal(snap(1_234_567n, true), 1_230_000n);
  assert.equal(snap(1_234_567n, false), 1_240_000n);
  assert.equal(snap(1_230_000n, false), 1_230_000n);
  assert.equal(snap(999n, false), 999n);
});

test("a work batch carrying more than the roll fee could ever be is refused", async () => {
  const tx = await encode(env, "work", ["0:c"], { value: (10n ** 16n + 1n).toString() });
  assert.throws(() => decode(env, tx.to, tx.data, tx.value), /REFUSE: a work batch carrying/);
});
