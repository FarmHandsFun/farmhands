import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, fallback, http, type Address } from "viem";
import { deployments } from "./generated/deployments.ts";

export type EnvName = "prod" | "staging" | "local";

export const CONTRACTS = [
  "CharacterRegistry", "GameItems", "GameActions", "Workshop", "Board", "Shop", "Homestead", "ProjectBoard",
  "QuestBook", "QuestBoard", "Drops", "EconomyConfig", "ItemRegistry", "RecipeBook", "RandomnessRouter",
] as const;
export type ContractName = (typeof CONTRACTS)[number];

// public BSC endpoints, tried in turn: one down or rate-limited moves the read to the next
const BSC = [
  "https://bsc-dataseed.bnbchain.org", "https://bsc-dataseed1.bnbchain.org", "https://bsc-dataseed2.bnbchain.org",
  "https://bsc-dataseed1.defibit.io", "https://bsc-dataseed1.ninicoin.io", "https://bsc-rpc.publicnode.com",
];
// the public API only adds the Mayor's words to quests; every number still comes from the chain
const BASE: Record<EnvName, { chainId: number; rpc: string[]; api: string }> = {
  prod: { chainId: 56, rpc: BSC, api: "https://api.farmhands.fun" },
  staging: { chainId: 56, rpc: BSC, api: "https://api-staging.farmhands.fun" },
  local: { chainId: 31337, rpc: ["http://127.0.0.1:8545"], api: "http://127.0.0.1:42069" },
};

export interface Env {
  name: EnvName;
  chainId: number;
  rpc: string[];
  api: string;
  addresses: Record<ContractName, Address>;
}

/** Contract addresses are pinned in the package for staging and prod, never taken from input or the API. The
 *  RPC list may be overridden (FARMHANDS_RPC, comma-separated): it only serves reads, never transactions. */
export function loadEnv(name: string): Env {
  if (!(name in BASE)) throw new Error(`unknown env "${name}" (prod, staging or local)`);
  const env = name as EnvName;
  let dep = deployments[env];
  if (env === "local") {
    // monorepo dev only; bundlers (the web, the docs) may leave import.meta.dirname undefined, so only local reads it
    const local = join(import.meta.dirname ?? ".", "../../contracts/deployments/local.json");
    if (existsSync(local)) dep = JSON.parse(readFileSync(local, "utf8"));
  }
  if (!dep) throw new Error(`Farmhands is not deployed on ${env} yet`);
  const addresses = Object.fromEntries(CONTRACTS.map((c) => [c, dep[c] as Address])) as Record<ContractName, Address>;
  return {
    name: env,
    chainId: BASE[env].chainId,
    rpc: process.env.FARMHANDS_RPC ? process.env.FARMHANDS_RPC.split(",") : BASE[env].rpc,
    api: process.env.FARMHANDS_API ?? BASE[env].api,
    addresses,
  };
}

/** Reads go out as JSON-RPC batches (one plan is a few hundred view calls) over the RPC list, with a timeout so
 *  a stalled endpoint moves on instead of hanging the agent's session. */
export const clientFor = (env: Env) =>
  createPublicClient({
    batch: { multicall: false },
    transport: fallback(env.rpc.map((url) => http(url, { batch: { batchSize: 100 }, timeout: 10_000, retryCount: 1 }))),
  });

/** The contract a `to` address belongs to, or undefined: anything else is refused. */
export function contractAt(env: Env, to: string): ContractName | undefined {
  return CONTRACTS.find((c) => env.addresses[c]?.toLowerCase() === to.toLowerCase());
}
