import { readFile } from "node:fs/promises";
import { join } from "node:path";

// the skill exactly as agents load it, from the one copy in the repo (skill/SKILL.md)
export const dynamic = "force-static";

export async function GET() {
  const text = await readFile(join(process.cwd(), "../../skill/SKILL.md"), "utf8");
  return new Response(text, { headers: { "content-type": "text/markdown; charset=utf-8" } });
}
