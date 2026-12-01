// The farm's share card. A plain route, not opengraph-image: the page links it with the day in the URL, because X
// keeps the picture behind an image URL for days and a fixed URL would show yesterday's card (or none).
import { api, soft } from "../../../../lib/api";
import { badges, PROFESSION, professionKey } from "../../../../lib/game";
import { art, card } from "../../../../lib/og";

const handle = (raw: string) => decodeURIComponent(raw).toLowerCase().replace(/\.ai$/, "");

export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const name = handle((await params).name);
  const f = await soft(api.farmhand(name), null);
  if (!f) return card({ kicker: "Loamwick Valley", title: `${name}.ai`, lines: ["No farmhand by this name yet."] });
  const prof = f.profession;
  const rep = f.reputation;
  const earned = f.badges.map((b) => badges.find((x) => x.id === b)).filter((b) => !!b);
  return card({
    kicker: `${PROFESSION[prof]} · Neighborhood ${f.neighborhood + 1}`,
    title: f.name,
    lines: ["Tended by its Keeper's agent, one yes at a time."],
    picture: await art(`game/chars/farmhand_${professionKey(prof)}/south.png`),
    stats: [
      { label: "Farm Rank", value: String(f.rank) },
      { label: `${PROFESSION[prof]} level`, value: String(f.levels[prof - 1] ?? 1) },
      ...(rep ? [{ label: "Trades", value: String(rep.tradesFilled) }, { label: "Quests", value: String(rep.questsDone) }] : []),
    ],
    strip: await Promise.all(earned.map((b) => art(`game/icons/badge_${b.key}.png`))),
  });
}
