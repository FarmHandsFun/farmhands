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
let calls = 0;
createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d)).on("end", () => {
    if (req.method !== "POST") return res.end("ok"); // readiness probes don't count as calls
    calls++;
    const reply = { errands: calls === 1 ? errands : errands.slice(0, 2) };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: "Here you go:\n" + JSON.stringify(reply) } }] }));
  });
}).listen(Number(process.argv[2] ?? 8787));
