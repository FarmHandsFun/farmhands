// A lively local valley for web and indexer work: dozens of farmhands (mixed professions) claim and play a few
// sessions through the CLI's own planner, so the web sees real chain data instead of fixtures. Local anvil only.
//
//   node scripts/crowd.mjs [count] [sessions]
import { createPublicClient, createWalletClient, encodeFunctionData, http, parseAbi } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "../../..");
const { plan } = await import(join(root, "packages/sdk/src/plan.ts"));
const { encode } = await import(join(root, "packages/sdk/src/encode.ts"));
const { loadEnv } = await import(join(root, "packages/sdk/src/env.ts"));
const dep = JSON.parse(readFileSync(join(root, "packages/contracts/deployments/local.json"), "utf8"));
const RPC = "http://127.0.0.1:8545";
const COUNT = Number(process.argv[2] ?? 48), SESSIONS = Number(process.argv[3] ?? 3);
// anvil's default mnemonic; accounts 20+ so they never collide with the e2e Keepers
const MNEMONIC = "test test test test test test test test test test test junk";
const NAMES = ["maple", "thistle", "clover", "bramblewick", "fennel", "marigold", "pebble", "rowan", "sorrel", "tansy",
  "willowby", "acorn", "barley", "cinder", "dandelion", "elderberry", "fernwood", "ginger", "hazel", "ivy", "juniperjo",
  "kettle", "lupin", "mossy", "nettle", "oakley", "parsnip", "quill", "radish", "saffron", "tumble", "umber", "violet",
  "wicker", "yarrow", "zinnia", "button", "patch", "thimble", "spool", "burlap", "gingham", "tweed", "calico", "muslin",
  "twine", "bobbin", "stitch", "linen", "felt"];

const pub = createPublicClient({ chain: foundry, transport: http(RPC), pollingInterval: 50 }); // anvil mines at once
const rpc = (method, params) => pub.request({ method, params });
const env = loadEnv("local");
const agentId = await pub.readContract({ address: dep.CharacterRegistry, abi: parseAbi(["function agentId() view returns (address)"]), functionName: "agentId" });

async function send(account, tx) {
  const w = createWalletClient({ account, chain: foundry, transport: http(RPC) });
  const hash = await w.sendTransaction({ to: tx.to, data: tx.data, value: BigInt(tx.value ?? 0) });
  return pub.waitForTransactionReceipt({ hash });
}

const keepers = [];
for (let i = 0; i < Math.min(COUNT, NAMES.length); i++) {
  const account = mnemonicToAccount(MNEMONIC, { addressIndex: 20 + i });
  await rpc("anvil_setBalance", [account.address, "0x56BC75E2D63100000"]); // 100 local ETH for gas and roll fees
  await send(mnemonicToAccount(MNEMONIC, { addressIndex: 0 }), {
    to: agentId, data: encodeFunctionData({ abi: parseAbi(["function set(address,string)"]), functionName: "set", args: [account.address, NAMES[i]] }),
  });
  const profession = ["farmer", "miner", "woodcutter"][i % 3];
  try {
    await send(account, await encode(env, "claim", [profession]));
    keepers.push({ name: `${NAMES[i]}.ai`, account });
  } catch (err) {
    console.log(`skip ${NAMES[i]}: ${err.shortMessage ?? err.message}`);
  }
}
console.log(`${keepers.length} farmhands claimed`);

for (let s = 1; s <= SESSIONS; s++) {
  let sent = 0;
  for (const k of keepers) {
    try {
      const p = await plan(env, k.name, { from: k.account.address });
      for (const step of p.steps) {
        await send(k.account, step);
        sent++;
      }
    } catch (err) {
      console.log(`  ${k.name}: ${(err.shortMessage ?? err.message).split("\n")[0]}`);
    }
  }
  console.log(`session ${s}: ${sent} transactions`);
  // the first crop of a slot takes 2 minutes; later ones take hours
  await rpc("evm_increaseTime", [s === 1 ? 130 : 5 * 3600]);
  await rpc("evm_mine", []);
}
