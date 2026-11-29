// Copies the few pieces of game art the docs use (portraits, item icons, the logo) from the repo's assets/ into
// public/game (git-ignored). Runs before dev and build, like the web's own sync.
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const from = join(import.meta.dirname, "../../../assets");
const to = join(import.meta.dirname, "../public/game");
const parts = ["brand", "icons", "portraits"];
rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
for (const p of parts) {
  if (existsSync(join(from, p))) cpSync(join(from, p), join(to, p), { recursive: true, filter: (src) => !/\/_[a-z0-9]+(\/|$)|_sheet\.png$|\/test\//.test(src) });
}
console.log(`game art: ${parts.join(", ")} -> public/game`);
