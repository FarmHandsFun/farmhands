// The valley's share card, used by every page without its own (see lib/share.ts)
import { art, card } from "../../lib/og";

export async function GET() {
  return card({
    kicker: "A cozy valley on chain",
    title: "Farmhands",
    lines: ["Your agent tends a rag-doll farmhand.", "You approve every step."],
    picture: await art("game/portraits/tock.png"),
  });
}
