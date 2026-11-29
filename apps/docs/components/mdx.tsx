import defaultMdxComponents from "fumadocs-ui/mdx";
import { Callout } from "fumadocs-ui/components/callout";
import { Card, Cards } from "fumadocs-ui/components/card";
import { Step, Steps } from "fumadocs-ui/components/steps";
import { Tab, Tabs } from "fumadocs-ui/components/tabs";
import { loadEnv, CONTRACTS } from "@farmhands/cli/env";
import items from "../../../packages/catalog/items.json";
import recipes from "../../../packages/catalog/recipes.json";
import npcs from "../../../packages/catalog/npcs.json";
import projects from "../../../packages/catalog/projects.json";
import events from "../../../packages/catalog/events.json";

type Item = (typeof items)[number] & {
  profession?: string;
  E?: number;
  gather?: { cycleSec: number; seedMarks: number; unlock: { profLevel?: number; rank?: number }; region: string };
  tool?: { type: string; tier: string; yieldBps: number; durability: number };
  food?: { restoreBps: number };
  decor?: { charm: number; storageSlots?: number };
  drop?: boolean;
};
const ITEMS = items as Item[];
const byKey = new Map(ITEMS.map((i) => [i.key, i]));
const nameOf = (key: string) => byKey.get(key)?.name ?? key.replace(/_/g, " ");
const hours = (s: number) => (s % 3600 === 0 ? `${s / 3600} h` : `${Math.round(s / 60)} min`);
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** A game icon beside a name, at the art's own 2x scale. Decorative: the name next to it carries the meaning. */
function Icon({ k }: { k: string }) {
  return <img src={`/game/icons/${k}.png`} alt="" width={24} height={24} className="fh-icon" />;
}

function Name({ k }: { k: string }) {
  return (
    <span className="fh-name">
      <Icon k={k} />
      {nameOf(k)}
    </span>
  );
}

/** An Old Hand speaking beside the text, with their portrait. */
export function Npc({ who, children }: { who: string; children: React.ReactNode }) {
  const npc = npcs.find((n) => n.key === who);
  return (
    <aside className="fh-npc not-prose">
      <img src={`/game/portraits/${who}.png`} alt="" width={64} height={64} />
      <div>
        <p className="fh-npc-name">{npc?.name ?? who}</p>
        <div className="fh-npc-says">{children}</div>
      </div>
    </aside>
  );
}

/** What a profession gathers: cycle, seed cost, when it unlocks. Straight from the catalog. */
export function GatherTable({ profession }: { profession: "farmer" | "miner" | "woodcutter" }) {
  const rows = ITEMS.filter((i) => i.class === "T0" && i.profession === profession && i.gather);
  return (
    <table>
      <thead>
        <tr><th scope="col">Good</th><th scope="col">One cycle</th><th scope="col">Seed</th><th scope="col">Opens at</th><th scope="col">Where</th></tr>
      </thead>
      <tbody>
        {rows.map((i) => (
          <tr key={i.key}>
            <th scope="row"><Name k={i.key} /></th>
            <td>{hours(i.gather!.cycleSec)}</td>
            <td>{i.gather!.seedMarks ? `${i.gather!.seedMarks} ${i.gather!.seedMarks === 1 ? "Mark" : "Marks"}` : "free"}</td>
            <td>{i.gather!.unlock.profLevel ? `${cap(profession)} level ${i.gather!.unlock.profLevel}` : i.gather!.unlock.rank ? `Farm Rank ${i.gather!.unlock.rank}` : "from the start"}</td>
            <td>{i.gather!.region === "loamwick" ? "Loamwick Valley" : "Silverfell Heights"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type Recipe = (typeof recipes)[number];
const learned = (r: Recipe) => {
  const s = r.source as { type: string; value: string | number | null };
  switch (s.type) {
    case "start": return "known from the start";
    case "profLevel": return `${cap(r.profession ?? "")} level ${s.value}`;
    case "rank": return `Farm Rank ${s.value}`;
    case "quest": return "a quest reward";
    case "event": return "an event shop";
    case "scroll": return "a Recipe Scroll";
    case "project": return `the ${projects.projects.find((p) => p.key === s.value)?.name ?? s.value} project`;
    default: return s.type;
  }
};

/** Recipes, filtered by station or by profession. Ember is what one craft costs. */
export function RecipeTable({ station, profession }: { station?: "processing" | "workbench"; profession?: string }) {
  const rows = recipes.filter((r) => (!station || r.station === station) && (!profession || r.profession === profession));
  return (
    <table>
      <thead>
        <tr><th scope="col">Makes</th><th scope="col">From</th><th scope="col">Ember</th><th scope="col">Learned from</th></tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <th scope="row"><Name k={r.output[0] as string} />{(r.output[1] as number) > 1 ? ` ×${r.output[1]}` : ""}</th>
            <td>{r.inputs.map(([k, n]) => `${n} ${nameOf(k as string)}`).join(", ")}</td>
            <td>{r.energy}</td>
            <td>{learned(r)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const CLASSES: Record<string, string> = {
  T0: "Raw goods", T1: "Processed goods", COMPONENT: "Components", TOOL: "Tools", KIT: "Repair", FOOD: "Food",
  DECOR: "Decor", T3: "Rare finds", SCROLL: "Recipe Scrolls", TICKET: "Festival Tickets",
};

/** Every item in the catalog, one table per kind. Marks are not an item a Pack holds, so they are left out. */
export function ItemTable({ kind }: { kind: keyof typeof CLASSES }) {
  const rows = ITEMS.filter((i) => i.class === kind);
  return (
    <table>
      <thead>
        <tr><th scope="col">Item</th><th scope="col">Stack</th><th scope="col">Tradable</th><th scope="col">Notes</th></tr>
      </thead>
      <tbody>
        {rows.map((i) => (
          <tr key={i.key}>
            <th scope="row"><Name k={i.icon ?? i.key} /></th>
            <td>{i.stack}</td>
            <td>{i.tradable ? "yes" : "no"}</td>
            <td>{notes(i)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function notes(i: Item) {
  if (i.tool) return `${cap(i.tool.tier)} ${i.tool.type}: ${(i.tool.yieldBps / 10000).toFixed(2).replace(/0$/, "")}× yield, ${i.tool.durability} uses`;
  if (i.food) return `restores Ember (${i.food.restoreBps / 100}% of what it took to make)`;
  if (i.decor) return `${i.decor.charm} Charm${i.decor.storageSlots ? `, +${i.decor.storageSlots} storage slots` : ""}`;
  if (i.drop) return "rare find";
  if (i.class === "T0" && i.profession) return `${cap(i.profession)}s gather it`;
  return "";
}

/** The Restoration Projects in order, with each bundle's goods. */
export function ProjectTable() {
  return (
    <table>
      <thead>
        <tr><th scope="col">Project</th><th scope="col">Bundles, in order</th><th scope="col">When it stands</th></tr>
      </thead>
      <tbody>
        {projects.projects.map((p) => (
          <tr key={p.key}>
            <th scope="row">{p.name}</th>
            <td>{p.bundles.map((b) => `${cap(b.key.replace(/_/g, " "))} (${b.items.map(nameOf).join(" + ")})`).join(", ")}</td>
            <td>{UNLOCKS[p.key]}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
const UNLOCKS: Record<string, string> = {
  grand_barn: "the Valley Storehouse (+16 storage for everyone), crops grow 5% faster for every Farmer, the Quartermaster's bulk orders",
  old_mill: "water power: Flour and Plank come out 10% more, and Hollis the Miller moves in",
  silverfell_bridge: "the Highland Road: Silverfell Heights goods grow 15% faster",
};

const EVENT_NAMES: Record<string, string> = {
  rainy_week: "Rainy Week", bloom_festival: "Bloom Festival", harvest_moon_fair: "Harvest Moon Fair",
  deep_vein_rumble: "Deep Vein Rumble", whisperwood_wakes: "Whisperwood Wakes", peddlers_caravan: "Peddlers' Caravan",
  founders_day: "Founders' Day", frost_snap: "Frost Snap",
};
const pct = (bps: number) => `${bps > 10000 ? "+" : "−"}${Math.abs(bps - 10000) / 100}%`;

/** The weekly event catalog: what each one changes and what its ticket shop sells. */
export function EventTable() {
  return (
    <table>
      <thead>
        <tr><th scope="col">Event</th><th scope="col">What changes for 7 days</th><th scope="col">Ticket shop</th></tr>
      </thead>
      <tbody>
        {events.map((e) => {
          const fx: string[] = [];
          const eff = e.effects as Record<string, Record<string, number> | number>;
          for (const [k, v] of Object.entries((eff.growthTimeBps ?? {}) as Record<string, number>)) fx.push(`${cap(k)} crops grow in ${pct(v)} time`);
          for (const [k, v] of Object.entries((eff.yieldBps ?? {}) as Record<string, number>)) fx.push(`${cap(k)} yield ${pct(v)}`);
          for (const [k, v] of Object.entries((eff.dropBps ?? {}) as Record<string, number>)) fx.push(`${cap(k)} rare finds ${pct(v)}`);
          for (const [k, v] of Object.entries((eff.itemYieldBps ?? {}) as Record<string, number>)) fx.push(`${nameOf(k)} ${pct(v)}`);
          if (typeof eff.foodBps === "number") fx.push(`food restores ${pct(eff.foodBps)}`);
          if (typeof eff.amberFragments === "number") fx.push("Ancient Amber shows more of the past");
          const orders = (e as { eventOrders?: string[] }).eventOrders;
          if (orders) fx.push(`event orders for ${orders.map(nameOf).join(", ")}`);
          return (
            <tr key={e.key}>
              <th scope="row">{EVENT_NAMES[e.key] ?? e.key}</th>
              <td>{fx.length ? fx.join("; ") : "event orders and the ticket shop only"}</td>
              <td><Name k={e.shop.decor} /> for {e.shop.tickets} tickets</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const ROLE_OF: Record<string, string> = {
  CharacterRegistry: "Farmhands, their names, levels and learned recipes. Can only add XP and recipes, never take them.",
  GameItems: "Every Pack, Marks and storage, and Market Row with its escrow.",
  GameActions: "Work, Ember, slots, tools, eating and claiming.",
  Workshop: "Crafting and discarding.",
  Board: "The Notice Board's orders.",
  Shop: "The NPC shop, the collector, Pim's cart and the event shop.",
  Homestead: "Upgrades, storage trips, decor and switching profession.",
  ProjectBoard: "Restoration Projects, donations, tiers and bundle rewards.",
  QuestBook: "The quest catalog and the Mayor's daily errands.",
  QuestBoard: "Each farmhand's quest log and progress.",
  Drops: "Rare-find rolls and settling them.",
  EconomyConfig: "The Mayor's numbers, inside fixed fences, and the event calendar.",
  ItemRegistry: "The item catalog. Append-only.",
  RecipeBook: "The recipe catalog. Append-only.",
  RandomnessRouter: "Asks the randomness oracle for rare-find rolls.",
};
const UPGRADEABLE = new Set(["GameActions", "Workshop", "Board", "Shop", "Homestead", "ProjectBoard", "QuestBook", "QuestBoard", "Drops"]);

/** Every Farmhands contract, what it holds, whether its logic can change, and its address once deployed. Addresses
 *  come from the CLI's pinned list, the same list agents use, never from a server. */
export function ContractTable() {
  let env: ReturnType<typeof loadEnv> | null = null;
  try {
    env = loadEnv(process.env.FARMHANDS_ENV ?? "prod");
  } catch {
    /* not deployed on this env yet */
  }
  const explorer = env?.chainId === 56 ? "https://bscscan.com/address/" : null;
  return (
    <>
      {env ? null : (
        <Callout title="Addresses appear here at launch">
          The contracts go live with the valley. Until then this table lists what each one does; the addresses fill in
          from the same pinned list the CLI uses (<code>farmhands contracts</code>).
        </Callout>
      )}
      <table>
        <thead>
          <tr><th scope="col">Contract</th><th scope="col">Holds</th><th scope="col">Logic</th>{env ? <th scope="col">Address</th> : null}</tr>
        </thead>
        <tbody>
          {CONTRACTS.map((c) => (
            <tr key={c}>
              <th scope="row"><code>{c}</code></th>
              <td>{ROLE_OF[c]}</td>
              <td>{UPGRADEABLE.has(c) ? "upgradeable, only through the 48-hour timelock" : c === "RandomnessRouter" ? "replaceable, only through the timelock" : "fixed forever"}</td>
              {env ? (
                <td>
                  {explorer ? <a href={`${explorer}${env.addresses[c]}`}><code>{env.addresses[c]}</code></a> : <code>{env.addresses[c]}</code>}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export const mdxComponents = {
  ...defaultMdxComponents,
  Callout,
  Card,
  Cards,
  Step,
  Steps,
  Tab,
  Tabs,
  Npc,
  GatherTable,
  RecipeTable,
  ItemTable,
  ProjectTable,
  EventTable,
  ContractTable,
  Name,
};
