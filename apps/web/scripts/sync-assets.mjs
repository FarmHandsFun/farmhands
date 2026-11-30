// Copies the game art from the repo's assets/ into public/game (git-ignored), so the web serves exactly the files
// the art pipeline produced. Runs before dev and build. Test sheets, review crops and archived art (folders named
// _something, such as _iso for the old angled buildings) stay out.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const from = join(import.meta.dirname, "../../../assets");
const to = join(import.meta.dirname, "../public/game");
const parts = ["audio", "brand", "buildings", "chars", "decor", "icons", "portraits", "props", "slots", "tiles", "ui"];
rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
for (const p of parts) {
  if (existsSync(join(from, p))) cpSync(join(from, p), join(to, p), { recursive: true, filter: (src) => !/\/_[a-z0-9]+(\/|$)|_sheet\.png$|\/test\//.test(src) });
}
// Wang tilesets: corners (NW NE SW SE, 0 = lower terrain, 1 = upper) -> the tile's x,y in its sheet. Sets with a
// raised wall (25 tiles) are picked by their 4x4 vertex pattern instead, under "*": [pattern, x, y] with 0 lower,
// 1 upper, 2 the wall's foot and 255 "any".
const wang = {};
for (const f of readdirSync(join(from, "tiles")).filter((f) => f.endsWith(".json"))) {
  const d = JSON.parse(readFileSync(join(from, "tiles", f), "utf8"));
  const tiles = d.tileset_data.tiles;
  const bit = (c) => (c === "upper" ? 1 : 0);
  wang[f.slice(0, -5)] = tiles.length > 16
    ? { "*": tiles.map((t) => [[0, 1, 2, 3].flatMap((r) => t.pattern_4x4[`row_${r}`]), t.bounding_box.x, t.bounding_box.y]) }
    : Object.fromEntries(tiles.map((t) => [
      `${bit(t.corners.NW)}${bit(t.corners.NE)}${bit(t.corners.SW)}${bit(t.corners.SE)}`, [t.bounding_box.x, t.bounding_box.y],
    ]));
}
writeFileSync(join(to, "tiles", "wang.json"), JSON.stringify(wang));
console.log(`game art: ${parts.join(", ")} -> public/game; ${Object.keys(wang).length} Wang tilesets`);
