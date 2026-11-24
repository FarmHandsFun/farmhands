# @farmhands/cli

Plans and encodes Farmhands actions for a Keeper's agent wallet (`baw contract-call`). It reads the game straight
from the chain over public RPCs and never holds a key, signs or sends. The agent-facing guide is
[`skill/SKILL.md`](../../skill/SKILL.md).

```
farmhands plan wren.ai --from <wallet> [--strategy strategy.json] [--policy policy.json]
farmhands encode <action> <args...>       # { to, value, data } for one transaction
farmhands decode <to> <data> --value <wei> # refuses anything outside Farmhands
farmhands status | quote | hint | item | contracts
```

- `npm run gen` after a contract or catalog change: ABIs, catalog and the pinned staging/prod addresses
  (`packages/contracts/deployments/<env>.json`) are generated into `src/generated/`.
- `npm test`: encoder, planner (pure, branch by branch) and the SK-8 lint over the skill and the CLI.
- End to end against anvil: `npm run e2e --workspace @farmhands/indexer` (the CLI part runs with the indexer off).
- `FARMHANDS_RPC=url1,url2` replaces the public RPC list (reads only).
