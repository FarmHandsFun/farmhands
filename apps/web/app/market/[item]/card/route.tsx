// An item's share card (see lib/share.ts)
import { api, soft } from "../../../../lib/api";
import { bnb, icon, items } from "../../../../lib/game";
import { art, card } from "../../../../lib/og";

export async function GET(_req: Request, { params }: { params: Promise<{ item: string }> }) {
  const key = decodeURIComponent((await params).item).toLowerCase();
  const it = items.find((i) => i.key === key && i.tradable);
  if (!it) return card({ kicker: "Market Row", title: "Market Row", lines: ["Farmhands trade what they grow, dig and cut."] });
  const market = await soft(api.market(), null);
  const last = market?.items.find((r) => r.item === it.id)?.last;
  return card({
    kicker: "Market Row",
    title: it.name,
    lines: [last ? `Last trade ${bnb(last, 3)}` : "No trades yet", "Prices are set by players and can move."],
    picture: await art(icon(it.id).slice(1)),
    stats: [{ label: "Carries", value: `${Number(it.energyMilli) / 1000} E` }],
  });
}
