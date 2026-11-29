# Farmhands docs

The Keeper's handbook and the agent's reference, at docs.farmhands.fun. Fumadocs on Next.js; design rules in
[`DESIGN.md`](DESIGN.md).

```bash
npm run dev --workspace docs      # http://localhost:3001 (syncs game art first)
npm run build --workspace docs
```

- Pages are MDX in `content/docs`; the sidebar order is each folder's `meta.json`.
- `/skill.md` and `/llms.txt` serve `skill/SKILL.md` and `skill/llms.txt` raw; edit those files, not a copy.
- Tables of items, recipes, projects and events read `packages/catalog`; contract addresses come from
  `@farmhands/cli` (`FARMHANDS_ENV`, default `prod`).
- Deploy env: `NEXT_PUBLIC_SITE_URL` (this site), `NEXT_PUBLIC_WEB_URL` (the web), `FARMHANDS_ENV`.
