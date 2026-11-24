# Mayor service

Mayor Bramble, the valley's daily AI epoch (TECHSPEC §14). Today: **Quest Master** writes the day's errands and
publishes the errand pool. Next: NPC Director (Notice Board weights), Economy Guard (shadow first), Event Writer.

```
node src/epoch.ts --env staging --dry-run    # draft and validate, send nothing
node src/epoch.ts --env staging              # run the epoch (cron: 00:05 UTC)
```

| Env | |
|---|---|
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | Any OpenAI-compatible endpoint; the main model |
| `LLM_FALLBACK_MODEL` | Tried when the main model fails (another provider) |
| `MAYOR_KEY_FILE` | The operator key in a file only its owner can read (`chmod 600`). The operator holds only `QUEST_ROLE` and `ECONOMY_ROLE` |
| `MAYOR_DATA_DIR` | Epoch state and published texts (default `./data`); `content/<hash>.json` is the text behind each on-chain content hash |
| `MAYOR_HEARTBEAT_URL` | Pinged after each epoch (uptime monitor) |

Fences, before the contracts check again: formula rewards only (×0.8–1.2), at most 400E of goods per profession,
only goods a new farmhand of each profession can make alone, no words the valley never uses, no links. The model
sees catalog numbers and the open project, never player text. A failed model call retries twice with the
validator's notes, then the day's pool is made of earlier errands; with no pool, the contract uses the catalog's.
Reruns never send twice (`data/<env>/<day>.json`).
