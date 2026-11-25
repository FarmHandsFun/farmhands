// A living Market Row for web work: the crowd reaches Farm Rank 5 (the market's door), then trades what is in
// their Packs over a number of simulated hours, so the book has depth, the candles have shape and the tape has
// names. Prices follow each item's energy value with a random walk. Local anvil only; run after crowd.mjs.
//
//   node scripts/market.mjs [hours]
import { createPublicClient, createWalletClient, http, parseAbi } from "viem";
import { mnemonicToAccount, privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "../../..");
const dep = JSON.parse(readFileSync(join(root, "packages/contracts/deployments/local.json"), "utf8"));
const { items: catalog } = await import(join(root, "packages/sdk/src/catalog.ts"));
const RPC = "http://127.0.0.1:8545";
const HOURS = Number(process.argv[2] ?? 14);
const MNEMONIC = "test test test test test test test test test test test junk";
const OWNER = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"); // anvil #0, WRITER in the local seed
const TRADED = ["wheat", "berry", "carrot", "stone", "coal", "wood", "herb", "cotton", "copper_ore", "resin"];

const pub = createPublicClient({ chain: foundry, transport: http(RPC), pollingInterval: 50 });
const rpc = (method, params) => pub.request({ method, params });
const chars = parseAbi([
  "function charOf(address) view returns (uint32)", "function farmRank(uint32) view returns (uint8)",
  "function rankThreshold(uint8) pure returns (uint64)", "function addFarmXp(uint32,uint64)",
]);
const items = parseAbi([
  "function inventoryOf(address,uint256) view returns (uint256)",
  "function findHint(uint16,bool,uint96) view returns (uint96,uint96)",
  "function placeLimit(uint16,bool,uint96,uint32,bool,uint96,uint96) payable returns (uint64,uint32)",
  "function marketBuy(uint16,uint32,uint96) payable returns (uint32)",
  "function marketSell(uint16,uint32,uint96) returns (uint32)",
]);

let seed = 20261125;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
/** Round to the market's tick: three significant figures. */
const tick = (wei) => {
  let p = BigInt(Math.max(1, Math.round(wei))), scale = 1n;
  while (p >= 1000n) { p /= 10n; scale *= 10n; }
  return p * scale;
};

async function call(account, address, abi, functionName, args, value = 0n) {
  const w = createWalletClient({ account, chain: foundry, transport: http(RPC) });
  const hash = await w.writeContract({ address, abi, functionName, args, value });
  return pub.waitForTransactionReceipt({ hash });
}

// the crowd: anvil accounts 20+ that claimed a farmhand
const traders = [];
for (let i = 0; i < 50; i++) {
  const account = mnemonicToAccount(MNEMONIC, { addressIndex: 20 + i });
  const id = await pub.readContract({ address: dep.CharacterRegistry, abi: chars, functionName: "charOf", args: [account.address] });
  if (id) traders.push({ account, id });
}
const need = await pub.readContract({ address: dep.CharacterRegistry, abi: chars, functionName: "rankThreshold", args: [5] });
for (const t of traders) {
  if ((await pub.readContract({ address: dep.CharacterRegistry, abi: chars, functionName: "farmRank", args: [t.id] })) < 5) {
    await call(OWNER, dep.CharacterRegistry, chars, "addFarmXp", [t.id, need]);
  }
}
console.log(`${traders.length} traders at Farm Rank 5`);

// a price per item, in wei per unit: proportional to its energy, walking a little every hour
const price = Object.fromEntries(TRADED.map((k) => {
  const it = catalog.find((i) => i.key === k);
  return [k, { id: it.id, wei: Number(it.energyMilli) * 1e9 * (0.8 + rnd() * 0.4) }];
}));

let fills = 0, rests = 0, misses = 0;
for (let h = 0; h < HOURS; h++) {
  for (const k of TRADED) price[k].wei *= 1 + (rnd() - 0.48) * 0.12;
  for (const t of traders) {
    if (rnd() < 0.45) continue;
    const k = TRADED[Math.floor(rnd() * TRADED.length)];
    const { id, wei } = price[k];
    try {
      const held = Number(await pub.readContract({ address: dep.GameItems, abi: items, functionName: "inventoryOf", args: [t.account.address, id] }));
      const roll = rnd();
      if (held >= 2 && roll < 0.5) {
        // a seller rests an ask a little above the going price (pays the listing fee once)
        const p = tick(wei * (1 + 0.02 + rnd() * 0.08)), qty = 1 + Math.floor(rnd() * Math.min(4, held - 1));
        const [b, w] = await pub.readContract({ address: dep.GameItems, abi: items, functionName: "findHint", args: [id, false, p] });
        await call(t.account, dep.GameItems, items, "placeLimit", [id, false, p, qty, false, b, w]);
        rests++;
      } else if (roll < 0.62) {
        // a buyer rests a bid a little under it
        const p = tick(wei * (1 - 0.02 - rnd() * 0.08)), qty = 1 + Math.floor(rnd() * 3);
        const [b, w] = await pub.readContract({ address: dep.GameItems, abi: items, functionName: "findHint", args: [id, true, p] });
        await call(t.account, dep.GameItems, items, "placeLimit", [id, true, p, qty, false, b, w], p * BigInt(qty));
        rests++;
      } else if (held >= 1 && roll < 0.8) {
        // a seller in a hurry hits the bids
        await call(t.account, dep.GameItems, items, "marketSell", [id, Math.min(held, 1 + Math.floor(rnd() * 3)), tick(wei * 0.85)]);
        fills++;
      } else {
        // a buyer lifts the asks
        const max = tick(wei * 1.15), qty = 1 + Math.floor(rnd() * 3);
        await call(t.account, dep.GameItems, items, "marketBuy", [id, qty, max], max * BigInt(qty));
        fills++;
      }
    } catch (err) {
      misses++;
      if (misses < 6) console.log(`  ${(err.shortMessage ?? err.message).split("\n")[0]}`);
    }
  }
  await rpc("evm_increaseTime", [3600]);
  await rpc("evm_mine", []);
  console.log(`hour ${h + 1}: ${rests} resting orders, ${fills} market orders so far`);
}
console.log(`done: ${rests} resting, ${fills} market, ${misses} refused`);
