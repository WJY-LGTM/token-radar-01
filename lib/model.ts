// lib/model.ts — the token-launch value model, board selection, and farm plans.
//
// The radar reads a frozen DefiLlama snapshot, scores every pre-token protocol
// by what its launch would be worth, and writes a ranked board with a concrete
// farm plan per row. Nothing here is a hand-kept list of names: every figure
// comes from the snapshot's own fields.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelBreakdown {
  base_multiple: number;
  growth_pct: number | null;
  growth_multiplier: number;
  maturity_multiplier: number;
  chain_multiplier: number;
  age_days: number;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: string;
  age_days: number;
  implied_value_usd: number;
  model: ModelBreakdown;
  farm_steps: string[];
}

// The model's constants. They are the whole of the value claim, so they are
// named once here and printed into data.js beside the board.
export const MODEL = {
  base_multiple: 0.25,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
  chain_step: 0.04,
  chain_cap: 5,
} as const;

export const MODEL_VERSION = "radar-2";

// A protocol records no token when DefiLlama carries neither a CoinGecko id
// nor a ticker for it. That is a fact about the record, never a claim that
// the protocol has no token at all.
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

// A name ending in a version marker (a space followed by V2, v2, 2.0 or the
// like) names a release of something, not a protocol still waiting on a
// launch of its own.
const VERSION_TAIL = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
export function isVersionedName(name: string): boolean {
  return VERSION_TAIL.test(name);
}

// Days from the day DefiLlama began tracking a protocol to the snapshot's
// date. A protocol with no listed date is treated as a year old, the neutral
// middle of the maturity curve, rather than as brand new or ancient.
export function ageDays(listedAt: string | null, asOf: string): number {
  if (listedAt === null) return MODEL.unknown_age_days;
  const [ay, am, ad] = asOf.split("-").map(Number);
  const [ly, lm, ld] = listedAt.split("-").map(Number);
  const a = Date.UTC(ay, am - 1, ad);
  const l = Date.UTC(ly, lm - 1, ld);
  const days = Math.floor((a - l) / 86400000);
  return days < 0 ? 0 : days;
}

// Seven-day TVL growth, clamped so one wild week cannot dominate the board,
// then halved: a protocol growing 10% in a week earns a 5% uplift, one
// shrinking 10% takes a 5% cut. No reported change means no adjustment.
export function growthMultiplier(change7d: number | null): number {
  if (change7d === null) return 1;
  const clamped = Math.max(
    MODEL.growth_floor,
    Math.min(MODEL.growth_cap, change7d),
  );
  return 1 + (clamped / 100) * MODEL.growth_weight;
}

// Maturity rises linearly with age from the floor to 1 over three years, so
// a protocol that has run a long time with no token counts for more than one
// that appeared last month. Past three years it is capped at 1.
export function maturityMultiplier(age: number): number {
  const raw =
    MODEL.maturity_floor +
    MODEL.maturity_range * (age / MODEL.maturity_days);
  return raw > 1 ? 1 : raw;
}

// Each extra chain a protocol runs on adds 4% up to five extra chains, so a
// protocol live on six or more chains earns the full 20% uplift and no more.
export function chainMultiplier(chainCount: number): number {
  const extra = Math.max(0, chainCount - 1);
  const capped = Math.min(MODEL.chain_cap, extra);
  return 1 + MODEL.chain_step * capped;
}

// The implied value: a quarter of TVL, adjusted by growth, maturity and
// chain reach, truncated to whole dollars. The breakdown is kept beside the
// value so a reader can see exactly how it was reached.
export function scoreProtocol(
  p: SnapshotProtocol,
  asOf: string,
): { value: number; breakdown: ModelBreakdown } {
  const age = ageDays(p.listed_at, asOf);
  const growth = growthMultiplier(p.change_7d);
  const maturity = maturityMultiplier(age);
  const chain = chainMultiplier(p.chains.length);
  const value = Math.floor(
    p.tvl_usd * MODEL.base_multiple * growth * maturity * chain,
  );
  return {
    value,
    breakdown: {
      base_multiple: MODEL.base_multiple,
      growth_pct: p.change_7d,
      growth_multiplier: round4(growth),
      maturity_multiplier: round4(maturity),
      chain_multiplier: round4(chain),
      age_days: age,
    },
  };
}

export function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

// The board: every protocol on the house watchlist, plus the early ones
// below the floor. An early protocol is pre-token, under the floor, not a
// centralised exchange, and not a versioned release. Centralised exchanges
// and versioned releases are set aside, not ranked: an exchange already
// trades, and a V2 is a release of something else.
export interface BoardSelection {
  rows: BoardRow[];
  watchlistSize: number;
  earlySize: number;
  setAsideSize: number;
}

export function selectBoard(snapshot: Snapshot): BoardSelection {
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));

  // The watchlist is the floor: every slug on it is ranked. The early set
  // is disjoint from it by construction (watchlist protocols sit at or
  // above the floor; early ones sit below it), so no protocol is added twice.
  const early: SnapshotProtocol[] = [];
  let setAside = 0;
  for (const p of snapshot.protocols) {
    if (!isPreToken(p)) continue;
    if (p.tvl_usd >= snapshot.floor_usd) continue;
    if (p.category === "CEX" || isVersionedName(p.name)) {
      setAside += 1;
      continue;
    }
    early.push(p);
  }

  const chosen: SnapshotProtocol[] = [];
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p) chosen.push(p);
  }
  for (const p of early) chosen.push(p);

  const scored = chosen.map((p) => {
    const { value, breakdown } = scoreProtocol(p, snapshot.as_of);
    return { p, value, breakdown };
  });
  // Highest implied value first. Ties break toward the larger TVL, then by
  // slug, so the order is deterministic.
  scored.sort((a, b) => {
    if (b.value !== a.value) return b.value - a.value;
    if (b.p.tvl_usd !== a.p.tvl_usd) return b.p.tvl_usd - a.p.tvl_usd;
    return a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0;
  });

  const rows: BoardRow[] = scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: [...s.p.chains],
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: "pre-token",
    age_days: s.breakdown.age_days,
    implied_value_usd: s.value,
    model: s.breakdown,
    farm_steps: farmSteps(s.p, s.breakdown.age_days),
  }));

  return {
    rows,
    watchlistSize: snapshot.watchlist.length,
    earlySize: early.length,
    setAsideSize: setAside,
  };
}

// --- Farm plans -----------------------------------------------------------

// How much capital a plan asks for, by the protocol's size. The biggest
// protocols get the biggest position; the smallest get a $50 starter.
function planCapital(tvlUsd: number): number {
  if (tvlUsd >= 1_000_000_000) return 150;
  if (tvlUsd >= 100_000_000) return 100;
  return 50;
}

// How long to hold, by how long the protocol has already run. Older
// protocols have earned longer attention; younger ones a shorter first look.
function holdDays(age: number): number {
  if (age >= 730) return 60;
  if (age >= 365) return 45;
  return 30;
}

// The second step is the plan's real action, and it follows what the
// protocol does. Each category gets its own verb so a lending market is not
// farmed like a bridge and a staking pool is not farmed like a DEX.
function actionStep(
  p: SnapshotProtocol,
  capital: number,
  gas: number,
): string {
  const name = p.name;
  const chain = p.chains[0] ?? "its main chain";
  const amt = `$${capital}`;
  const cost = `Cost: ${amt} of capital and about $${gas} of gas. Time: 15 minutes to set up.`;
  switch (p.category) {
    case "Dexs":
      return `Add ${amt} of liquidity to ${name}'s main pool on ${chain} and leave the position open. ${cost}`;
    case "Lending":
      return `Lend ${amt} of USDC through ${name} on ${chain} and leave the supply open. ${cost}`;
    case "CDP":
      return `Open a vault on ${name} with ${amt} of collateral on ${chain} and keep it open. ${cost}`;
    case "Liquid Staking":
    case "Staking Pool":
    case "Restaking":
    case "Liquid Restaking":
      return `Stake ${amt} of the chain's staking token through ${name} and keep the receipt token. ${cost}`;
    case "Bridge":
    case "Canonical Bridge":
      return `Bridge ${amt} of USDC to ${chain} with ${name} and put the bridged funds to work in its app. ${cost}`;
    case "RWA":
      return `Mint ${amt} of ${name}'s yield token on ${chain} and hold it. ${cost}`;
    case "Derivatives":
    case "Basis Trading":
    case "Interest Rate Derivatives":
      return `Post ${amt} of USDC as margin on ${name} and open one small hedged position. ${cost}`;
    case "Insurance":
      return `Buy ${amt} of cover from ${name} on ${chain} and keep the policy active. ${cost}`;
    case "Prediction Market":
      return `Fund ${amt} and place one market position on ${name}. ${cost}`;
    case "Yield":
    case "Yield Aggregator":
    case "Risk Curators":
    case "Onchain Capital Allocator":
    case "Liquidity Manager":
    case "Leveraged Farming":
    case "Farm":
      return `Deposit ${amt} into a ${name} vault on ${chain} and keep the shares. ${cost}`;
    default:
      return `Deposit ${amt} of USDC into ${name} on ${chain} and keep the position open. ${cost}`;
  }
}

// The chain list for the weekly check, capped so the step stays readable
// even for a protocol on dozens of chains.
function chainList(chains: string[]): string {
  if (chains.length <= 6) return chains.join(", ");
  return `${chains.slice(0, 6).join(", ")} and ${chains.length - 6} more chains`;
}

// Seven concrete steps, each with what it costs and how long it takes. The
// first and last steps are the same for every protocol; the middle steps
// follow the protocol's category, size, age and chains.
export function farmSteps(p: SnapshotProtocol, age: number): string[] {
  const capital = planCapital(p.tvl_usd);
  const gas = capital >= 150 ? 8 : 4;
  const hold = holdDays(age);
  const second =
    p.chains.length > 1
      ? ` Repeat the position on a second chain it runs on, ${p.chains[1]}, with half the capital, so the wallet shows activity on more than one chain.`
      : "";
  return [
    "Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline. Cost: under $3 of gas for the first transaction. Time: 5 minutes.",
    actionStep(p, capital, gas),
    `Do one qualifying action each week on ${p.name}, such as a deposit, a swap or a vote. Cost: about $2 of gas a week. Time: 10 minutes a week.`,
    `Hold the position for at least ${hold} days so the activity lands in more than one snapshot.${second} Cost: the $${capital} stays in the position. Time: ${hold} days.`,
    `Check ${p.name}'s own points, rewards or leaderboard page every week and note the wallet's standing; ${p.name} runs on ${chainList(p.chains)}. Cost: no fee to check. Time: 10 minutes a week.`,
    `Before you withdraw, open ${p.name}'s own points or rewards page and claim only from the link it publishes. Cost: no fee to check, and never pay to claim. Time: 10 minutes.`,
    "Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it. Cost: nothing but the log. Time: 5 minutes.",
  ];
}
