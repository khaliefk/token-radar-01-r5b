// radar-6 value model for token-radar-01.
//
// A protocol that records no token gets an implied token value from a log-linear
// model fitted on the 128 snapshot protocols whose token already trades with a
// positive market cap. The model reads only snapshot figures: TVL scale, the
// seven-day TVL move, category, chain breadth, whether Ethereum is the first
// listed chain, and how long the protocol has run with no token recorded.
//
// log value = intercept + 0.51 * ln(TVL) + category offset + chain-band offset
//           + ethereum-first offset + growth coefficient * g + age premium * w
//
// Fitting is six passes of median backfitting. Group offsets are empirical-Bayes
// shrunk means of winsorised partial residuals; the intercept recentres on the
// median residual each pass. Several fitted parameters sit on their caps (the
// growth coefficient, the ethereum-first offset, the age premium height, the
// 3-5 chain band and most category offsets), which the dashboard and README
// state plainly. The age premium height rests on the 7 priced protocols inside
// its full-weight window.

export interface ProtocolRow {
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
  protocols: ProtocolRow[];
  watchlist: string[];
}

export interface ModelConfig {
  alpha: number;
  winsor: number;
  categoryCap: number;
  tauFloor: number;
  growthShrink: number;
  growthCap: number;
  growthFixed: number | null;
  ethK: number;
  ethCap: number;
  ethOn: boolean;
  ageK: number;
  ageCap: number;
  chainCap: number;
  chainOn: boolean;
  bandK: number;
  passes: number;
  ebResidualVariance: boolean;
}

export const RADAR6: ModelConfig = {
  alpha: 0.51,
  winsor: 1.7,
  categoryCap: 0.2,
  tauFloor: 0.02,
  growthShrink: 0.7,
  growthCap: 0.55,
  growthFixed: null,
  ethK: 5,
  ethCap: 0.32,
  ethOn: true,
  ageK: 2,
  ageCap: 0.65,
  chainCap: 0.12,
  chainOn: true,
  bandK: 6,
  passes: 6,
  ebResidualVariance: true,
};

// The previous entry's model, kept so the page and the harness can score
// radar-6 against it on the same leave-one-out folds.
export const RADAR5: ModelConfig = {
  alpha: 0.5,
  winsor: 2.5,
  categoryCap: 0.25,
  tauFloor: 0.02,
  growthShrink: 0.7,
  growthCap: 0.55,
  growthFixed: -0.1,
  ethK: 5,
  ethCap: 0.32,
  ethOn: false,
  ageK: 4,
  ageCap: 0.65,
  chainCap: 0.12,
  chainOn: false,
  bandK: 5,
  passes: 3,
  ebResidualVariance: true,
};

export interface Features {
  slug: string;
  logTvl: number;
  logMcap: number | null;
  category: string;
  growth: number;
  growthReported: boolean;
  chainBand: number;
  chainCount: number;
  ethFirst: boolean;
  ageDays: number | null;
  ageWeight: number;
  tvl: number;
  mcap: number | null;
}

const DAY_MS = 86400000;

export function ageWeightOf(ageDays: number | null): number {
  if (ageDays === null) return 0;
  const t = Math.log(ageDays + 30);
  const t0 = Math.log(150);
  const t1 = Math.log(210);
  const t2 = Math.log(395);
  const t3 = Math.log(570);
  if (t < t0) return 0;
  if (t < t1) return (t - t0) / (t1 - t0);
  if (t <= t2) return 1;
  if (t < t3) return (t3 - t) / (t3 - t2);
  return 0;
}

export function chainBandOf(chainCount: number): number {
  if (chainCount <= 1) return 0;
  if (chainCount === 2) return 1;
  if (chainCount <= 5) return 2;
  if (chainCount <= 15) return 3;
  return 4;
}

export const CHAIN_BAND_LABELS = ['1 chain', '2 chains', '3-5 chains', '6-15 chains', '16+ chains'];

export function featuresOf(p: ProtocolRow, asOf: string): Features {
  const ageDays =
    p.listed_at === null
      ? null
      : Math.round((Date.parse(asOf + 'T00:00:00Z') - Date.parse(p.listed_at + 'T00:00:00Z')) / DAY_MS);
  const reported = p.change_7d !== null;
  const growth = reported ? Math.max(-60, Math.min(120, p.change_7d as number)) / 100 : 0;
  return {
    slug: p.slug,
    logTvl: Math.log(p.tvl_usd),
    logMcap: p.mcap_usd !== null && p.mcap_usd > 0 ? Math.log(p.mcap_usd) : null,
    category: p.category === null ? 'Unknown' : p.category,
    growth,
    growthReported: reported,
    chainBand: chainBandOf(p.chains.length),
    chainCount: p.chains.length,
    ethFirst: p.chains.length > 0 && p.chains[0] === 'Ethereum',
    ageDays,
    ageWeight: ageWeightOf(ageDays),
    tvl: p.tvl_usd,
    mcap: p.mcap_usd !== null && p.mcap_usd > 0 ? p.mcap_usd : null,
  };
}

export function hasRecordedToken(p: ProtocolRow): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

const SET_ASIDE_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);
const EXCHANGE_PREFIXES = ['binance', 'coinbase', 'bybit', 'kraken', 'bitget', 'okx', 'bitfinex', 'gemini'];
const VERSION_SUFFIX = /\s(?:[Vv]\d+(?:\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

// The snapshot-visible part of the house watchlist screen: a protocol is a clean
// pre-token subject when it records no token, its category is not a wrapped,
// staked or bridged product class, its name carries no version marker or
// wrapped/staked word, and it does not begin with an exchange name. The house
// list also uses a parent-protocol record the snapshot does not carry, so clean
// protocols above the floor that the list omits form the adjacent tier.
export function isCleanSubject(p: ProtocolRow): boolean {
  if (hasRecordedToken(p)) return false;
  if (p.category !== null && SET_ASIDE_CATEGORIES.has(p.category)) return false;
  const name = p.name.trim();
  if (VERSION_SUFFIX.test(name)) return false;
  if (WRAPPED_WORD.test(name)) return false;
  const lower = name.toLowerCase();
  for (const prefix of EXCHANGE_PREFIXES) {
    if (lower.startsWith(prefix)) return false;
  }
  return true;
}

export type Tier = 'watchlist' | 'adjacent' | 'early';

export interface Accounting {
  total: number;
  ranked: number;
  watchlist: number;
  adjacent: number;
  early: number;
  live: number;
  priced: number;
  setAside: number;
}

export function accountFor(snapshot: Snapshot): Accounting {
  const watch = new Set(snapshot.watchlist);
  let watchlist = 0;
  let adjacent = 0;
  let early = 0;
  let live = 0;
  let priced = 0;
  let setAside = 0;
  for (const p of snapshot.protocols) {
    if (hasRecordedToken(p)) {
      live += 1;
      if (p.mcap_usd !== null && p.mcap_usd > 0) priced += 1;
    } else if (isCleanSubject(p)) {
      if (watch.has(p.slug)) watchlist += 1;
      else if (p.tvl_usd >= snapshot.floor_usd) adjacent += 1;
      else early += 1;
    } else {
      setAside += 1;
    }
  }
  return {
    total: snapshot.protocols.length,
    ranked: watchlist + adjacent + early,
    watchlist,
    adjacent,
    early,
    live,
    priced,
    setAside,
  };
}

export function tierOf(p: ProtocolRow, snapshot: Snapshot): Tier {
  if (snapshot.watchlist.includes(p.slug)) return 'watchlist';
  return p.tvl_usd >= snapshot.floor_usd ? 'adjacent' : 'early';
}

// --- small statistics helpers -------------------------------------------------

export function meanOf(values: number[]): number {
  let s = 0;
  for (const v of values) s += v;
  return s / values.length;
}

export function medianOf(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  if (n === 0) return 0;
  return n % 2 === 1 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

export function populationVariance(values: number[]): number {
  const m = meanOf(values);
  let s = 0;
  for (const v of values) s += (v - m) * (v - m);
  return s / values.length;
}

export function sampleVariance(values: number[]): number {
  if (values.length < 2) return 0;
  const m = meanOf(values);
  let s = 0;
  for (const v of values) s += (v - m) * (v - m);
  return s / (values.length - 1);
}

export function quantileOf(values: number[], q: number): number {
  const s = [...values].sort((a, b) => a - b);
  if (s.length === 1) return s[0];
  const pos = q * (s.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

function clampTo(v: number, cap: number): number {
  return Math.max(-cap, Math.min(cap, v));
}

// Empirical-Bayes group offsets: winsorised partial-residual means shrunk by
// tau2 / (tau2 + s2 / n). tau2 is the method-of-moments between-group variance
// (sample variance of group means less the average sampling noise, floored);
// the shrinkage variance s2 is the within-group SS/N for chain bands and the
// total winsorised residual variance for categories, a conservative choice
// that keeps one-protocol categories from swinging the board.
function groupOffsets(
  groups: Map<string, number[]>,
  cap: number,
  tauFloor: number,
  useResidualVariance: boolean,
): { offsets: Map<string, number>; tau2: number } {
  const means = new Map<string, number>();
  const all: number[] = [];
  for (const [key, values] of groups) {
    means.set(key, meanOf(values));
    for (const v of values) all.push(v);
  }
  let withinSS = 0;
  for (const [key, values] of groups) {
    const m = means.get(key) as number;
    for (const v of values) withinSS += (v - m) * (v - m);
  }
  const s2Within = withinSS / all.length;
  const meanInvN = meanOf([...groups.values()].map((v) => 1 / v.length));
  const tau2 = Math.max(tauFloor, sampleVariance([...means.values()]) - s2Within * meanInvN);
  const s2Shrink = useResidualVariance ? populationVariance(all) : s2Within;
  const offsets = new Map<string, number>();
  for (const [key, values] of groups) {
    const shrink = tau2 / (tau2 + s2Shrink / values.length);
    offsets.set(key, clampTo((means.get(key) as number) * shrink, cap));
  }
  return { offsets, tau2 };
}

export interface FittedModel {
  config: ModelConfig;
  intercept: number;
  categoryOffsets: Map<string, number>;
  chainOffsets: number[];
  ethOffset: number;
  growthCoef: number;
  ageAmp: number;
  tau2: number;
  bandGlobal: [number, number];
  bandByCategory: Map<string, [number, number]>;
  trainCount: number;
  ageWindowCount: number;
  ethFirstCount: number;
  referenceTvl: number;
  baseMultiple: number;
}

export function predictLog(model: FittedModel, f: Features): number {
  const cfg = model.config;
  return (
    model.intercept +
    cfg.alpha * f.logTvl +
    (model.categoryOffsets.get(f.category) ?? 0) +
    model.chainOffsets[f.chainBand] +
    model.ethOffset * (f.ethFirst ? 1 : 0) +
    model.growthCoef * f.growth +
    model.ageAmp * f.ageWeight
  );
}

export interface BuildUp {
  scaleUsd: number;
  categoryMult: number;
  ageMult: number;
  chainMult: number;
  ethMult: number;
  growthMult: number;
  valueUsd: number;
}

export function buildUp(model: FittedModel, f: Features): BuildUp {
  const scaleUsd = Math.exp(model.intercept + model.config.alpha * f.logTvl);
  const categoryMult = Math.exp(model.categoryOffsets.get(f.category) ?? 0);
  const ageMult = Math.exp(model.ageAmp * f.ageWeight);
  const chainMult = Math.exp(model.chainOffsets[f.chainBand]);
  const ethMult = Math.exp(model.ethOffset * (f.ethFirst ? 1 : 0));
  const growthMult = Math.exp(model.growthCoef * f.growth);
  return {
    scaleUsd,
    categoryMult,
    ageMult,
    chainMult,
    ethMult,
    growthMult,
    valueUsd: scaleUsd * categoryMult * ageMult * chainMult * ethMult * growthMult,
  };
}

export function bandFor(model: FittedModel, f: Features): [number, number] {
  const q = model.bandByCategory.get(f.category) ?? model.bandGlobal;
  const centre = predictLog(model, f);
  return [Math.exp(centre + q[0]), Math.exp(centre + q[1])];
}

export function fitModel(train: Features[], cfg: ModelConfig): FittedModel {
  let intercept = medianOf(train.map((r) => (r.logMcap as number) - cfg.alpha * r.logTvl));
  let categoryOffsets = new Map<string, number>();
  let chainOffsets = [0, 0, 0, 0, 0];
  let ethOffset = 0;
  let growthCoef = cfg.growthFixed ?? 0;
  let ageAmp = 0;
  let tau2 = cfg.tauFloor;

  const partial = (r: Features, skip: string): number => {
    let v = intercept + cfg.alpha * r.logTvl;
    if (skip !== 'category') v += categoryOffsets.get(r.category) ?? 0;
    if (skip !== 'chain') v += chainOffsets[r.chainBand];
    if (skip !== 'eth') v += ethOffset * (r.ethFirst ? 1 : 0);
    if (skip !== 'growth') v += growthCoef * r.growth;
    if (skip !== 'age') v += ageAmp * r.ageWeight;
    return (r.logMcap as number) - v;
  };
  const fullResidual = (r: Features): number => partial(r, 'none');

  for (let pass = 0; pass < cfg.passes; pass += 1) {
    const catGroups = new Map<string, number[]>();
    for (const r of train) {
      const w = Math.max(-cfg.winsor, Math.min(cfg.winsor, partial(r, 'category')));
      const list = catGroups.get(r.category) ?? [];
      list.push(w);
      catGroups.set(r.category, list);
    }
    const catFit = groupOffsets(catGroups, cfg.categoryCap, cfg.tauFloor, cfg.ebResidualVariance);
    categoryOffsets = catFit.offsets;
    tau2 = catFit.tau2;

    if (cfg.chainOn) {
      const bandGroups = new Map<string, number[]>();
      for (const r of train) {
        const w = Math.max(-cfg.winsor, Math.min(cfg.winsor, partial(r, 'chain')));
        const key = String(r.chainBand);
        const list = bandGroups.get(key) ?? [];
        list.push(w);
        bandGroups.set(key, list);
      }
      const bandFit = groupOffsets(bandGroups, cfg.chainCap, cfg.tauFloor, false);
      chainOffsets = [0, 1, 2, 3, 4].map((b) => bandFit.offsets.get(String(b)) ?? 0);
    }

    if (cfg.ethOn) {
      const ethResid: number[] = [];
      const restResid: number[] = [];
      for (const r of train) {
        if (r.ethFirst) ethResid.push(partial(r, 'eth'));
        else restResid.push(partial(r, 'eth'));
      }
      const raw = medianOf(ethResid) - medianOf(restResid);
      ethOffset = clampTo((raw * ethResid.length) / (ethResid.length + cfg.ethK), cfg.ethCap);
    }

    if (cfg.growthFixed === null) {
      const gs = train.map((r) => r.growth);
      const rs = train.map((r) => partial(r, 'growth'));
      const mg = meanOf(gs);
      const mr = meanOf(rs);
      let num = 0;
      let den = 0;
      for (let i = 0; i < train.length; i += 1) {
        num += (gs[i] - mg) * (rs[i] - mr);
        den += (gs[i] - mg) * (gs[i] - mg);
      }
      growthCoef = clampTo((num / den) * cfg.growthShrink, cfg.growthCap);
    }

    const windowResid = train.filter((r) => r.ageWeight === 1).map((r) => partial(r, 'age'));
    if (windowResid.length > 0) {
      ageAmp = clampTo(
        (medianOf(windowResid) * windowResid.length) / (windowResid.length + cfg.ageK),
        cfg.ageCap,
      );
    }

    intercept += medianOf(train.map((r) => fullResidual(r)));
  }

  const model: FittedModel = {
    config: cfg,
    intercept,
    categoryOffsets,
    chainOffsets,
    ethOffset,
    growthCoef,
    ageAmp,
    tau2,
    bandGlobal: [0, 0],
    bandByCategory: new Map(),
    trainCount: train.length,
    ageWindowCount: train.filter((r) => r.ageWeight === 1).length,
    ethFirstCount: train.filter((r) => r.ethFirst).length,
    referenceTvl: medianOf(train.map((r) => r.tvl)),
    baseMultiple: 0,
  };
  model.baseMultiple =
    (Math.exp(intercept) * Math.pow(model.referenceTvl, cfg.alpha)) / model.referenceTvl;

  const residuals = train.map((r) => (r.logMcap as number) - predictLog(model, r));
  model.bandGlobal = [quantileOf(residuals, 0.08), quantileOf(residuals, 0.92)];
  const byCategory = new Map<string, number[]>();
  train.forEach((r, i) => {
    const list = byCategory.get(r.category) ?? [];
    list.push(residuals[i]);
    byCategory.set(r.category, list);
  });
  for (const [category, values] of byCategory) {
    const w = values.length / (values.length + cfg.bandK);
    model.bandByCategory.set(category, [
      w * quantileOf(values, 0.08) + (1 - w) * model.bandGlobal[0],
      w * quantileOf(values, 0.92) + (1 - w) * model.bandGlobal[1],
    ]);
  }
  return model;
}

// --- leave-one-out validation --------------------------------------------------

export interface LooResult {
  spearman: number;
  kendall: number;
  medianApe: number;
  meanAbsLogError: number;
  bandCoverage: number;
  bandMedianWidth: number;
  predictions: number[];
}

function averageRanks(values: number[]): number[] {
  const order = values.map((v, i) => [v, i] as [number, number]).sort((a, b) => a[0] - b[0]);
  const ranks = new Array<number>(values.length);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j += 1;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k += 1) ranks[order[k][1]] = avg;
    i = j + 1;
  }
  return ranks;
}

export function spearmanOf(a: number[], b: number[]): number {
  const ra = averageRanks(a);
  const rb = averageRanks(b);
  const ma = meanOf(ra);
  const mb = meanOf(rb);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i += 1) {
    num += (ra[i] - ma) * (rb[i] - mb);
    da += (ra[i] - ma) * (ra[i] - ma);
    db += (rb[i] - mb) * (rb[i] - mb);
  }
  return num / Math.sqrt(da * db);
}

export function kendallOf(a: number[], b: number[]): number {
  let concordant = 0;
  let discordant = 0;
  for (let i = 0; i < a.length; i += 1) {
    for (let j = i + 1; j < a.length; j += 1) {
      const s = (a[i] - a[j]) * (b[i] - b[j]);
      if (s > 0) concordant += 1;
      else if (s < 0) discordant += 1;
    }
  }
  return (concordant - discordant) / ((a.length * (a.length - 1)) / 2);
}

export function leaveOneOut(train: Features[], cfg: ModelConfig): LooResult {
  const predictions: number[] = [];
  const lows: number[] = [];
  const highs: number[] = [];
  for (let i = 0; i < train.length; i += 1) {
    const fold = train.filter((_, j) => j !== i);
    const model = fitModel(fold, cfg);
    const held = train[i];
    predictions.push(Math.exp(predictLog(model, held)));
    const [lo, hi] = bandFor(model, held);
    lows.push(lo);
    highs.push(hi);
  }
  const actual = train.map((r) => r.mcap as number);
  return {
    spearman: spearmanOf(predictions, actual),
    kendall: kendallOf(predictions, actual),
    medianApe: medianOf(predictions.map((p, i) => Math.abs(p - actual[i]) / actual[i])),
    meanAbsLogError: meanOf(predictions.map((p, i) => Math.abs(Math.log(p / actual[i])))),
    bandCoverage: meanOf(actual.map((a, i) => (lows[i] <= a && a <= highs[i] ? 1 : 0))),
    bandMedianWidth: medianOf(highs.map((h, i) => h / lows[i])),
    predictions,
  };
}

// Paired bootstrap of the Spearman difference between two LOO prediction sets,
// resampling protocols with a fixed-seed PRNG so runs stay byte-identical.
export function pairedBootstrap(
  actual: number[],
  predsA: number[],
  predsB: number[],
  resamples = 2000,
  seed = 20261208,
): { pGreater: number; medianDiff: number; ci90Low: number; ci90High: number } {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const n = actual.length;
  const diffs: number[] = [];
  for (let b = 0; b < resamples; b += 1) {
    const idx: number[] = [];
    for (let i = 0; i < n; i += 1) idx.push(Math.floor(next() * n));
    const a = idx.map((i) => actual[i]);
    const pa = idx.map((i) => predsA[i]);
    const pb = idx.map((i) => predsB[i]);
    diffs.push(spearmanOf(pa, a) - spearmanOf(pb, a));
  }
  diffs.sort((x, y) => x - y);
  return {
    pGreater: diffs.filter((d) => d > 0).length / diffs.length,
    medianDiff: diffs[Math.floor(diffs.length / 2)],
    ci90Low: diffs[Math.floor(diffs.length * 0.05)],
    ci90High: diffs[Math.floor(diffs.length * 0.95)],
  };
}
