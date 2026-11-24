// A stand-in OpenAI-compatible endpoint for the end-to-end run: the first call answers with one bad errand and two
// good ones (so the validator's drop path runs on chain data), later calls with the good ones only.
import { createServer } from "node:http";

const good = (npc, title, f, m, w) => ({
  npc, title, dialogue: `${title}: the valley could use a hand today, if you have a moment.`, factor: 1.1, durationHours: 48,
  steps: [{ kind: "deliver", farmer: { item: f, qty: 8 }, miner: { item: m, qty: 8 }, woodcutter: { item: w, qty: 8 } }],
});
const errands = [
  good("hesper", "Oven Morning", "wheat", "stone", "wood"),
  good("dorrit", "Forge Supplies", "flour", "coal", "plank"),
  { ...good("wren", "Locked Soup", "carrot_soup", "stone", "wood") }, // a Lv 3 good: must be dropped
];
// the decree: one sound move, one the validator must drop (more than ±10%), one Notice Board weight
const decree = {
  summary: "A steady week: the valley is busy and the bakers are happy.",
  params: [{ param: "SINK_SCALE", value: 10_500, reason: "Marks gather faster than they leave the valley." },
    { param: "DROP_SCALE", value: 20_000, reason: "Rare finds should feel rarer than this." }],
  weights: [{ item: "wheat", weightBps: 10_800, reason: "Hesper wants more wheat on the board." }],
};
// what the indexer's /api/stats/mayor would say
const stats = { day: 0, activeLast7Days: 4, medianRank: 5, marks7d: { minted: "900000", burned: "300000" }, market7d: [],
  boardPool: [{ item: 2, weightBps: 10_000, minRank: 1 }, { item: 20, weightBps: 10_000, minRank: 1 }] };
const event = { event: "Bloom Festival", narrative: "Petals drift down from the hills and the square smells of spring again." };
const bounty = { errands: [{ npc: "mayor_bramble", title: "Stones and Sheaves", dialogue: "The Barn needs every hand this week, friends.", factor: 1.1, durationHours: 48,
  steps: [{ kind: "deliver", farmer: { item: "flour", qty: 10 }, miner: { item: "cut_stone", qty: 10 }, woodcutter: { item: "plank", qty: 12 } }] }] };
let calls = 0;
createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d)).on("end", () => {
    if (req.url === "/stats") return res.end(JSON.stringify(stats));
    if (req.method !== "POST") return res.end("ok"); // readiness probes don't count as calls
    const say = (x) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(x) } }] })); };
    if (body.includes("Event Writer")) return say(event);
    if (body.includes("this week's bounty")) return say(bounty);
    if (body.includes("Economy Guard")) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(decree) } }] }));
    }
    calls++;
    const reply = { errands: calls === 1 ? errands : errands.slice(0, 2) };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: "Here you go:\n" + JSON.stringify(reply) } }] }));
  });
}).listen(Number(process.argv[2] ?? 8787));
