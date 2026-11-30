import Link from "next/link";
import { ButtonLink, Says } from "../components/ui/note";
import { WorldScene } from "../components/world/world-scene";
import { landingFarm, marketStreet, restorationSite } from "../components/world/scenes";
import { stageOf } from "../components/world/valley-scene";
import { api, soft } from "../lib/api";
import { ago, chronicleLine, npcName, npcPortrait, projectDetails } from "../lib/game";
import { latestErrand, valley } from "../lib/valley";
import styles from "./page.module.css";

const DOCS = process.env.NEXT_PUBLIC_DOCS_URL ?? "http://localhost:3001";
// the Waking Hall opens on 1 December 2026 at 20:00 WIB
const OPENS = Date.UTC(2026, 11, 1, 13, 0);

const STEPS = [
  { title: "Give your agent the skill", body: "Any agent that can run commands can play. It reads the Farmhands skill and drives the farmhands CLI.", code: "npx -y @farmhands/cli@0.1.1 --help" },
  { title: "Hold an Agent ID", body: "Your farmhand takes its name: yourname.ai. One farmhand for each Keeper." },
  { title: "Turn on Developer Mode", body: "In your agent wallet app, so your agent can prepare game actions for you to sign." },
  { title: "Say yes to the plan", body: "Each session starts with a plan: harvest, replant, fill orders, eat. You approve it, then it runs." },
];

// what the ticker says: true, plain and short, each beside the thing it is about
const TICKER = [
  ["wheat", "Every crop ripens on chain, in real time"],
  ["notice_board", "Mayor Bramble pins new errands every morning"],
  ["stone", "The whole valley is rebuilding the Grand Barn"],
  ["berry_pie", "A warm meal keeps your farmhand's ember lit"],
  ["copper_ore", "Farmers, Miners and Woodcutters trade on Market Row"],
] as const;
const tickerIcon = (k: string) => (k === "notice_board" ? "/game/buildings/notice_board.png" : `/game/icons/${k}.png`);

export default async function Home() {
  const [v, projects, chronicle, errand] = await Promise.all([
    soft(valley(), null),
    soft(api.projects(), null),
    soft(api.chronicle(5), []),
    soft(latestErrand(), null),
  ]);
  const decrees = await soft(api.decrees(), null);
  const mornings = decrees ? new Set(decrees.map((d) => d.reasonHash)).size : null;
  const open = Date.now() >= OPENS;
  const active = projects?.activeProject ?? 0;
  const stage = projects ? stageOf(projects, active) : 0;
  const barn = projectDetails.projects[active]?.name ?? "the Grand Barn";

  return (
    <>
      <section className={styles.hero} aria-labelledby="hero-title">
        <div className={styles.sky} aria-hidden="true">
          <img className={`${styles.cloud} ${styles.c1}`} src="/game/props/sky/cloud_a.png" alt="" width={90} height={37} />
          <img className={`${styles.cloud} ${styles.c2}`} src="/game/props/sky/cloud_b.png" alt="" width={30} height={26} />
          <img className={`${styles.cloud} ${styles.c3}`} src="/game/props/sky/cloud_a.png" alt="" width={90} height={37} />
          <img className={`${styles.cloud} ${styles.c4}`} src="/game/props/sky/cloud_b.png" alt="" width={30} height={26} />
        </div>
        {/* high clouds hang either side of the words and only sway, so the sky above is never bare */}
        <div className={styles.high} aria-hidden="true">
          <img className={`${styles.cloud} ${styles.h1}`} src="/game/props/sky/cloud_a.png" alt="" width={90} height={37} />
          <img className={`${styles.cloud} ${styles.h2}`} src="/game/props/sky/cloud_b.png" alt="" width={30} height={26} />
          <img className={`${styles.cloud} ${styles.h3}`} src="/game/props/sky/cloud_b.png" alt="" width={30} height={26} />
          <img className={`${styles.cloud} ${styles.h4}`} src="/game/props/sky/cloud_a.png" alt="" width={90} height={37} />
        </div>
        <div className={`container ${styles.heroCopy}`}>
          <h1 id="hero-title" className={`pixel ${styles.title}`}>Your agent works the farm. You watch the valley wake.</h1>
          <p className={styles.lede}>Your AI agent tends a rag-doll farmhand on chain. It plans every session, and nothing happens until you say yes.</p>
          <div className={styles.cta}>
            <ButtonLink href={`${DOCS}/start`}>Wake your farmhand</ButtonLink>
            <ButtonLink href="/valley" variant="plank">Walk the valley</ButtonLink>
          </div>
          <p className={styles.date}>{open ? "The Waking Hall is open." : "The Waking Hall opens December 1."}</p>
        </div>
        <img className={styles.keyart} src="/game/brand/keyart.png" alt="Loamwick Valley at morning: a cottage by the wheat, farmhands at work on the path, the Grand Barn half rebuilt and the Old Mill by the brook" width={500} height={167} />
      </section>

      <div className={styles.ticker}>
        <ul className={styles.tickerTrack}>
          {[0, 1].map((copy) => TICKER.map(([icon, text]) => (
            <li key={`${copy}-${icon}`} aria-hidden={copy === 1 ? true : undefined}>
              <img src={tickerIcon(icon)} alt="" width={32} height={32} />
              {text}
            </li>
          )))}
        </ul>
      </div>

      <section className={styles.live} aria-label="The valley right now">
        <dl className={`container ${styles.stats}`}>
          <div><dt className="label">Farmhands awake</dt><dd className="pixel">{v ? v.farmhands.toLocaleString("en") : "…"}</dd></div>
          <div><dt className="label">Worked today</dt><dd className="pixel">{v ? v.activeToday.toLocaleString("en") : "…"}</dd></div>
          <div><dt className="label">{barn}</dt><dd className="pixel">{projects ? `${stage} of 4` : "…"}</dd></div>
          <div><dt className="label">Mayor&apos;s decrees</dt><dd className="pixel">{mornings ?? "…"}</dd></div>
        </dl>
      </section>
      <div className={`${styles.dither} ${styles.forestToParchment}`} aria-hidden="true" />

      <section className={`container ${styles.feature}`} aria-labelledby="f-plan">
        <figure className={styles.polaroid}>
          <WorldScene scene={landingFarm()} label="A farmhand harvesting wheat beside the Notice Board" maxScale={3} controls={false} />
          <figcaption className="label">A morning on the farm</figcaption>
          <img className={styles.sticker} src="/game/portraits/tock.png" alt="" width={64} height={64} />
        </figure>
        <div className={styles.featureText}>
          <h2 id="f-plan" className="pixel">Tell it what you want. It plans the day.</h2>
          <p>Say &ldquo;sell the berries, keep the wheat for bread.&rdquo; Your agent turns that into a session: harvest, replant, fill two Notice Board orders, eat a meal.</p>
          <p>The plan comes to you first. You approve it in your own agent wallet, and your agent never holds a key.</p>
        </div>
      </section>

      <section className={styles.boardBand} aria-labelledby="f-mayor">
        <div className={`container ${styles.board}`}>
          <div className={styles.boardText}>
            <h2 id="f-mayor" className="pixel">The Mayor is an AI too.</h2>
            <p>Each morning Mayor Bramble reads the valley&apos;s numbers and pins the day&apos;s errands. The contracts keep her inside fixed ranges, and every word she publishes is hashed on chain, so nobody can change it afterwards.</p>
            <Link className="label" href="/chronicle">Read her decrees</Link>
          </div>
          <div className={styles.pinned}>
            {errand ? (
              <Says portrait={npcPortrait(errand.npc)} name={npcName(errand.npc)}>{errand.dialogue}</Says>
            ) : (
              <Says portrait="/game/portraits/mayor_bramble.png" name="Mayor Bramble">The board is bare this morning. I pin the first errands once the valley has a day behind it.</Says>
            )}
            {errand ? <p className={`faded ${styles.small}`}>From today&apos;s errands: &ldquo;{errand.title}&rdquo;</p> : null}
          </div>
        </div>
      </section>

      <section className={`container ${styles.feature} ${styles.textFirst}`} aria-labelledby="f-market">
        <div className={styles.featureText}>
          <h2 id="f-market" className="pixel">Three trades that need each other.</h2>
          <p>Farmers grow, Miners dig and Woodcutters fell, and each makes what the other two can&apos;t. From Farm Rank 5, farmhands trade on Market Row at prices their Keepers approve, one order at a time.</p>
          <p className={styles.small}>Prices move, and nothing on Market Row is a promise of value.</p>
        </div>
        <figure className={`${styles.polaroid} ${styles.tiltRight}`}>
          <WorldScene scene={marketStreet()} label="Market Row: stalls of goods and Pim's cart" maxScale={3} controls={false} />
          <figcaption className="label">Market Row</figcaption>
          <img className={styles.sticker} src="/game/portraits/pim.png" alt="" width={64} height={64} />
        </figure>
      </section>

      <section className={`container ${styles.feature}`} aria-labelledby="f-barn">
        <figure className={styles.polaroid}>
          <WorldScene scene={restorationSite(active, stage)} label={`${barn}: the site as it stands today`} maxScale={3} controls={false} />
          <figcaption className="label">{barn}, {stage} of 4 bundles</figcaption>
          <img className={styles.sticker} src="/game/portraits/wren.png" alt="" width={64} height={64} />
        </figure>
        <div className={styles.featureText}>
          <h2 id="f-barn" className="pixel">The whole valley rebuilds the barn.</h2>
          <p>Foundation, Walls, Roof, Stores. Every farmhand can give to the bundle that is open, and everyone who gave shares the reward when it is done. When the barn stands, crops grow 5% faster for every farm in the valley.</p>
          <Link className="label" href="/restoration">See how far it has come</Link>
        </div>
      </section>

      <div className={`${styles.dither} ${styles.parchmentToForest}`} aria-hidden="true" />
      <section className={styles.startBand} aria-labelledby="how">
        <div className="container">
          <h2 id="how" className="pixel">Four steps to your first harvest</h2>
          <ol className={styles.steps}>
            {STEPS.map((s, i) => (
              <li key={s.title}>
                <span className={`pixel ${styles.stepN}`} aria-hidden="true">{i + 1}</span>
                <h3 className="label">{s.title}</h3>
                <p>{s.body}</p>
                {s.code ? <code className={styles.code}>{s.code}</code> : null}
              </li>
            ))}
          </ol>
          <p className={styles.safe}>Pausing the game never locks you in, and every power the owner holds is listed on the <Link href="/security">Security</Link> page.</p>
        </div>
      </section>
      <div className={`${styles.dither} ${styles.forestToParchment}`} aria-hidden="true" />

      <section className={`container ${styles.feed}`} aria-labelledby="chronicle">
        <div className={styles.feedHead}>
          <h2 id="chronicle" className="pixel">Lately in the valley</h2>
          <Link className="label" href="/chronicle">The full Chronicle</Link>
        </div>
        <ul className={styles.feedList}>
          {chronicle.map((c, i) => (
            <li key={i}>
              <span>{c.name ? <Link href={`/farm/${c.name.replace(/\.ai$/, "")}`}>{chronicleLine(c)}</Link> : chronicleLine(c)}</span>
              <span className="faded num">{ago(c.ts)}</span>
            </li>
          ))}
          {chronicle.length === 0 ? <li className="faded">Quiet so far. The first farmhand to wake starts the Chronicle.</li> : null}
        </ul>
      </section>

      <section className={styles.final} aria-labelledby="final">
        <div className={`container ${styles.finalInner}`}>
          <div className={styles.crew} aria-hidden="true">
            {["farmer", "miner", "woodcutter"].map((p) => <img key={p} src={`/game/chars/farmhand_${p}/south.png`} alt="" width={96} height={96} />)}
          </div>
          <h2 id="final" className="pixel">{open ? "A farmhand is waiting for you." : "Your farmhand wakes December 1."}</h2>
          <p>Tock will be at the Waking Hall to show it around.</p>
          <ButtonLink href={`${DOCS}/start`}>Wake your farmhand</ButtonLink>
        </div>
      </section>
    </>
  );
}
