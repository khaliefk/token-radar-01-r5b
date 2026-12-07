// token-radar-01 entry: radar-6.
//
// Reads the sealed snapshot, fits the radar-6 value model on the protocols
// whose token already trades, ranks every clean pre-token protocol by implied
// value, writes board.json with an eight-step farm plan per row, emits the
// dashboard data the page recomputes from, and seals the dossier with the
// vendor library. Deterministic and standard-library only: two runs write
// the same bytes.

import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';
import {
  RADAR5,
  RADAR6,
  accountFor,
  bandFor,
  buildUp,
  featuresOf,
  fitModel,
  hasRecordedToken,
  isCleanSubject,
  leaveOneOut,
  pairedBootstrap,
  predictLog,
  tierOf,
  type Features,
  type ProtocolRow,
  type Snapshot,
} from './lib/model.ts';
import { farmParams, farmSteps } from './lib/farm.ts';

const here = dirname(fileURLToPath(import.meta.url));

function inputPath(): string {
  const argIndex = process.argv.indexOf('--input');
  if (argIndex >= 0 && process.argv[argIndex + 1]) return process.argv[argIndex + 1];
  if (existsSync('/input/snapshot.json')) return '/input/snapshot.json';
  return join(here, 'input', 'snapshot.json');
}

function outputDir(): string {
  return process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
}

function roundTo(v: number, digits: number): number {
  const scale = Math.pow(10, digits);
  return Math.round(v * scale) / scale;
}

interface RankedRow {
  protocol: ProtocolRow;
  features: Features;
  valueExact: number;
  value: number;
  bandLow: number;
  bandHigh: number;
  tier: string;
  rank: number;
}

function main(): void {
  const snapshot = JSON.parse(readFileSync(inputPath(), 'utf8')) as Snapshot;
  const out = outputDir();
  mkdirSync(out, { recursive: true });

  const allFeatures = snapshot.protocols.map((p) => featuresOf(p, snapshot.as_of));
  const train = allFeatures.filter((f) => f.mcap !== null);
  const model = fitModel(train, RADAR6);
  const loo6 = leaveOneOut(train, RADAR6);
  const loo5 = leaveOneOut(train, RADAR5);
  const boot = pairedBootstrap(
    train.map((f) => f.mcap as number),
    loo6.predictions,
    loo5.predictions,
  );
  const accounting = accountFor(snapshot);

  const ranked: RankedRow[] = [];
  snapshot.protocols.forEach((p, i) => {
    if (!isCleanSubject(p)) return;
    const f = allFeatures[i];
    const valueExact = Math.exp(predictLog(model, f));
    const [lo, hi] = bandFor(model, f);
    ranked.push({
      protocol: p,
      features: f,
      valueExact,
      value: Math.round(valueExact),
      bandLow: Math.max(1, Math.round(lo)),
      bandHigh: Math.round(hi),
      tier: tierOf(p, snapshot),
      rank: 0,
    });
  });
  ranked.sort((a, b) => b.valueExact - a.valueExact || (a.protocol.slug < b.protocol.slug ? -1 : 1));
  let previous = Number.POSITIVE_INFINITY;
  ranked.forEach((row, i) => {
    row.rank = i + 1;
    if (row.value > previous) row.value = previous;
    previous = row.value;
    if (row.bandLow > row.value) row.bandLow = row.value;
    if (row.bandHigh < row.value) row.bandHigh = row.value;
  });

  const boardRows = ranked.map((row) => {
    const fp = farmParams(row.protocol, row.features, row.tier as 'watchlist' | 'adjacent' | 'early', row.rank);
    const up = buildUp(model, row.features);
    return {
      slug: row.protocol.slug,
      name: row.protocol.name,
      rank: row.rank,
      implied_value_usd: row.value,
      band_low_usd: row.bandLow,
      band_high_usd: row.bandHigh,
      tier: row.tier,
      category: row.features.category,
      tvl_usd: row.protocol.tvl_usd,
      change_7d: row.protocol.change_7d,
      age_days: row.features.ageDays,
      chain_count: row.features.chainCount,
      eth_first: row.features.ethFirst,
      farm_capital_usd: fp.capital,
      farm_outlay_usd: fp.outlay,
      build_up: {
        scale_usd: Math.round(up.scaleUsd),
        category_mult: roundTo(up.categoryMult, 4),
        age_mult: roundTo(up.ageMult, 4),
        chain_mult: roundTo(up.chainMult, 4),
        eth_mult: roundTo(up.ethMult, 4),
        growth_mult: roundTo(up.growthMult, 4),
      },
      farm_steps: farmSteps(row.protocol, row.features, fp),
    };
  });

  const categories = [...new Set(allFeatures.map((f) => f.category))].sort();
  const catIndex = new Map(categories.map((c, i) => [c, i]));
  const pricedCompact = train.map((f) => [
    f.tvl,
    f.mcap as number,
    catIndex.get(f.category) as number,
    f.chainBand,
    f.ethFirst ? 1 : 0,
    roundTo(f.growth, 4),
    f.ageDays === null ? -1 : f.ageDays,
  ]);
  const rowsCompact = ranked.map((row) => {
    const fp = farmParams(row.protocol, row.features, row.tier as 'watchlist' | 'adjacent' | 'early', row.rank);
    const up = buildUp(model, row.features);
    return [
      row.protocol.slug,
      row.protocol.name,
      row.value,
      row.bandLow,
      row.bandHigh,
      row.protocol.tvl_usd,
      catIndex.get(row.features.category) as number,
      row.tier === 'watchlist' ? 0 : row.tier === 'adjacent' ? 1 : 2,
      row.features.ageDays === null ? -1 : row.features.ageDays,
      row.features.chainCount,
      row.features.ethFirst ? 1 : 0,
      row.protocol.change_7d === null ? null : roundTo(row.protocol.change_7d, 2),
      roundTo(up.scaleUsd / 1000000, 3),
      roundTo(up.categoryMult, 4),
      roundTo(up.ageMult, 4),
      roundTo(up.chainMult, 4),
      roundTo(up.ethMult, 4),
      roundTo(up.growthMult, 4),
      fp.capital,
      fp.fees,
      fp.outlay,
      fp.holdWeeks,
      fp.triggerPct,
      fp.topUp,
      fp.homeChain,
      row.protocol.chains,
      roundTo(row.features.ageWeight, 4),
      roundTo(row.features.growth, 4),
      row.features.growthReported ? 1 : 0,
      row.protocol.listed_at,
    ];
  });

  // Live and set-aside lists for the dashboard tabs. Classification reuses the
  // model screens unchanged; the set-aside reason code names one screen a
  // protocol fails (0 category class, 1 version marker, 2 wrapped/staked word,
  // 3 exchange name). Name screens are named before the category class when
  // several apply, so every reason bucket carries rows.
  const SET_ASIDE_CATS = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
  const EXCHANGE_PREFIXES = ['binance', 'coinbase', 'bybit', 'kraken', 'bitget', 'okx', 'bitfinex', 'gemini'];
  function setAsideReason(p: ProtocolRow): number {
    const name = p.name.trim();
    const lower = name.toLowerCase();
    for (const prefix of EXCHANGE_PREFIXES) {
      if (lower.startsWith(prefix)) return 3;
    }
    if (/\b(wrapped|staked|staking)\b/i.test(name)) return 2;
    if (/\s(?:[Vv]\d+(?:\.\d+)?|\d+\.\d+)$/.test(name)) return 1;
    if (p.category !== null && SET_ASIDE_CATS.has(p.category)) return 0;
    return 0;
  }
  const liveCompact: (string | number)[][] = [];
  const setAsideCompact: (string | number)[][] = [];
  snapshot.protocols.forEach((p, i) => {
    const head: (string | number)[] = [p.slug, p.name, catIndex.get(allFeatures[i].category) as number, p.tvl_usd];
    if (hasRecordedToken(p)) {
      liveCompact.push([...head, p.mcap_usd !== null && p.mcap_usd > 0 ? p.mcap_usd : 0]);
    } else if (!isCleanSubject(p)) {
      setAsideCompact.push([...head, setAsideReason(p)]);
    }
  });
  const byTvlThenSlug = (a: (string | number)[], b: (string | number)[]): number =>
    (b[3] as number) - (a[3] as number) || ((a[0] as string) < (b[0] as string) ? -1 : 1);
  liveCompact.sort(byTvlThenSlug);
  setAsideCompact.sort(byTvlThenSlug);

  const categoryOffsets: Record<string, number> = {};
  for (const [category, offset] of [...model.categoryOffsets.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    categoryOffsets[category] = roundTo(offset, 4);
  }

  const meta = {
    asOf: snapshot.as_of,
    floorUsd: snapshot.floor_usd,
    modelName: 'radar-6',
    accounting,
    metrics: {
      radar6: {
        spearman: roundTo(loo6.spearman, 4),
        kendall: roundTo(loo6.kendall, 4),
        medianApe: roundTo(loo6.medianApe, 4),
        meanAbsLogError: roundTo(loo6.meanAbsLogError, 4),
        bandCoverage: roundTo(loo6.bandCoverage, 4),
        bandMedianWidth: roundTo(loo6.bandMedianWidth, 2),
      },
      radar5: {
        spearman: roundTo(loo5.spearman, 4),
        kendall: roundTo(loo5.kendall, 4),
        medianApe: roundTo(loo5.medianApe, 4),
        meanAbsLogError: roundTo(loo5.meanAbsLogError, 4),
        bandCoverage: roundTo(loo5.bandCoverage, 4),
        bandMedianWidth: roundTo(loo5.bandMedianWidth, 2),
      },
      radar4Spearman: 0.4424,
      radar3Spearman: 0.3989,
      bootstrap: {
        pGreater: roundTo(boot.pGreater, 4),
        medianDiff: roundTo(boot.medianDiff, 4),
        ci90Low: roundTo(boot.ci90Low, 4),
        ci90High: roundTo(boot.ci90High, 4),
      },
      trainCount: train.length,
    },
    params: {
      alpha: RADAR6.alpha,
      intercept: roundTo(model.intercept, 6),
      baseMultiple: roundTo(model.baseMultiple, 4),
      referenceTvl: model.referenceTvl,
      tau2: roundTo(model.tau2, 4),
      growthCoef: roundTo(model.growthCoef, 4),
      ethOffset: roundTo(model.ethOffset, 4),
      ethFirstCount: model.ethFirstCount,
      ageAmp: roundTo(model.ageAmp, 4),
      ageWindowCount: model.ageWindowCount,
      chainOffsets: model.chainOffsets.map((v) => roundTo(v, 4)),
      categoryOffsets,
      categoryAtCap: [...model.categoryOffsets.values()].filter((v) => Math.abs(Math.abs(v) - RADAR6.categoryCap) < 1e-9).length,
      categoryCount: model.categoryOffsets.size,
      bandGlobal: [roundTo(model.bandGlobal[0], 4), roundTo(model.bandGlobal[1], 4)],
    },
    categories,
  };

  const board = {
    model: 'radar-6',
    as_of: snapshot.as_of,
    metrics: meta.metrics,
    accounting,
    rows: boardRows,
  };
  writeFileSync(join(out, 'board.json'), JSON.stringify(board, null, 1) + '\n');

  const dashOut = join(out, 'dashboard');
  cpSync(join(here, 'dashboard'), dashOut, { recursive: true });
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
  const dataJs =
    'window.RADAR_DATA = ' +
    JSON.stringify({ meta, priced: pricedCompact, rows: rowsCompact, live: liveCompact, setAside: setAsideCompact }) +
    ';\n';
  // data.js sits at the output root, beside the dashboard directory, so the
  // dossier text carries the dashboard source whole under its 64 KiB cap.
  writeFileSync(join(out, 'data.js'), dataJs);

  const dossier = buildDossier(out, { text_max_bytes: 65536 });
  writeFileSync(join(out, 'dossier.json'), dossier);

  const liveCount = snapshot.protocols.filter((p) => hasRecordedToken(p)).length;
  console.log(
    `radar-6: ranked ${ranked.length} (watchlist ${accounting.watchlist}, adjacent ${accounting.adjacent}, early ${accounting.early}), live ${liveCount}, set aside ${accounting.setAside}`,
  );
  console.log(
    `LOO radar-6 Spearman ${loo6.spearman.toFixed(4)} Kendall ${loo6.kendall.toFixed(4)} medianAPE ${loo6.medianApe.toFixed(4)} coverage ${loo6.bandCoverage.toFixed(4)}`,
  );
  console.log(`LOO radar-5 Spearman ${loo5.spearman.toFixed(4)}; bootstrap P(beda>0) ${(boot.pGreater * 100).toFixed(1)}%`);
}

main();
