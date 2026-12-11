// Token Launch Radar model: one sealed snapshot in, one ranked board out.
//
// The board ranks every protocol whose snapshot record carries no token
// (gecko_id and symbol both null): 342 rows on this snapshot, the 40-slug
// watchlist included. Protocols whose token already trades are never board
// rows; they form the comparables set that prices the board.
//
// Implied value follows only from the snapshot's own figures:
//
//   multiple(p)    = median mcap/TVL of tokenized protocols in p's category
//                    (at least 3 samples), shrunk toward the global median by
//                    sample count ((n*median + 3*global) / (n+3)) so a thin
//                    category cannot price a board on three noisy peers;
//                    the global median when the category has under 3 samples.
//                    Clamped to [0.05x, 3x] so one outlier cannot price a board
//   band(p)        = the same shrinkage applied to the category's 25th/75th
//                    percentile peer multiples: a value range, not false
//                    precision. The board ranks by the point estimate and
//                    shows the band beside it
//   momentum(p)    = 1 + clamp(change_7d, -30, +60) / 200   (null change -> 1.0)
//   longevity(p)   = 0.9 + min(age_days, 1500) / 1500 * 0.3 (null listed -> 1.0)
//   implied(p)     = max($1, round(TVL * multiple * momentum * longevity))
//
// Rows sort by implied value desc, ties by TVL desc then slug, and ranks run
// 1..N. No protocol name is special-cased: one function scores every row, and
// the dashboard prints the same formula and medians this file computes.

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

export const MODEL_VERSION = 'radar-3.0';
export const MULTIPLE_MIN = 0.05;
export const MULTIPLE_MAX = 3;
export const MIN_CATEGORY_SAMPLES = 3;
/** Pseudo-samples of the global median blended into every category median. */
export const SHRINK_K = 3;

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  watchlist: boolean;
  implied_value_usd: number;
  value_low_usd: number;
  value_high_usd: number;
  model: {
    multiple_used: number;
    multiple_low: number;
    multiple_high: number;
    multiple_basis: 'category' | 'global';
    multiple_samples: number;
    momentum_factor: number;
    longevity_factor: number;
    effective_multiple: number;
  };
  confidence: 'High' | 'Medium' | 'Low';
  farm_steps: string[];
}

export interface CategoryMultiple {
  category: string;
  median_multiple: number;
  multiple_low: number;
  multiple_high: number;
  samples: number;
  examples: { name: string; mcap_usd: number; tvl_usd: number; multiple: number }[];
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  counts: { scanned: number; pre_token: number; watchlist: number; tokenized: number };
  global_median_multiple: number;
  comparables: CategoryMultiple[];
  rows: BoardRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** Whole days from listed_at to the snapshot date; null when either is absent. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** A protocol records no token when both token fields are null. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/**
 * Board eligibility mirrors the house watchlist rule (minus its $50M floor):
 * wrapped, staked and bridged products of tokens that already trade, and
 * exchange balance sheets, are not launch candidates — WBTC is wrapped BTC,
 * not a protocol awaiting its own token. The categories and name markers
 * below are the rule's own; a watchlist slug is always eligible.
 */
const PRODUCT_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

export function isLaunchCandidate(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return false;
  if (/\s(v\d+|\d+\.\d+)$/i.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x))) return false;
  return true;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** The q-quantile (0..1) of values, linear-interpolated between neighbours. */
function quantile(values: number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0]!;
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const frac = pos - lo;
  return sorted[lo]! + frac * (sorted[Math.min(lo + 1, sorted.length - 1)]! - sorted[lo]!);
}

/** Blend a category statistic toward the global one by sample count. */
const shrink = (stat: number, globalStat: number, samples: number): number =>
  clamp((samples * stat + SHRINK_K * globalStat) / (samples + SHRINK_K), MULTIPLE_MIN, MULTIPLE_MAX);

interface MultipleBand {
  multiple: number;
  low: number;
  high: number;
  samples: number;
}

interface MultipleTable {
  global: number;
  globalLow: number;
  globalHigh: number;
  byCategory: Map<string, MultipleBand>;
  comparables: CategoryMultiple[];
}

/** mcap/TVL medians and quartile bands from the tokenized protocols. */
export function multipleTable(snapshot: Snapshot): MultipleTable {
  const priced = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const allRatios = priced.map((p) => p.mcap_usd! / p.tvl_usd);
  const global = clamp(median(allRatios), MULTIPLE_MIN, MULTIPLE_MAX);
  const globalLow = clamp(quantile(allRatios, 0.25), MULTIPLE_MIN, MULTIPLE_MAX);
  const globalHigh = clamp(quantile(allRatios, 0.75), MULTIPLE_MIN, MULTIPLE_MAX);
  const groups = new Map<string, SnapshotProtocol[]>();
  for (const p of priced) {
    const key = p.category ?? 'Uncategorized';
    const list = groups.get(key) ?? [];
    list.push(p);
    groups.set(key, list);
  }
  const byCategory = new Map<string, MultipleBand>();
  const comparables: CategoryMultiple[] = [];
  for (const [category, list] of [...groups.entries()].sort((a, b) => b[1].length - a[1].length)) {
    const ratios = list.map((p) => p.mcap_usd! / p.tvl_usd);
    const n = list.length;
    const band: MultipleBand = {
      multiple: shrink(median(ratios), global, n),
      low: shrink(quantile(ratios, 0.25), globalLow, n),
      high: shrink(quantile(ratios, 0.75), globalHigh, n),
      samples: n,
    };
    if (n >= MIN_CATEGORY_SAMPLES) byCategory.set(category, band);
    comparables.push({
      category,
      median_multiple: round3(band.multiple),
      multiple_low: round3(band.low),
      multiple_high: round3(band.high),
      samples: n,
      examples: [...list]
        .sort((a, b) => b.mcap_usd! - a.mcap_usd!)
        .slice(0, 3)
        .map((p) => ({ name: p.name, mcap_usd: p.mcap_usd!, tvl_usd: p.tvl_usd, multiple: round3(p.mcap_usd! / p.tvl_usd) })),
    });
  }
  return { global, globalLow, globalHigh, byCategory, comparables };
}

/** The three factors, the implied value and its band for one protocol. */
export function impliedValue(p: SnapshotProtocol, asOf: string, table: MultipleTable) {
  const age = ageDays(asOf, p.listed_at);
  const cat = p.category === null ? undefined : table.byCategory.get(p.category);
  const multiple = cat?.multiple ?? table.global;
  const multipleLow = cat?.low ?? table.globalLow;
  const multipleHigh = cat?.high ?? table.globalHigh;
  const momentum = p.change_7d === null ? 1 : 1 + clamp(p.change_7d, -30, 60) / 200;
  const longevity = age === null ? 1 : 0.9 + (Math.min(age, 1500) / 1500) * 0.3;
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * momentum * longevity));
  const low = Math.max(1, Math.round(p.tvl_usd * multipleLow * momentum * longevity));
  const high = Math.max(low, Math.round(p.tvl_usd * multipleHigh * momentum * longevity));
  return {
    implied,
    low,
    high,
    age,
    multiple,
    multipleLow,
    multipleHigh,
    basis: cat ? ('category' as const) : ('global' as const),
    samples: cat?.samples ?? 0,
    momentum,
    longevity,
  };
}

/**
 * Confidence from comparable depth, record completeness and band width.
 * Peer multiples in this snapshot genuinely span ~20x between quartiles,
 * so the band thresholds are calibrated to that dispersion: a band over
 * 25x is wider than typical peer disagreement and cannot support High;
 * over 50x the category prices almost nothing and confidence is Low.
 */
function confidenceOf(
  p: SnapshotProtocol,
  basis: 'category' | 'global',
  samples: number,
  bandRatio: number,
): 'High' | 'Medium' | 'Low' {
  const complete = p.change_7d !== null && p.listed_at !== null && p.category !== null;
  let level: 'High' | 'Medium' | 'Low';
  if (basis === 'category' && samples >= 8 && complete) level = 'High';
  else if (basis === 'category') level = 'Medium';
  else level = complete ? 'Medium' : 'Low';
  if (bandRatio > 25 && level === 'High') level = 'Medium';
  else if (bandRatio > 50 && level === 'Medium') level = 'Low';
  return level;
}

/** The ranked board: every launch candidate, strongest first, ranks 1..N. */
export function buildBoard(snapshot: Snapshot): { board: BoardRow[]; table: MultipleTable } {
  const table = multipleTable(snapshot);
  const watch = new Set(snapshot.watchlist);
  const scored = snapshot.protocols
    .filter((p) => watch.has(p.slug) || isLaunchCandidate(p))
    .map((p) => ({ p, ...impliedValue(p, snapshot.as_of, table) }));
  scored.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1));
  const board = scored.map((s, i): BoardRow => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    age_days: s.age,
    watchlist: watch.has(s.p.slug),
    implied_value_usd: s.implied,
    value_low_usd: s.low,
    value_high_usd: s.high,
    model: {
      multiple_used: round3(s.multiple),
      multiple_low: round3(s.multipleLow),
      multiple_high: round3(s.multipleHigh),
      multiple_basis: s.basis,
      multiple_samples: s.samples,
      momentum_factor: round3(s.momentum),
      longevity_factor: round3(s.longevity),
      effective_multiple: round3(s.multiple * s.momentum * s.longevity),
    },
    confidence: confidenceOf(s.p, s.basis, s.samples, s.high / Math.max(1, s.low)),
    farm_steps: farmPlan(s.p, s.age),
  }));
  return { board, table };
}

/** Everything the dashboard renders, from the same computation as the board. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const { board, table } = buildBoard(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    counts: {
      scanned: snapshot.protocols.length,
      pre_token: board.length,
      watchlist: snapshot.watchlist.length,
      tokenized: snapshot.protocols.filter((p) => !isPreToken(p)).length,
    },
    global_median_multiple: round3(table.global),
    comparables: table.comparables,
    rows: board,
  };
  return { board, radar };
}

// ---------------------------------------------------------------- farm plans

type Tier = 'whale' | 'large' | 'mid' | 'small';

function tierOf(tvl: number): Tier {
  if (tvl >= 1_000_000_000) return 'whale';
  if (tvl >= 100_000_000) return 'large';
  if (tvl >= 20_000_000) return 'mid';
  return 'small';
}

const TIER_CAPITAL: Record<Tier, { range: string; weeks: number }> = {
  whale: { range: '$500-$2,000', weeks: 12 },
  large: { range: '$250-$1,000', weeks: 10 },
  mid: { range: '$100-$500', weeks: 8 },
  small: { range: '$50-$250', weeks: 6 },
};

/**
 * Typical cost of one farming transaction on a chain, in USD. Mainnet
 * Ethereum actions cost two orders of magnitude more than L2 or Solana
 * ones, so a farm plan that budgets the same gas everywhere is fiction.
 * Ranges are deliberately wide; they price the plan, not a quote.
 */
function chainGas(chain: string): { perTx: string; weekly: string; total: (weeks: number) => string } {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return { perTx: '$8-$25', weekly: '$15-$40', total: (w) => `$${15 * w}-$${40 * w}` };
  if (c === 'solana') return { perTx: '$0.01-$0.10', weekly: '$0.05-$0.30', total: (w) => `$${(0.05 * w).toFixed(2)}-$${(0.3 * w).toFixed(2)}` };
  if (c === 'tron') return { perTx: '$1-$3', weekly: '$2-$6', total: (w) => `$${2 * w}-$${6 * w}` };
  if (c === 'binance' || c === 'bsc') return { perTx: '$0.10-$0.50', weekly: '$0.30-$1.50', total: (w) => `$${(0.3 * w).toFixed(2)}-$${(1.5 * w).toFixed(2)}` };
  if (['base', 'arbitrum', 'optimism', 'ink', 'robinhood chain', 'monad', 'polygon', 'avalanche', 'linea', 'scroll', 'zksync era', 'mantle', 'blast', 'mode', 'sonic', 'berachain', 'hyperliquid l1', 'unichain', 'world chain'].includes(c)) {
    return { perTx: '$0.05-$0.50', weekly: '$0.20-$1.50', total: (w) => `$${(0.2 * w).toFixed(2)}-$${(1.5 * w).toFixed(2)}` };
  }
  return { perTx: '$0.50-$3', weekly: '$1-$6', total: (w) => `$${1 * w}-$${6 * w}` };
}

/** The weekly repeat action that fits the protocol's own product. */
function weeklyAction(p: SnapshotProtocol): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('dex')) return 'one swap through your own pair or a small LP top-up, alternating direction so the wallet does not look like a wash loop';
  if (c.includes('lend')) return 'a borrow-repay cycle against your supply, sized small enough that liquidation is never in question';
  if (c.includes('yield') || c.includes('leveraged farm') || c.includes('farm')) return 'a yield compound or a small vault top-up, never a full withdrawal';
  if (c.includes('bridge') || c.includes('canonical')) return 'one small bridge transfer followed by a real action with the arrived funds';
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('synthetic') || c.includes('basis')) return 'one hedged trade kept open at least a day, so the account shows holding time and not just clicks';
  if (c.includes('cdp') || c.includes('stablecoin')) return 'a small collateral top-up or a mint-and-repay cycle that keeps the health factor boring';
  if (c.includes('curator') || c.includes('allocator') || c.includes('liquidity manager') || c.includes('index')) return 'a vault top-up in the same vault — tenure in one vault usually scores, vault-hopping resets it';
  if (c.includes('liquid staking') || c.includes('staking pool') || c.includes('restak')) return 'a small stake top-up or a delegation vote with the receipt token you already hold';
  if (c.includes('launchpad') || c.includes('token locker')) return 'checking live sales or locks and taking part in one you would hold anyway';
  return 'one qualifying use of the main product (a deposit top-up, a trade, or a vote), sized like a real user and not a script';
}

function mainChain(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its home chain';
}

function secondChain(p: SnapshotProtocol): string | null {
  return p.chains.length > 1 ? p.chains[1]! : null;
}

/** The category's core farming action, worded for the protocol's own chain and tier. */
function coreAction(p: SnapshotProtocol, cap: string): string {
  const c = (p.category ?? '').toLowerCase();
  const chain = mainChain(p);
  const name = p.name;
  if (c.includes('dex')) return `Add ${cap} of liquidity to a liquid pair on ${name} (${chain}) and leave the LP position open; rebalance once if the pair drifts out of range.`;
  if (c.includes('lend')) return `Supply ${cap} of a major stablecoin or ETH to ${name} on ${chain}, then borrow a small amount against it and repay within the week so both sides of the market see activity.`;
  if (c.includes('yield') || c.includes('leveraged farm') || c.includes('farm')) return `Deposit ${cap} into ${name}'s main yield vault on ${chain} and keep the vault shares; compound or restake the yield instead of withdrawing it.`;
  if (c.includes('bridge') || c.includes('canonical')) return `Bridge ${cap} across ${name} into ${chain} and use the arrived funds in one on-chain action there, so the transfer is not a bare round trip.`;
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('synthetic') || c.includes('basis')) return `Deposit ${cap} of margin on ${name} (${chain}) and run one small, hedged position for several days; keep leverage low so the account survives normal volatility.`;
  if (c.includes('cdp') || c.includes('stablecoin')) return `Open a collateral position on ${name} (${chain}) with ${cap} of collateral, mint a modest amount of its stable asset, and keep the health factor comfortably above liquidation.`;
  if (c.includes('rwa') || c.includes('anchor') || c.includes('btc')) return `Mint or buy ${cap} of ${name}'s yield-bearing asset on ${chain} and hold it in the wallet you farm with; avoid wrapping it further.`;
  if (c.includes('liquid staking') || c.includes('staking pool') || c.includes('restak')) return `Stake ${cap} of the native asset through ${name} on ${chain} and hold the liquid receipt token; if the protocol offers restaking or delegation, enable it for the same position.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('liquidity manager') || c.includes('index')) return `Deposit ${cap} into a ${name} vault on ${chain} and keep the vault shares for the full campaign window; switching vaults weekly usually resets tenure-based scoring.`;
  if (c.includes('cex') || c.includes('chain')) return `Use ${name} as your on-ramp: hold ${cap} of balance there, make a few spot trades, and withdraw once to ${chain} so the account shows both exchange and on-chain activity.`;
  if (c.includes('launchpad') || c.includes('token locker')) return `Register the farming wallet on ${name} (${chain}), complete its identity or lock requirements, and take part in one live sale or lock with ${cap}.`;
  if (c.includes('privacy')) return `Move ${cap} through ${name} on ${chain} in two or three separate transactions spread over different days, keeping amounts ordinary rather than round.`;
  if (c.includes('insurance')) return `Buy ${cap} of cover through ${name} on ${chain} for a position you actually hold, and let the policy run to expiry instead of cancelling early.`;
  return `Deposit ${cap} into ${name} on ${chain} and keep the position open; use the protocol's main product rather than a side feature.`;
}

/**
 * A concrete 6-step farm plan derived from the protocol's category,
 * chains, TVL tier and age: setup, core position, weekly cadence priced
 * on its own chain, community presence, a monthly eligibility check with
 * the campaign's total cost, and risk/exit rules.
 */
export function farmPlan(p: SnapshotProtocol, age: number | null): string[] {
  const tier = tierOf(p.tvl_usd);
  const t = TIER_CAPITAL[tier];
  const chain = mainChain(p);
  const gas = chainGas(chain);
  const other = secondChain(p);
  const otherGas = other ? chainGas(other) : null;
  const chainNote = other && otherGas
    ? ` It also runs on ${other}; a second, smaller position there adds cross-chain activity at ${otherGas.perTx} per transaction.`
    : '';
  const ageNote = age === null
    ? 'Its listing date is unrecorded, so treat the first month as a probationary window and size up only after the position behaves.'
    : age < 180
      ? `It has run tokenless for only ${age} days, so early positioning is cheap but unproven: start at the low end of the range.`
      : `It has run tokenless for ${age} days, so consistency over the full window matters more than size.`;
  const steps = [
    `Set up a dedicated wallet, fund it on ${chain} with ${t.range} plus ${gas.weekly} for the first week's gas, and keep the seed phrase offline. Use only links from the protocol's own site or docs.`,
    `${coreAction(p, t.range)} One transaction on ${chain} typically costs ${gas.perTx}; budget ${gas.weekly} of gas for the first week.`,
    `Every week for ${t.weeks} weeks, do ${weeklyAction(p)}. Steady weekly activity at ${gas.weekly} a week reads as a real user; one large burst followed by silence reads as a script.`,
    `Follow ${p.name}'s official channels, join its governance or community calls, and vote or comment where the protocol asks holders-to-be for input. This costs nothing but 15 minutes a week.${chainNote}`,
    `Once a month, check the protocol's own points or eligibility page if it publishes one, and confirm your wallet still shows the position and activity you expect. Total campaign cost: the ${t.range} stays yours and withdrawable, plus roughly ${gas.total(t.weeks)} of gas over ${t.weeks} weeks. Keep the position open through rumoured snapshot windows; withdrawing the week before one is the classic unforced error.`,
    `Risk and exit: smart-contract and depeg risk sit with you, and no token or airdrop is promised. ${ageNote} Review monthly; unwind if TVL falls by half or the team goes quiet for 30 days.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}

// ------------------------------------------------------------------ snapshot

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'all rows share one implied value';
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.trim().length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** The dashboard's whole dataset as one script: no fetch, no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
