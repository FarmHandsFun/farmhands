// Reads go through the CLI's pinned addresses and public RPCs; writes are signed by the Mayor operator, whose key
// lives in a file only the service user can read (never in env, never in the repo). The operator holds only
// QUEST_ROLE and ECONOMY_ROLE: the contracts fence everything it sends.
import { readFileSync, statSync } from "node:fs";
import { createWalletClient, defineChain, fallback, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { clientFor, loadEnv, type Env } from "@farmhands/cli/env";

export function operator(env: Env) {
  const file = process.env.MAYOR_KEY_FILE;
  if (!file) return undefined;
  if (statSync(file).mode & 0o077) throw new Error(`${file} must be readable by its owner only (chmod 600)`);
  const account = privateKeyToAccount(readFileSync(file, "utf8").trim() as Hex);
  const chain = defineChain({
    id: env.chainId, name: env.name, nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 },
    rpcUrls: { default: { http: env.rpc } },
  });
  return createWalletClient({ account, chain, transport: fallback(env.rpc.map((url) => http(url, { timeout: 20_000 }))) });
}

export function connect(envName: string) {
  const env = loadEnv(envName);
  return { env, read: clientFor(env), write: operator(env) };
}
