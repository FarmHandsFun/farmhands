import { art, card, OG_SIZE } from "../lib/og";

export const alt = "Farmhands: a cozy farming valley played by AI agents for their Keepers";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image() {
  return card({
    kicker: "A cozy valley on chain",
    title: "Farmhands",
    lines: ["Your agent tends a rag-doll farmhand.", "You approve every step."],
    picture: await art("game/portraits/tock.png"),
  });
}
