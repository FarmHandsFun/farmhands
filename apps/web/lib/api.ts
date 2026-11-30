// Every number the web shows comes from the indexer's public API (which reads the chain), never from fixtures.
// Server components call these; INDEXER_URL points at the API for this deployment (staging or prod).

const API = (process.env.INDEXER_URL ?? "http://127.0.0.1:42069").replace(/\/$/, "");

export class NotFound extends Error {}

async function get<T>(path: string, revalidate = 15): Promise<T> {
  const res = await fetch(`${API}${path}`, { next: { revalidate } });
  if (res.status === 404) throw new NotFound(path);
  if (!res.ok) throw new Error(`indexer ${res.status} on ${path}`);
  return res.json() as Promise<T>;
}

/** The same call, but an unreachable indexer gives `fallback` instead of an error page (for side panels). */
export async function soft<T>(p: Promise<T>, fallback: T): Promise<T> {
  try {
    return await p;
  } catch (err) {
    if (err instanceof NotFound) throw err;
    return fallback;
  }
}

export interface Farmhand {
  name: string; id: number; profession: number; rank: number; levels: number[]; farmXp: string; charm: number;
  neighborhood: number; createdAt: string; items: { item: number; key?: string; pack: string; stored: string }[]; badges: number[];
  reputation?: {
    tradesFilled: number; questsDone: number; contributedMilliE: string;
    projects: { project: number; energyMilli: string }[]; chapters: number[];
  };
}
export interface Ready {
  name: string; now: number; ember: number; emberFullAt: number; readySlots: number; emptySlots: number; nextSessionAt: number; rollsToSettle: number;
  slots: { slot: number; item: number; key: string | null; readyAt: number; yieldMilli: number; ready: boolean }[];
  orders: { slot: number; item: number; key?: string; qty: number; event: boolean; canDeliver: boolean }[];
  decor?: { plot: number; item: number; key: string | null }[];
}
export interface Activity { ts: string; kind: string; data: Record<string, string | number | boolean> }
export interface ChronicleEntry { ts: string; kind: string; name: string | null; [k: string]: unknown }
export interface Ranked { rank: number; name: string; points: string }
export interface Decree { id: string; ts: string; kind: string; param: number; oldValue: number; newValue: number; applied: boolean; reasonHash: string }
export interface Leaderboard { type: string; chapter: number; entries: Ranked[] }
export interface Trade { price: string; qty: number; ts: string; buyer: string; seller: string; side: "buy" | "sell" }
export interface Book { item: number; key?: string; energyMilli?: string; bids: { price: string; qty: number }[]; asks: { price: string; qty: number }[]; trades: Trade[] }
export interface MarketRow { item: number; key?: string; energyMilli?: string; orders: number; last?: string; dayOpen?: string; dayUnits?: number; dayWei?: string; dayTrades?: number; bestBid?: string; bestAsk?: string }
export interface Market { now: number; items: MarketRow[] }
export interface BoardItem { item: number; key?: string; energyMilli?: string; minRank: number; weightBps: number; multiplierBps: number | null; todayUnits: number; todayOrders: number; weekUnits: number; weekMarks: string }
export interface BoardSummary { now: number; day: number; items: BoardItem[] }
export interface Candle { item: number; hour: string; open: string; high: string; low: string; close: string; volume: number }
export interface Projects {
  activeProject: number;
  openBundle: { requiredMilli: string[]; donatedMilli: string[]; openedAt: string; catchUpUsed: boolean };
  bundles: { idx: number; project: number; required: string[]; donated: string[]; openedAt: string | null; completedAt: string | null }[];
  completed: { project: number; completedAt: string }[];
}
export interface Daily { day: number; active: number; marksMinted: string; marksBurned: string; trades: number; volumeWei: string; feesWei: string }
export interface Neighbor { name: string; profession: number; rank: number; charm: number }
export interface ValleyActivity extends Activity { name: string; profession: number }
export interface Mayor {
  quests: { questId: number; kind: number; contentHash: string; author: string; ts: string }[];
  errandPools: { day: number; questIds: number[] }[];
  decrees: { id: string; kind: string; ts: string; reasonHash: string; [k: string]: unknown }[];
}
export interface Governance { roles: { contract: string; role: string; holder: string; since: string }[]; events: { ts: string; kind: string; [k: string]: unknown }[] }
export interface TimelockOp { id: string; status: string; target: string; call: string; readyAt: string }

export const api = {
  farmhand: (name: string) => get<Farmhand>(`/api/farmhand/${encodeURIComponent(name)}`, 10),
  ready: (name: string) => get<Ready>(`/api/farmhand/${encodeURIComponent(name)}/ready`, 10),
  activity: (name: string, limit = 30) => get<Activity[]>(`/api/farmhand/${encodeURIComponent(name)}/activity?limit=${limit}`, 15),
  decrees: () => get<Decree[]>(`/api/decrees`, 30),
  chronicle: (limit = 30) => get<ChronicleEntry[]>(`/api/chronicle?limit=${limit}`, 15),
  leaderboard: (type: string, q = "") => get<Leaderboard>(`/api/leaderboard/${type}${q}`, 60),
  market: () => get<Market>(`/api/market`, 10),
  board: () => get<BoardSummary>(`/api/board`, 30),
  book: (item: number) => get<Book>(`/api/market/${item}`, 5),
  candles: (item: number) => get<Candle[]>(`/api/market/${item}/candles`, 60),
  projects: () => get<Projects>(`/api/projects`, 30),
  daily: (limit = 14) => get<Daily[]>(`/api/stats/daily?limit=${limit}`, 60),
  valleyActivity: (limit = 12) => get<ValleyActivity[]>(`/api/valley/activity?limit=${limit}`, 10),
  neighborhood: (id: number) => get<Neighbor[]>(`/api/neighborhood/${id}`, 30),
  mayor: () => get<Mayor>(`/api/mayor`, 30),
  content: (hash: string) => get<Record<string, unknown>>(`/api/content/${hash}`, 3600),
  governance: () => get<Governance>(`/api/governance`, 30),
  timelock: () => get<TimelockOp[]>(`/api/timelock`, 30),
};
