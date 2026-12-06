// Analysis script for token-radar-01: verifies audit funnel, OLS valuation model,
// LOO cross-validation, residual quantiles, and hierarchical launch-odds Brier scores.
// Node 22+ standard library only.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface Protocol {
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

interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  watchlist: string[];
  protocols: Protocol[];
}

const PARENT_PROTOCOL_EXCLUSIONS = new Set([
  'sentora-curator',
  'polymarket-international',
  'cian-yield-layer',
  'defi-saver-asset-management',
  'mellow-core',
  'bitfi-basis',
  'figure-markets-prime',
  'theo-network-thusd',
  'figure-markets-exchange',
  'extended-perps',
  'avant-avusd',
  'stellar-defi-hub',
  'loopscale-lending',
  'ipor-fusion',
  'circle-gateway',
  'arcus-perps',
  'usdcx',
  'solv-strategies',
  'azverse-perps',
  'nado-spot',
]);

const DERIVATIVE_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
]);

const EXCHANGE_PREFIXES = [
  'Binance',
  'Coinbase',
  'Bybit',
  'Kraken',
  'Bitget',
  'OKX',
  'Bitfinex',
  'Gemini',
];

function hasToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null || (p.mcap_usd !== null && p.mcap_usd > 0);
}

function isVersionedName(name: string): boolean {
  return /\s+(?:v\d+(?:\.\d+)*|\d+\.\d+)$/i.test(name.trim());
}

function isWrappedOrStakedName(name: string): boolean {
  return /\b(?:wrapped|staked|staking)\b/i.test(name);
}

function isExchangePrefix(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return EXCHANGE_PREFIXES.some((ex) => lower.startsWith(ex.toLowerCase()));
}

function screenReason(p: Protocol, floorUsd: number): { excluded: boolean; reason: string | null; categoryRisk: boolean } {
  const cat = p.category ?? '';
  if (cat === 'CEX') return { excluded: true, reason: 'cex_category', categoryRisk: false };
  if (isExchangePrefix(p.name)) return { excluded: true, reason: 'exchange_prefix', categoryRisk: false };
  if (isVersionedName(p.name)) return { excluded: true, reason: 'versioned_name', categoryRisk: false };
  if (isWrappedOrStakedName(p.name)) return { excluded: true, reason: 'wrapped_staked_name', categoryRisk: false };
  if (PARENT_PROTOCOL_EXCLUSIONS.has(p.slug)) return { excluded: true, reason: 'parent_protocol', categoryRisk: false };

  const isDerivCat = DERIVATIVE_CATEGORIES.has(cat);
  if (p.tvl_usd >= floorUsd) {
    if (isDerivCat) return { excluded: true, reason: 'derivative_category_above_floor', categoryRisk: false };
    return { excluded: false, reason: null, categoryRisk: false };
  }
  return { excluded: false, reason: null, categoryRisk: isDerivCat };
}

function daysBetween(listedAt: string | null, asOf: string): number {
  if (!listedAt) return 365;
  const t1 = Date.parse(`${listedAt}T00:00:00Z`);
  const t2 = Date.parse(`${asOf}T00:00:00Z`);
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return 365;
  return Math.max(0, Math.round((t2 - t1) / 86_400_000));
}

function ageBucket(listedAt: string | null, asOf: string): string {
  if (!listedAt) return 'unknown';
  const days = daysBetween(listedAt, asOf);
  if (days < 180) return '<6m';
  if (days < 365) return '6m-1y';
  if (days < 730) return '1-2y';
  if (days < 1095) return '2-3y';
  return '3y+';
}

function fitSimpleOLS(xs: number[], ys: number[]): { a: number; b: number } {
  const n = xs.length;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    sx += xs[i]!;
    sy += ys[i]!;
  }
  const mx = sx / n;
  const my = sy / n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i]! - mx;
    sxx += dx * dx;
    sxy += dx * (ys[i]! - my);
  }
  const b = sxx > 0 ? sxy / sxx : 0;
  const a = my - b * mx;
  return { a, b };
}

function quantileSorted(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

const inputPath = resolve(process.argv[2] ?? '../kit/token-radar-01-kit/input/snapshot.json');
const snapshot = JSON.parse(readFileSync(inputPath, 'utf8')) as Snapshot;

// 1. Audit funnel
const tokenized = snapshot.protocols.filter(hasToken);
const noToken = snapshot.protocols.filter((p) => !hasToken(p));

const excludedCounts = new Map<string, number>();
const ranked: { p: Protocol; categoryRisk: boolean }[] = [];
const aboveFloorClean: string[] = [];

for (const p of noToken) {
  const res = screenReason(p, snapshot.floor_usd);
  if (res.excluded) {
    excludedCounts.set(res.reason!, (excludedCounts.get(res.reason!) ?? 0) + 1);
  } else {
    ranked.push({ p, categoryRisk: res.categoryRisk });
    if (p.tvl_usd >= snapshot.floor_usd) {
      aboveFloorClean.push(p.slug);
    }
  }
}

const watchlistSet = new Set(snapshot.watchlist);
const exactWatchlistMatch =
  aboveFloorClean.length === watchlistSet.size &&
  aboveFloorClean.every((s) => watchlistSet.has(s));

const watchlistCount = ranked.filter((r) => watchlistSet.has(r.p.slug)).length;
const riskFlaggedCount = ranked.filter((r) => r.categoryRisk).length;
const cleanEarlyCount = ranked.length - watchlistCount - riskFlaggedCount;

console.log('=== AUDIT FUNNEL ===');
console.log(`Total: ${snapshot.protocols.length}`);
console.log(`Tokenized: ${tokenized.length}`);
console.log(`No-token: ${noToken.length}`);
console.log(`Excluded: ${noToken.length - ranked.length}`, Object.fromEntries([...excludedCounts.entries()].sort()));
console.log(`Ranked: ${ranked.length} = ${watchlistCount} watchlist + ${cleanEarlyCount} clean early + ${riskFlaggedCount} risk-flagged`);
console.log(`Exact 40/40 watchlist match: ${exactWatchlistMatch}`);

// 2. Valuation model (radar-ols-v1)
const comps = tokenized
  .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
  .sort((a, b) => a.slug.localeCompare(b.slug));

const xs = comps.map((p) => Math.log(p.tvl_usd));
const ys = comps.map((p) => Math.log(p.mcap_usd!));
const globalFit = fitSimpleOLS(xs, ys);

function predictWithShrinkage(
  train: { x: number; y: number; cat: string }[],
  testX: number,
  testCat: string,
  k: number,
): number {
  const fit = fitSimpleOLS(
    train.map((t) => t.x),
    train.map((t) => t.y),
  );
  let sumRes = 0;
  let nCat = 0;
  for (const t of train) {
    if (t.cat === testCat) {
      sumRes += t.y - (fit.a + fit.b * t.x);
      nCat++;
    }
  }
  const offset = nCat > 0 ? sumRes / (nCat + k) : 0;
  return fit.a + fit.b * testX + offset;
}

const trainAll = comps.map((p) => ({
  x: Math.log(p.tvl_usd),
  y: Math.log(p.mcap_usd!),
  cat: p.category ?? 'Other',
}));

const predsK50 = trainAll.map((t) => predictWithShrinkage(trainAll, t.x, t.cat, 50));
const residualsK50 = trainAll.map((t, i) => t.y - predsK50[i]!);
const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
const ssTot = ys.reduce((a, y) => a + (y - meanY) ** 2, 0);
const ssResK50 = residualsK50.reduce((a, r) => a + r * r, 0);
const r2K50 = 1 - ssResK50 / ssTot;

// LOO RMSE for global and k=50
let looSqErrGlobal = 0;
let looSqErrK50 = 0;
for (let i = 0; i < trainAll.length; i++) {
  const sub = trainAll.filter((_, j) => j !== i);
  const fitSub = fitSimpleOLS(sub.map((t) => t.x), sub.map((t) => t.y));
  const pGlobal = fitSub.a + fitSub.b * trainAll[i]!.x;
  const pK50 = predictWithShrinkage(sub, trainAll[i]!.x, trainAll[i]!.cat, 50);
  looSqErrGlobal += (trainAll[i]!.y - pGlobal) ** 2;
  looSqErrK50 += (trainAll[i]!.y - pK50) ** 2;
}
const looRmseGlobal = Math.sqrt(looSqErrGlobal / trainAll.length);
const looRmseK50 = Math.sqrt(looSqErrK50 / trainAll.length);

const sortedRes = [...residualsK50].sort((a, b) => a - b);
const p25 = quantileSorted(sortedRes, 0.25);
const p75 = quantileSorted(sortedRes, 0.75);

console.log('\n=== VALUATION (radar-ols-v1) ===');
console.log(`Comps: ${comps.length}`);
console.log(`Global OLS: intercept=${globalFit.a.toFixed(4)}, slope=${globalFit.b.toFixed(4)}`);
console.log(`In-sample R2 (k=50): ${r2K50.toFixed(4)}`);
console.log(`LOO RMSE: k=50 ${looRmseK50.toFixed(4)} vs global ${looRmseGlobal.toFixed(4)}`);
console.log(`Residuals: P25=${p25.toFixed(4)} (x${Math.exp(p25).toFixed(4)}), P75=${p75.toFixed(4)} (x${Math.exp(p75).toFixed(4)})`);

// 3. Launch odds (hierarchical age-bucket x category over 442-protocol strict 10-field comparable set)
function passesStrict10Field(p: Protocol): boolean {
  const cat = p.category ?? '';
  if (cat === 'CEX') return false;
  if (DERIVATIVE_CATEGORIES.has(cat)) return false;
  if (isExchangePrefix(p.name)) return false;
  if (isVersionedName(p.name)) return false;
  if (isWrappedOrStakedName(p.name)) return false;
  return true;
}

const cleanSet: { p: Protocol; hasTok: boolean; ageB: string; cat: string; days: number }[] = [];
for (const p of snapshot.protocols) {
  if (passesStrict10Field(p)) {
    const d = daysBetween(p.listed_at, snapshot.as_of);
    cleanSet.push({
      p,
      hasTok: hasToken(p),
      ageB: ageBucket(p.listed_at, snapshot.as_of),
      cat: p.category ?? 'Other',
      days: d,
    });
  }
}

const baseRate = cleanSet.filter((c) => c.hasTok).length / cleanSet.length;

function oddsPredict(
  train: typeof cleanSet,
  testAgeB: string,
  testCat: string,
  mAge = 5,
  mCell = 15,
): number {
  const p0 = train.filter((t) => t.hasTok).length / train.length;
  const ageRows = train.filter((t) => t.ageB === testAgeB);
  const pAge = (ageRows.filter((t) => t.hasTok).length + mAge * p0) / (ageRows.length + mAge);
  const cellRows = ageRows.filter((t) => t.cat === testCat);
  return (cellRows.filter((t) => t.hasTok).length + mCell * pAge) / (cellRows.length + mCell);
}

let brierBase = 0;
let brierModel = 0;
for (let i = 0; i < cleanSet.length; i++) {
  const sub = cleanSet.filter((_, j) => j !== i);
  const p0Sub = sub.filter((t) => t.hasTok).length / sub.length;
  const pred = oddsPredict(sub, cleanSet[i]!.ageB, cleanSet[i]!.cat, 5, 15);
  const y = cleanSet[i]!.hasTok ? 1 : 0;
  brierBase += (y - p0Sub) ** 2;
  brierModel += (y - pred) ** 2;
}
brierBase /= cleanSet.length;
brierModel /= cleanSet.length;

// Age-stratified time-split: within each age bucket, sort by listed_at (or slug) and split 70/30
const buckets = new Map<string, typeof cleanSet>();
for (const c of cleanSet) {
  const arr = buckets.get(c.ageB) ?? [];
  arr.push(c);
  buckets.set(c.ageB, arr);
}
const splitTrain: typeof cleanSet = [];
const splitTest: typeof cleanSet = [];
for (const [, arr] of [...buckets.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  arr.sort((a, b) => (a.p.listed_at ?? '').localeCompare(b.p.listed_at ?? '') || a.p.slug.localeCompare(b.p.slug));
  const cut = Math.floor(arr.length * 0.7);
  splitTrain.push(...arr.slice(0, cut));
  splitTest.push(...arr.slice(cut));
}
const splitBase = splitTrain.filter((t) => t.hasTok).length / splitTrain.length;
let splitBrierBase = 0;
let splitBrierModel = 0;
for (const t of splitTest) {
  const y = t.hasTok ? 1 : 0;
  const pred = oddsPredict(splitTrain, t.ageB, t.cat, 5, 15);
  splitBrierBase += (y - splitBase) ** 2;
  splitBrierModel += (y - pred) ** 2;
}
splitBrierBase /= splitTest.length;
splitBrierModel /= splitTest.length;

console.log('\n=== LAUNCH ODDS ===');
console.log(`Clean comparable set: ${cleanSet.length}, base rate: ${(baseRate * 100).toFixed(2)}%`);
console.log(`LOO Brier: model=${brierModel.toFixed(6)} vs base=${brierBase.toFixed(6)}`);
console.log(`Time-split Brier: model=${splitBrierModel.toFixed(6)} vs base=${splitBrierBase.toFixed(6)}`);
