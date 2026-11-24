import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, http, type Address } from "viem";
import { deployments } from "./generated/deployments.ts";

export type EnvName = "prod" | "staging" | "local";

export const CONTRACTS = [
  "CharacterRegistry", "GameItems", "GameActions", "Workshop", "Board", "Shop", "Homestead", "ProjectBoard",
  "QuestBook", "QuestBoard", "Drops", "EconomyConfig", "ItemRegistry", "RecipeBook", "RandomnessRouter",
] as const;
export type ContractName = (typeof CONTRACTS)[number];

const BASE: Record<EnvName, { chainId: number; rpc: string; api: string }> = {
  prod: { chainId: 56, rpc: "https://bsc-dataseed.bnbchain.org", api: "https://api.farmhands.fun" },
  staging: { chainId: 56, rpc: "https://bsc-dataseed.bnbchain.org", api: "https://api-staging.farmhands.fun" },
  local: { chainId: 31337, rpc: "http://127.0.0.1:8545", api: "http://127.0.0.1:42069" },
};

export interface Env {
  name: EnvName;
  chainId: number;
  rpc: string;
  api: string;
  addresses: Record<ContractName, Address>;
}

/** Contract addresses are pinned in the package for staging and prod, never taken from input or the API. The
 *  RPC and API URLs may be overridden (FARMHANDS_RPC / FARMHANDS_API): they only serve reads. */
export function loadEnv(name: string): Env {
  if (!(name in BASE)) throw new Error(`unknown env "${name}" (prod, staging or local)`);
  const env = name as EnvName;
  let dep = deployments[env];
  const local = join(import.meta.dirname, "../../contracts/deployments/local.json"); // monorepo dev only
  if (env === "local" && existsSync(local)) dep = JSON.parse(readFileSync(local, "utf8"));
  if (!dep) throw new Error(`Farmhands is not deployed on ${env} yet`);
  const addresses = Object.fromEntries(CONTRACTS.map((c) => [c, dep[c] as Address])) as Record<ContractName, Address>;
  return {
    name: env,
    chainId: BASE[env].chainId,
    rpc: process.env.FARMHANDS_RPC ?? BASE[env].rpc,
    api: process.env.FARMHANDS_API ?? BASE[env].api,
    addresses,
  };
}

export const clientFor = (env: Env) => createPublicClient({ transport: http(env.rpc) });

/** The contract a `to` address belongs to, or undefined: anything else is refused. */
export function contractAt(env: Env, to: string): ContractName | undefined {
  return CONTRACTS.find((c) => env.addresses[c]?.toLowerCase() === to.toLowerCase());
}

export async function api<T = any>(env: Env, path: string): Promise<T> {
  const res = await fetch(env.api + path);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `API ${res.status} on ${path}`);
  return body as T;
}
