#!/usr/bin/env node
// Storage layout guard for the upgradeable (UUPS) contracts. An upgrade may only append state: moving, retyping or
// removing a variable, or changing a struct already in storage, shifts every slot after it and corrupts live state.
//
//   node scripts/storage-layout.mjs check   # fails if a proxy's layout no longer extends its snapshot
//   node scripts/storage-layout.mjs write   # records the layouts, after a reviewed, append-only change
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const PROXIES = ["GameActions", "Workshop", "Board", "Shop", "Homestead", "ProjectBoard", "QuestBook", "QuestBoard", "Drops"];
const root = join(import.meta.dirname, "..");
const dir = join(root, "storage-layout");
// AST ids in type names change on every compile; the shape is what matters
const norm = (t) => t.replace(/(t_(?:struct|contract|enum)\([A-Za-z0-9_]+\))\d+/g, "$1");

function layout(name) {
  const raw = JSON.parse(execFileSync("forge", ["inspect", name, "storageLayout", "--json"], { cwd: root, encoding: "utf8" }));
  const storage = raw.storage.map((v) => ({ label: v.label, slot: v.slot, offset: v.offset, type: norm(v.type) }));
  const types = Object.fromEntries(
    Object.entries(raw.types ?? {}).map(([k, t]) => [
      norm(k),
      { numberOfBytes: t.numberOfBytes, members: t.members?.map((m) => ({ label: m.label, slot: m.slot, offset: m.offset, type: norm(m.type) })) },
    ]),
  );
  return { storage, types };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const mode = process.argv[2];
if (mode !== "check" && mode !== "write") {
  console.error("usage: node scripts/storage-layout.mjs check|write");
  process.exit(2);
}

let failed = 0;
mkdirSync(dir, { recursive: true });
for (const name of PROXIES) {
  const now = layout(name);
  const file = join(dir, `${name}.json`);
  if (mode === "write") {
    writeFileSync(file, JSON.stringify(now, null, 2) + "\n");
    continue;
  }
  if (!existsSync(file)) {
    console.error(`${name}: no snapshot; run write`);
    failed++;
    continue;
  }
  const was = JSON.parse(readFileSync(file, "utf8"));
  const problems = [];
  // every recorded variable keeps its place and type; new ones may only follow
  was.storage.forEach((v, i) => {
    if (!same(v, now.storage[i])) problems.push(`variable ${i} was ${JSON.stringify(v)}, now ${JSON.stringify(now.storage[i] ?? "gone")}`);
  });
  // every type already in storage keeps its exact shape (a struct that grows moves whatever is stored after it)
  for (const [k, t] of Object.entries(was.types)) {
    if (k in now.types && !same(t, now.types[k])) problems.push(`type ${k} changed shape`);
  }
  if (problems.length) {
    failed++;
    console.error(`${name}: storage layout broken\n  ${problems.join("\n  ")}`);
  } else console.log(`${name}: ok (${now.storage.length} variables)`);
}
if (mode === "write") console.log(`wrote ${PROXIES.length} layouts to storage-layout/`);
process.exit(failed ? 1 : 0);
