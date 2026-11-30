import { readFileSync } from "node:fs";
import { createConfig } from "ponder";
import * as abis from "@farmhands/cli/abis";

// One instance per network (staging / mainnet), each with its own Postgres schema (TECHSPEC §12).
// DEPLOYMENT: packages/contracts/deployments/<env>.json (local, staging, prod) written by the deploy script.
// PONDER_RPC_URL: one or more comma-separated RPC URLs (two providers for failover). They must serve eth_getLogs:
// BNB Chain's own public bsc-dataseed endpoints refuse it.
const deployment = JSON.parse(
  readFileSync(process.env.DEPLOYMENT ?? "../../packages/contracts/deployments/local.json", "utf8"),
);
const rpcs = (process.env.PONDER_RPC_URL ?? "http://127.0.0.1:8545").split(",");

const contract = <const abi>(name: string, abi: abi) => ({
  chain: "valley" as const,
  abi,
  address: deployment[name] as `0x${string}`,
  startBlock: Number(deployment.startBlock),
});

export default createConfig({
  database: process.env.DATABASE_URL ? { kind: "postgres" } : { kind: "pglite" },
  chains: {
    valley: {
      id: Number(deployment.chainId),
      rpc: rpcs.length === 1 ? rpcs[0] : rpcs,
      // PONDER_POLL_MS: how often to look for a new block (default 1 s); a slower poll spares a free RPC tier
      pollingInterval: Number(process.env.PONDER_POLL_MS ?? 1000),
    },
  },
  contracts: {
    CharacterRegistry: contract("CharacterRegistry", abis.CharacterRegistryAbi),
    GameItems: contract("GameItems", abis.GameItemsAbi),
    GameActions: contract("GameActions", abis.GameActionsAbi),
    Workshop: contract("Workshop", abis.WorkshopAbi),
    Board: contract("Board", abis.BoardAbi),
    Shop: contract("Shop", abis.ShopAbi),
    Homestead: contract("Homestead", abis.HomesteadAbi),
    ProjectBoard: contract("ProjectBoard", abis.ProjectBoardAbi),
    QuestBook: contract("QuestBook", abis.QuestBookAbi),
    QuestBoard: contract("QuestBoard", abis.QuestBoardAbi),
    Drops: contract("Drops", abis.DropsAbi),
    EconomyConfig: contract("EconomyConfig", abis.EconomyConfigAbi),
    ItemRegistry: contract("ItemRegistry", abis.ItemRegistryAbi),
    RecipeBook: contract("RecipeBook", abis.RecipeBookAbi),
    Timelock: contract("Timelock", abis.TimelockControllerAbi),
  },
});
