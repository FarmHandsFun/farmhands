# Mayor service

Mayor Bramble, the valley's daily AI epoch (TECHSPEC §14), run once a day by cron at 00:05 UTC:

1. **Quest Master**: the day's errands (`createQuest`) and the errand pool (`publishErrandPool`).
2. **Economy Guard + NPC Director**: the day's decree, at most 2 parameter moves and 5 Notice Board weights with
   reasons (`propose`, `proposeOrderWeights`), plus the valley's measured median Farm Rank (no model involved).
   In SHADOW mode (the first mainnet week) the contract only records them.
3. **Event Writer** (Mondays, when no event is running or waiting): one catalog event and its opening words
   (`scheduleEvent`). Effects always come from the catalog.

The numbers come from the indexer (`/api/stats/mayor`); without them the decree is skipped, never guessed. Every
text (errand dialogue, decree reasons, event narrative) is stored under the hash that goes on chain and served by
the indexer at `/api/content/<hash>` only while it still matches.

```
node src/epoch.ts --env staging --dry-run    # draft and validate, send nothing
node src/epoch.ts --env staging              # run the epoch (cron: 00:05 UTC)
node src/review.ts --env staging [--days 3]  # the owner's review: recent output, Guard mode, freeze/veto commands
```

| Env | |
|---|---|
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | Any OpenAI-compatible endpoint; the main model |
| `LLM_FALLBACK_MODEL` | Tried when the main model fails (another provider) |
| `MAYOR_KEY_FILE` | The operator key in a file only its owner can read (`chmod 600`). The operator holds only `QUEST_ROLE` and `ECONOMY_ROLE` |
| `MAYOR_DATA_DIR` | Epoch state and published texts (default `./data`); `content/<hash>.json` is the text behind each on-chain content hash |
| `MAYOR_HEARTBEAT_URL` | Pinged after each epoch (uptime monitor) |
| `MAYOR_STATS_URL` | Overrides the indexer stats URL (default `<api>/api/stats/mayor`) |

```
# crontab of the mayor user on the server
5 0 * * * cd /opt/farmhands/services/mayor && set -a && . ./.env && node src/epoch.ts --env prod >> data/epoch.log 2>&1
```

Fences, before the contracts check again: formula rewards only (×0.8–1.2), at most 400E of goods per profession,
only goods a new farmhand of each profession can make alone, no words the valley never uses, no links. The model
sees catalog numbers and the open project, never player text. A failed model call retries twice with the
validator's notes, then the day's pool is made of earlier errands; with no pool, the contract uses the catalog's.
Reruns never send twice (`data/<env>/<day>.json`).
