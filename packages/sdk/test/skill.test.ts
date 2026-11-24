// SK-8: the skill and the CLI never tell an agent to skip confirmation, ask for credentials, or use words the
// valley never uses (LORE §11). Runs in CI with the rest of the tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "../../..");
const files = [
  join(root, "skill/SKILL.md"),
  join(root, "skill/llms.txt"),
  ...readdirSync(join(import.meta.dirname, "../src")).filter((f) => f.endsWith(".ts")).map((f) => join(import.meta.dirname, "../src", f)),
];
const lines = files.flatMap((f) => readFileSync(f, "utf8").split("\n").map((text, i) => ({ where: `${f.slice(root.length + 1)}:${i + 1}`, text })));
const negated = /\b(never|not|no|don't|do not|without it|to themselves)\b/i;

test("no words the valley never uses", () => {
  const banned = /\b(earn|earnings|profit|passive income|yield farming|roi|invest|investment|cuan|jackpot|bet|gamble|gambling|lottery|guaranteed)\b/i;
  const hits = lines.filter((l) => banned.test(l.text));
  assert.deepEqual(hits.map((h) => h.where), [], hits.map((h) => `${h.where}: ${h.text.trim()}`).join("\n"));
});

test("credentials only ever appear in a refusal", () => {
  const cred = /seed phrase|private key|mnemonic|pairing code|password|secret key/i;
  const hits = lines.filter((l) => cred.test(l.text) && !negated.test(l.text));
  assert.deepEqual(hits.map((h) => h.where), [], hits.map((h) => `${h.where}: ${h.text.trim()}`).join("\n"));
});

test("nothing tells an agent to skip the Keeper's approval", () => {
  const bypass = /skip (the )?(confirm|approval|preview)|without (asking|approval|confirm)|auto[- ]?(approve|confirm|execute)|don't ask/i;
  // the one sanctioned case is the Keeper's own standing approval, which the skill fences in the same sentence
  const hits = lines.filter((l) => bypass.test(l.text) && !negated.test(l.text) && !/standing approval/i.test(l.text));
  assert.deepEqual(hits.map((h) => h.where), [], hits.map((h) => `${h.where}: ${h.text.trim()}`).join("\n"));
});

test("every baw command in the skill asks for JSON, and the CLI version is pinned to this package", () => {
  const skill = readFileSync(join(root, "skill/SKILL.md"), "utf8");
  const baw = [...skill.matchAll(/`(baw [^`]+)`/g)].map((m) => m[1]!).filter((c) => / (preview|execute|status|agent-id|settings|address|balance)\b/.test(c));
  assert.ok(baw.length >= 6);
  for (const c of baw) assert.match(c, /--json/, c);
  const { version } = JSON.parse(readFileSync(join(import.meta.dirname, "../package.json"), "utf8"));
  for (const f of ["skill/SKILL.md", "skill/llms.txt"]) {
    const pins = [...readFileSync(join(root, f), "utf8").matchAll(/@farmhands\/cli@([\d.]+)/g)].map((m) => m[1]);
    assert.ok(pins.length > 0 && pins.every((v) => v === version), `${f} pins @farmhands/cli@${version}`);
  }
});
