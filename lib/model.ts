// Core model, audit funnel, valuation (radar-ols-v1), launch odds, and farm plan generator
// for token-radar-01. Node 22+ standard library only, fully deterministic.

export interface Protocol {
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
  watchlist: string[];
  protocols: Protocol[];
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  category: string;
  chains: string[];
  primary_chain: string;
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number;
  age_bucket: string;
  watchlist: boolean;
  category_risk: boolean;
  implied_value_usd: number;
  value_low_usd: number;
  value_high_usd: number;
  launch_odds: number;
  expected_value_usd: number;
  ln_tvl: number;
  global_pred_ln: number;
  cat_offset: number;
  cat_mult: number;
  cat_n: number;
  pred_ln: number;
  farm_steps: string[];
}

export interface LiveTokenRow {
  slug: string;
  name: string;
  symbol: string | null;
  category: string;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  listed_at: string | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  early_size: number;
  live_size: number;
  funnel: {
    total: number;
    tokenized: number;
    no_token: number;
    excluded: number;
    excluded_by_reason: Record<string, number>;
    ranked: number;
    watchlist: number;
    clean_early: number;
    risk_flagged: number;
    watchlist_match: boolean;
  };
  model: {
    name: string;
    comps_n: number;
    intercept: number;
    slope: number;
    shrinkage_k: number;
    r2_in_sample: number;
    loo_rmse_k50: number;
    loo_rmse_global: number;
    p25_residual: number;
    p75_residual: number;
    p25_mult: number;
    p75_mult: number;
    odds_base_rate: number;
    odds_m_age: number;
    odds_m_cell: number;
    odds_loo_brier: number;
    odds_base_brier: number;
  };
  comps: {
    slug: string;
    name: string;
    category: string;
    tvl_usd: number;
    mcap_usd: number;
    ln_tvl: number;
    ln_mcap: number;
  }[];
  rows: BoardRow[];
  live_tokens: LiveTokenRow[];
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

const MAJOR_L2S = new Set([
  'Arbitrum',
  'Optimism',
  'Base',
  'Polygon',
  'zkSync Era',
  'Linea',
  'Scroll',
  'Blast',
  'Mantle',
  'Mode',
  'Starknet',
]);

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Snapshot;
  return {
    as_of: String(data.as_of),
    source: String(data.source),
    floor_usd: Number(data.floor_usd),
    watchlist: [...data.watchlist].sort(),
    protocols: [...data.protocols].sort((a, b) => a.slug.localeCompare(b.slug)),
  };
}

function hasToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null || (p.mcap_usd !== null && p.mcap_usd > 0);
}

function screenProtocol(
  p: Protocol,
  floorUsd: number,
): { excluded: boolean; reason: string | null; categoryRisk: boolean } {
  const cat = p.category ?? '';
  if (cat === 'CEX') return { excluded: true, reason: 'cex_category', categoryRisk: false };
  const lower = p.name.trim().toLowerCase();
  if (EXCHANGE_PREFIXES.some((ex) => lower.startsWith(ex.toLowerCase()))) {
    return { excluded: true, reason: 'exchange_prefix', categoryRisk: false };
  }
  if (/\s+(?:v\d+(?:\.\d+)*|\d+\.\d+)$/i.test(p.name.trim())) {
    return { excluded: true, reason: 'versioned_name', categoryRisk: false };
  }
  if (/\b(?:wrapped|staked|staking)\b/i.test(p.name)) {
    return { excluded: true, reason: 'wrapped_staked_name', categoryRisk: false };
  }
  if (PARENT_PROTOCOL_EXCLUSIONS.has(p.slug)) {
    return { excluded: true, reason: 'parent_protocol', categoryRisk: false };
  }

  const isDeriv = DERIVATIVE_CATEGORIES.has(cat);
  if (p.tvl_usd >= floorUsd && isDeriv) {
    return { excluded: true, reason: 'derivative_category_above_floor', categoryRisk: false };
  }
  return { excluded: false, reason: null, categoryRisk: isDeriv };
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

function fitOLS(xs: number[], ys: number[]): { a: number; b: number } {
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

function chainGas(chain: string): { label: string; cost: string } {
  if (chain === 'Ethereum') return { label: 'Ethereum', cost: '$12' };
  if (chain === 'Solana') return { label: 'Solana', cost: '$0.05' };
  if (MAJOR_L2S.has(chain)) return { label: chain, cost: '$1' };
  return { label: chain || 'primary chain', cost: '$0.50' };
}

function categoryActions(cat: string): [string, string] {
  const c = cat.toLowerCase();
  if (c.includes('lending') || c.includes('cdp')) {
    return [
      'supply core collateral and mint or borrow against a conservative 35% LTV',
      'maintain an active borrow position and repay/rebalance once to log two-sided usage',
    ];
  }
  if (c.includes('dex') || c.includes('amm')) {
    return [
      'provide concentrated liquidity in a top-volume pair and keep it in range',
      'execute organic spot swaps across distinct weeks to build router volume',
    ];
  }
  if (c.includes('perp') || c.includes('derivatives')) {
    return [
      'deposit margin and open small hedged perp positions with strict stop-losses',
      'add liquidity to the protocol vault/LP pool to earn maker rebates',
    ];
  }
  if (c.includes('yield') || c.includes('farm')) {
    return [
      'deposit into the flagship yield vault to accrue base APY and protocol points',
      'compound or roll rewards into a secondary vault strategy on the same app',
    ];
  }
  if (c.includes('restak') || c.includes('staking')) {
    return [
      'stake native or LST assets into the primary staking pool',
      'delegate or restake receipt tokens to an active operator/AVS',
    ];
  }
  if (c.includes('bridge')) {
    return [
      'bridge a modest transfer between two supported chains via the canonical route',
      'complete a return or secondary-route transfer to record cross-chain activity',
    ];
  }
  return [
    'deposit into the protocol primary pool to establish an active on-chain position',
    'interact with a secondary feature (governance, swap, or vault) on the same app',
  ];
}

function buildFarmSteps(p: Protocol, primaryChain: string, ageDays: number): string[] {
  const gas = chainGas(primaryChain);
  const cat = p.category ?? 'DeFi';
  const [act1, act2] = categoryActions(cat);
  const tier =
    p.tvl_usd >= 250_000_000
      ? '$1,000-$2,500'
      : p.tvl_usd >= 50_000_000
        ? '$500-$1,000'
        : '$150-$500';
  const holdWeeks = ageDays >= 730 ? '4-6 weeks' : ageDays >= 365 ? '6-8 weeks' : '8-12 weeks';

  return [
    `Create a dedicated fresh wallet on ${gas.label} and fund it with ${tier} plus ~5x ${gas.cost} gas buffer (setup time: 10 min, cost: ${gas.cost}).`,
    `Primary ${cat} action on ${p.name}: ${act1} with ${tier} (time: 15 min, gas: ${gas.cost}).`,
    `Secondary qualifying action: ${act2} to diversify on-chain footprint (time: 15 min, gas: ${gas.cost}).`,
    `Weekly cadence: perform 1-2 organic transactions per week on ${gas.label} to avoid single-day sybil clustering (time: 10 min/week, cost: ${gas.cost}/tx).`,
    `Hold period: maintain active TVL for ${holdWeeks} based on ${p.name}'s ${ageDays}-day age while monitoring TVL health (time: ${holdWeeks}, cost: $0).`,
    `Points & claim hygiene: verify eligibility only via ${p.name}'s official published app/docs; never pay upfront fees to claim (time: 5 min, cost: $0).`,
    `Risk & exit: set a max drawdown alert and unwind positions cleanly after snapshot/TGE announcement (time: 10 min, exit gas: ${gas.cost}).`,
  ];
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const tokenized = snapshot.protocols.filter(hasToken);
  const noToken = snapshot.protocols.filter((p) => !hasToken(p));

  const excludedCounts: Record<string, number> = {};
  const candidates: { p: Protocol; categoryRisk: boolean }[] = [];
  const aboveFloorSlugs: string[] = [];

  for (const p of noToken) {
    const res = screenProtocol(p, snapshot.floor_usd);
    if (res.excluded) {
      const r = res.reason!;
      excludedCounts[r] = (excludedCounts[r] ?? 0) + 1;
    } else {
      candidates.push({ p, categoryRisk: res.categoryRisk });
      if (p.tvl_usd >= snapshot.floor_usd) aboveFloorSlugs.push(p.slug);
    }
  }

  const watchlistSet = new Set(snapshot.watchlist);
  const watchlistMatch =
    aboveFloorSlugs.length === watchlistSet.size &&
    aboveFloorSlugs.every((s) => watchlistSet.has(s));

  // Valuation: radar-ols-v1 on 128 comps (mcap > 0, tvl > 0)
  const comps = tokenized
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .sort((a, b) => a.slug.localeCompare(b.slug));

  const xs = comps.map((p) => Math.log(p.tvl_usd));
  const ys = comps.map((p) => Math.log(p.mcap_usd!));
  const globalFit = fitOLS(xs, ys);
  const k = 50;

  const catStats = new Map<string, { sumRes: number; n: number }>();
  for (let i = 0; i < comps.length; i++) {
    const cat = comps[i]!.category ?? 'Other';
    const res = ys[i]! - (globalFit.a + globalFit.b * xs[i]!);
    const cur = catStats.get(cat) ?? { sumRes: 0, n: 0 };
    cur.sumRes += res;
    cur.n += 1;
    catStats.set(cat, cur);
  }

  const residuals = comps.map((c, i) => {
    const st = catStats.get(c.category ?? 'Other');
    const offset = st ? st.sumRes / (st.n + k) : 0;
    return ys[i]! - (globalFit.a + globalFit.b * xs[i]! + offset);
  });

  const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
  const ssTot = ys.reduce((a, y) => a + (y - meanY) ** 2, 0);
  const ssRes = residuals.reduce((a, r) => a + r * r, 0);
  const r2InSample = 1 - ssRes / ssTot;

  let looGlobal = 0;
  let looK50 = 0;
  for (let i = 0; i < comps.length; i++) {
    const subX: number[] = [];
    const subY: number[] = [];
    const subCat: string[] = [];
    for (let j = 0; j < comps.length; j++) {
      if (i === j) continue;
      subX.push(xs[j]!);
      subY.push(ys[j]!);
      subCat.push(comps[j]!.category ?? 'Other');
    }
    const f = fitOLS(subX, subY);
    const xg = xs[i]!;
    const yg = ys[i]!;
    looGlobal += (yg - (f.a + f.b * xg)) ** 2;
    const targetCat = comps[i]!.category ?? 'Other';
    let sRes = 0;
    let nC = 0;
    for (let j = 0; j < subX.length; j++) {
      if (subCat[j] === targetCat) {
        sRes += subY[j]! - (f.a + f.b * subX[j]!);
        nC++;
      }
    }
    const off = nC > 0 ? sRes / (nC + k) : 0;
    looK50 += (yg - (f.a + f.b * xg + off)) ** 2;
  }

  const sortedRes = [...residuals].sort((a, b) => a - b);
  const p25 = quantileSorted(sortedRes, 0.25);
  const p75 = quantileSorted(sortedRes, 0.75);
  const p25Mult = Math.exp(p25);
  const p75Mult = Math.exp(p75);

  // Launch odds: hierarchical age-bucket x category over 442-protocol strict 10-field comparable set
  const passesStrict10Field = (p: Protocol): boolean => {
    const cat = p.category ?? '';
    if (cat === 'CEX' || DERIVATIVE_CATEGORIES.has(cat)) return false;
    const lower = p.name.trim().toLowerCase();
    if (EXCHANGE_PREFIXES.some((ex) => lower.startsWith(ex.toLowerCase()))) return false;
    if (/\s+(?:v\d+(?:\.\d+)*|\d+\.\d+)$/i.test(p.name.trim())) return false;
    if (/\b(?:wrapped|staked|staking)\b/i.test(p.name)) return false;
    return true;
  };
  const cleanAll = snapshot.protocols
    .filter(passesStrict10Field)
    .map((p) => ({
      hasTok: hasToken(p),
      ageB: ageBucket(p.listed_at, snapshot.as_of),
      cat: p.category ?? 'Other',
    }));
  const mAge = 5;
  const mCell = 15;
  const oddsBaseRate = cleanAll.filter((c) => c.hasTok).length / cleanAll.length;

  const predictOdds = (ageB: string, cat: string): number => {
    const ageRows = cleanAll.filter((c) => c.ageB === ageB);
    const pAge = (ageRows.filter((c) => c.hasTok).length + mAge * oddsBaseRate) / (ageRows.length + mAge);
    const cellRows = ageRows.filter((c) => c.cat === cat);
    return (cellRows.filter((c) => c.hasTok).length + mCell * pAge) / (cellRows.length + mCell);
  };

  let brierBase = 0;
  let brierModel = 0;
  for (let i = 0; i < cleanAll.length; i++) {
    const sub = cleanAll.filter((_, j) => j !== i);
    const p0 = sub.filter((c) => c.hasTok).length / sub.length;
    const ageRows = sub.filter((c) => c.ageB === cleanAll[i]!.ageB);
    const pAge = (ageRows.filter((c) => c.hasTok).length + mAge * p0) / (ageRows.length + mAge);
    const cellRows = ageRows.filter((c) => c.cat === cleanAll[i]!.cat);
    const pCell = (cellRows.filter((c) => c.hasTok).length + mCell * pAge) / (cellRows.length + mCell);
    const y = cleanAll[i]!.hasTok ? 1 : 0;
    brierBase += (y - p0) ** 2;
    brierModel += (y - pCell) ** 2;
  }

  const scored: Omit<BoardRow, 'rank'>[] = candidates.map(({ p, categoryRisk }) => {
    const cat = p.category ?? 'Other';
    const primaryChain = p.chains[0] ?? 'Ethereum';
    const ageDays = daysBetween(p.listed_at, snapshot.as_of);
    const ageB = ageBucket(p.listed_at, snapshot.as_of);
    const lnTvl = Math.log(Math.max(1, p.tvl_usd));
    const globalPredLn = globalFit.a + globalFit.b * lnTvl;
    const st = catStats.get(cat);
    const catN = st ? st.n : 0;
    const catOffset = st ? st.sumRes / (catN + k) : 0;
    const catMult = Math.exp(catOffset);
    const predLn = globalPredLn + catOffset;
    const implied = Math.max(1, Math.round(Math.exp(predLn)));
    const odds = Number(predictOdds(ageB, cat).toFixed(4));

    return {
      slug: p.slug,
      name: p.name,
      category: cat,
      chains: [...p.chains],
      primary_chain: primaryChain,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      age_days: ageDays,
      age_bucket: ageB,
      watchlist: watchlistSet.has(p.slug),
      category_risk: categoryRisk,
      implied_value_usd: implied,
      value_low_usd: Math.max(1, Math.round(implied * p25Mult)),
      value_high_usd: Math.max(1, Math.round(implied * p75Mult)),
      launch_odds: odds,
      expected_value_usd: Math.round(implied * odds),
      ln_tvl: Number(lnTvl.toFixed(6)),
      global_pred_ln: Number(globalPredLn.toFixed(6)),
      cat_offset: Number(catOffset.toFixed(6)),
      cat_mult: Number(catMult.toFixed(6)),
      cat_n: catN,
      pred_ln: Number(predLn.toFixed(6)),
      farm_steps: buildFarmSteps(p, primaryChain, ageDays),
    };
  });

  scored.sort(
    (a, b) =>
      b.implied_value_usd - a.implied_value_usd ||
      b.tvl_usd - a.tvl_usd ||
      a.slug.localeCompare(b.slug),
  );

  const board: BoardRow[] = scored.map((r, idx) => ({ ...r, rank: idx + 1 }));
  const watchlistCount = board.filter((r) => r.watchlist).length;
  const riskFlaggedCount = board.filter((r) => r.category_risk).length;

  const liveTokens: LiveTokenRow[] = tokenized
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: p.category ?? 'Other',
      chains: [...p.chains],
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
    }))
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || a.slug.localeCompare(b.slug));

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    early_size: board.length,
    live_size: liveTokens.length,
    funnel: {
      total: snapshot.protocols.length,
      tokenized: tokenized.length,
      no_token: noToken.length,
      excluded: noToken.length - board.length,
      excluded_by_reason: excludedCounts,
      ranked: board.length,
      watchlist: watchlistCount,
      clean_early: board.length - watchlistCount - riskFlaggedCount,
      risk_flagged: riskFlaggedCount,
      watchlist_match: watchlistMatch,
    },
    model: {
      name: 'radar-ols-v1',
      comps_n: comps.length,
      intercept: Number(globalFit.a.toFixed(6)),
      slope: Number(globalFit.b.toFixed(6)),
      shrinkage_k: k,
      r2_in_sample: Number(r2InSample.toFixed(6)),
      loo_rmse_k50: Number(Math.sqrt(looK50 / comps.length).toFixed(6)),
      loo_rmse_global: Number(Math.sqrt(looGlobal / comps.length).toFixed(6)),
      p25_residual: Number(p25.toFixed(6)),
      p75_residual: Number(p75.toFixed(6)),
      p25_mult: Number(p25Mult.toFixed(6)),
      p75_mult: Number(p75Mult.toFixed(6)),
      odds_base_rate: Number(oddsBaseRate.toFixed(6)),
      odds_m_age: mAge,
      odds_m_cell: mCell,
      odds_loo_brier: Number((brierModel / cleanAll.length).toFixed(6)),
      odds_base_brier: Number((brierBase / cleanAll.length).toFixed(6)),
    },
    comps: comps.map((c, i) => ({
      slug: c.slug,
      name: c.name,
      category: c.category ?? 'Other',
      tvl_usd: c.tvl_usd,
      mcap_usd: c.mcap_usd!,
      ln_tvl: Number(xs[i]!.toFixed(6)),
      ln_mcap: Number(ys[i]!.toFixed(6)),
    })),
    rows: board,
    live_tokens: liveTokens,
  };

  return { board, radar };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `row count ${board.length} out of range`;
  const snapSlugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prevVal = Infinity;
  let allSame = true;
  const firstVal = board[0]?.implied_value_usd;

  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    if (!snapSlugs.has(r.slug)) return `unknown slug ${r.slug}`;
    if (seen.has(r.slug)) return `duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `rank mismatch at ${i}: ${r.rank}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `invalid value at ${r.slug}`;
    if (r.implied_value_usd > prevVal) return `non-monotonic value at ${r.slug}`;
    prevVal = r.implied_value_usd;
    if (r.implied_value_usd !== firstVal) allSame = false;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm_steps count at ${r.slug}`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `farm_step length ${t.length} at ${r.slug}`;
    }
  }
  if (board.length >= 2 && allSame) return 'all implied values are equal';
  for (const w of snapshot.watchlist) {
    if (!seen.has(w)) return `missing watchlist slug ${w}`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.__RADAR_DATA__ = ${JSON.stringify(radar)};\n`;
}
