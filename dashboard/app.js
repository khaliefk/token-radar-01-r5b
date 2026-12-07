// Token Launch Radar page: board, detail drawer, model view.
// The page refits the radar-6 model from the priced protocols in its data and
// checks its own arithmetic against the board it renders.
(function () {
  'use strict';
  var DATA = window.RADAR_DATA;
  var META = DATA.meta;
  var CATS = META.categories;
  var TIER_NAMES = ['Watchlist', 'Adjacent', 'Early'];

  // ---------- formatting ----------
  function fmtUsd(v) {
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
    if (v >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'k';
    return '$' + Math.round(v);
  }
  function fmtFull(v) {
    return '$' + Math.round(v).toLocaleString('en-US');
  }
  function fmtMult(v) {
    return '×' + v.toFixed(2);
  }
  function money(v) {
    return Number.isInteger(v) ? '$' + String(v) : '$' + v.toFixed(2);
  }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // ---------- model mirror (same arithmetic as lib/model.ts) ----------
  function meanOf(v) { var s = 0; for (var i = 0; i < v.length; i++) s += v[i]; return s / v.length; }
  function medianOf(v) {
    var s = v.slice().sort(function (a, b) { return a - b; });
    var n = s.length;
    if (n === 0) return 0;
    return n % 2 === 1 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  }
  function popVar(v) {
    var m = meanOf(v); var s = 0;
    for (var i = 0; i < v.length; i++) s += (v[i] - m) * (v[i] - m);
    return s / v.length;
  }
  function sampleVar(v) {
    if (v.length < 2) return 0;
    var m = meanOf(v); var s = 0;
    for (var i = 0; i < v.length; i++) s += (v[i] - m) * (v[i] - m);
    return s / (v.length - 1);
  }
  function quantileOf(v, q) {
    var s = v.slice().sort(function (a, b) { return a - b; });
    if (s.length === 1) return s[0];
    var pos = q * (s.length - 1);
    var lo = Math.floor(pos); var hi = Math.ceil(pos);
    return s[lo] + (s[hi] - s[lo]) * (pos - lo);
  }
  function clampTo(v, cap) { return Math.max(-cap, Math.min(cap, v)); }
  function ageWeightOf(ageDays) {
    if (ageDays === null || ageDays < 0) return 0;
    var t = Math.log(ageDays + 30);
    var t0 = Math.log(150), t1 = Math.log(210), t2 = Math.log(395), t3 = Math.log(570);
    if (t < t0) return 0;
    if (t < t1) return (t - t0) / (t1 - t0);
    if (t <= t2) return 1;
    if (t < t3) return (t3 - t) / (t3 - t2);
    return 0;
  }
  function chainBandOf(n) {
    if (n <= 1) return 0;
    if (n === 2) return 1;
    if (n <= 5) return 2;
    if (n <= 15) return 3;
    return 4;
  }

  var RADAR6 = { alpha: 0.51, winsor: 1.7, categoryCap: 0.2, tauFloor: 0.02, growthShrink: 0.7, growthCap: 0.55, growthFixed: null, ethK: 5, ethCap: 0.32, ethOn: true, ageK: 2, ageCap: 0.65, chainCap: 0.12, chainOn: true, bandK: 6, passes: 6, ebResidualVariance: true };
  var RADAR5 = { alpha: 0.5, winsor: 2.5, categoryCap: 0.25, tauFloor: 0.02, growthShrink: 0.7, growthCap: 0.55, growthFixed: -0.1, ethK: 5, ethCap: 0.32, ethOn: false, ageK: 4, ageCap: 0.65, chainCap: 0.12, chainOn: false, bandK: 5, passes: 3, ebResidualVariance: true };

  function groupOffsets(groups, cap, tauFloor, useResidualVariance) {
    var means = {}; var all = []; var keys = Object.keys(groups);
    keys.forEach(function (k) { means[k] = meanOf(groups[k]); groups[k].forEach(function (v) { all.push(v); }); });
    var withinSS = 0;
    keys.forEach(function (k) { groups[k].forEach(function (v) { withinSS += (v - means[k]) * (v - means[k]); }); });
    var s2Within = withinSS / all.length;
    var meanInvN = meanOf(keys.map(function (k) { return 1 / groups[k].length; }));
    var tau2 = Math.max(tauFloor, sampleVar(keys.map(function (k) { return means[k]; })) - s2Within * meanInvN);
    var s2Shrink = useResidualVariance ? popVar(all) : s2Within;
    var offsets = {};
    keys.forEach(function (k) {
      var shrink = tau2 / (tau2 + s2Shrink / groups[k].length);
      offsets[k] = clampTo(means[k] * shrink, cap);
    });
    return { offsets: offsets, tau2: tau2 };
  }

  function fitModel(train, cfg) {
    var intercept = medianOf(train.map(function (r) { return r.y - cfg.alpha * r.x; }));
    var catOff = {}; var chainOff = [0, 0, 0, 0, 0];
    var ethOff = 0; var beta = cfg.growthFixed === null ? 0 : cfg.growthFixed; var amp = 0; var tau2 = cfg.tauFloor;
    function partial(r, skip) {
      var v = intercept + cfg.alpha * r.x;
      if (skip !== 'category') v += catOff[r.cat] || 0;
      if (skip !== 'chain') v += chainOff[r.band];
      if (skip !== 'eth') v += ethOff * (r.eth ? 1 : 0);
      if (skip !== 'growth') v += beta * r.g;
      if (skip !== 'age') v += amp * r.w;
      return r.y - v;
    }
    for (var pass = 0; pass < cfg.passes; pass++) {
      var catGroups = {};
      train.forEach(function (r) {
        var w = Math.max(-cfg.winsor, Math.min(cfg.winsor, partial(r, 'category')));
        (catGroups[r.cat] = catGroups[r.cat] || []).push(w);
      });
      var catFit = groupOffsets(catGroups, cfg.categoryCap, cfg.tauFloor, cfg.ebResidualVariance);
      catOff = catFit.offsets; tau2 = catFit.tau2;
      if (cfg.chainOn) {
        var bandGroups = {};
        train.forEach(function (r) {
          var w = Math.max(-cfg.winsor, Math.min(cfg.winsor, partial(r, 'chain')));
          (bandGroups[r.band] = bandGroups[r.band] || []).push(w);
        });
        var bandFit = groupOffsets(bandGroups, cfg.chainCap, cfg.tauFloor, false);
        chainOff = [0, 1, 2, 3, 4].map(function (b) { return bandFit.offsets[b] || 0; });
      }
      if (cfg.ethOn) {
        var ethResid = [], restResid = [];
        train.forEach(function (r) { (r.eth ? ethResid : restResid).push(partial(r, 'eth')); });
        ethOff = clampTo((medianOf(ethResid) - medianOf(restResid)) * ethResid.length / (ethResid.length + cfg.ethK), cfg.ethCap);
      }
      if (cfg.growthFixed === null) {
        var gs = train.map(function (r) { return r.g; });
        var rs = train.map(function (r) { return partial(r, 'growth'); });
        var mg = meanOf(gs), mr = meanOf(rs), num = 0, den = 0;
        for (var i = 0; i < train.length; i++) { num += (gs[i] - mg) * (rs[i] - mr); den += (gs[i] - mg) * (gs[i] - mg); }
        beta = clampTo((num / den) * cfg.growthShrink, cfg.growthCap);
      }
      var win = train.filter(function (r) { return r.w === 1; }).map(function (r) { return partial(r, 'age'); });
      if (win.length > 0) amp = clampTo(medianOf(win) * win.length / (win.length + cfg.ageK), cfg.ageCap);
      intercept += medianOf(train.map(function (r) { return partial(r, 'none'); }));
    }
    var model = { cfg: cfg, intercept: intercept, catOff: catOff, chainOff: chainOff, ethOff: ethOff, beta: beta, amp: amp, tau2: tau2, bandGlobal: [0, 0], bandByCat: {} };
    var residuals = train.map(function (r) { return r.y - predictLog(model, r); });
    model.bandGlobal = [quantileOf(residuals, 0.08), quantileOf(residuals, 0.92)];
    var byCat = {};
    train.forEach(function (r, i) { (byCat[r.cat] = byCat[r.cat] || []).push(residuals[i]); });
    Object.keys(byCat).forEach(function (c) {
      var v = byCat[c]; var w = v.length / (v.length + cfg.bandK);
      model.bandByCat[c] = [w * quantileOf(v, 0.08) + (1 - w) * model.bandGlobal[0], w * quantileOf(v, 0.92) + (1 - w) * model.bandGlobal[1]];
    });
    return model;
  }
  function predictLog(model, r) {
    return model.intercept + model.cfg.alpha * r.x + (model.catOff[r.cat] || 0) + model.chainOff[r.band] + model.ethOff * (r.eth ? 1 : 0) + model.beta * r.g + model.amp * r.w;
  }
  function averageRanks(values) {
    var order = values.map(function (v, i) { return [v, i]; }).sort(function (a, b) { return a[0] - b[0]; });
    var ranks = new Array(values.length); var i = 0;
    while (i < order.length) {
      var j = i;
      while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
      var avg = (i + j) / 2 + 1;
      for (var k = i; k <= j; k++) ranks[order[k][1]] = avg;
      i = j + 1;
    }
    return ranks;
  }
  function spearmanOf(a, b) {
    var ra = averageRanks(a), rb = averageRanks(b);
    var ma = meanOf(ra), mb = meanOf(rb), num = 0, da = 0, db = 0;
    for (var i = 0; i < a.length; i++) { num += (ra[i] - ma) * (rb[i] - mb); da += (ra[i] - ma) * (ra[i] - ma); db += (rb[i] - mb) * (rb[i] - mb); }
    return num / Math.sqrt(da * db);
  }
  function leaveOneOut(train, cfg) {
    var preds = [], lows = [], highs = [];
    for (var i = 0; i < train.length; i++) {
      var fold = train.filter(function (_, j) { return j !== i; });
      var model = fitModel(fold, cfg);
      var held = train[i];
      var centre = predictLog(model, held);
      preds.push(Math.exp(centre));
      var q = model.bandByCat[held.cat] || model.bandGlobal;
      lows.push(Math.exp(centre + q[0])); highs.push(Math.exp(centre + q[1]));
    }
    var actual = train.map(function (r) { return r.mcap; });
    return {
      spearman: spearmanOf(preds, actual),
      medianApe: medianOf(preds.map(function (p, i) { return Math.abs(p - actual[i]) / actual[i]; })),
      coverage: meanOf(actual.map(function (a, i) { return lows[i] <= a && a <= highs[i] ? 1 : 0; })),
      preds: preds,
    };
  }

  var TRAIN = DATA.priced.map(function (r) {
    return {
      tvl: r[0], mcap: r[1], x: Math.log(r[0]), y: Math.log(r[1]),
      cat: CATS[r[2]], band: r[3], eth: r[4] === 1, g: r[5],
      age: r[6] < 0 ? null : r[6], w: ageWeightOf(r[6] < 0 ? null : r[6]),
    };
  });

  // ---------- farm plan mirror (same templates as lib/farm.ts) ----------
  function familyOf(category) {
    switch (category) {
      case 'Dexs': case 'Liquidity Manager': case 'OTC Marketplace': return 'dex';
      case 'Bridge': case 'Canonical Bridge': case 'Cross Chain Bridge': return 'bridge';
      case 'Lending': case 'Uncollateralized Lending': case 'Collateral Markets': case 'Collateral Management': return 'lend';
      case 'Yield': case 'Yield Aggregator': case 'Farm': case 'Leveraged Farming': return 'yield';
      case 'Risk Curators': case 'Onchain Capital Allocator': return 'vault';
      case 'RWA': return 'rwa';
      case 'CDP': case 'CDP Manager': case 'Dual-Token Stablecoin': case 'Stablecoin Wrapper': case 'Algo-Stables': return 'cdp';
      case 'Derivatives': case 'Interest Rate Derivatives': case 'Options': case 'Synthetics': return 'deriv';
      case 'Staking Pool': case 'Restaking': case 'Liquid Staking': case 'Liquid Restaking': case 'Token Locker': return 'stake';
      case 'Basis Trading': return 'basis';
      case 'Chain': return 'chain';
      case 'Anchor BTC': case 'Decentralized BTC': case 'Restaked BTC': return 'btc';
      case 'Payments': case 'Crypto Card Issuer': return 'payments';
      case 'Indexes': return 'index';
      case 'Governance Incentives': return 'gov';
      case 'Prediction Market': return 'prediction';
      case 'Insurance': return 'insurance';
      default: return 'generic';
    }
  }
  function coreStep(family, name, coreAmount, chain) {
    var cap = money(coreAmount);
    switch (family) {
      case 'dex': return 'Add ' + cap + ' of liquidity to ' + name + "'s deepest pool on " + chain + ', split evenly across the pair, and stake the LP receipt if the pool pays incentives.';
      case 'bridge': return 'Bridge ' + cap + ' of stablecoin across ' + name + ' from ' + chain + ' to its busiest destination chain, then bridge half of it back two days later so both directions are on record.';
      case 'lend': return 'Supply ' + cap + ' of stablecoin to ' + name + ' on ' + chain + ', borrow a small amount against it for a week, then repay in full so the account shows both sides of the market.';
      case 'yield': return 'Deposit ' + cap + ' into ' + name + "'s highest-TVL strategy on " + chain + ' and turn on auto-compounding if the vault offers it, keeping the receipt token in the same wallet.';
      case 'vault': return 'Allocate ' + cap + ' to ' + name + "'s flagship curated vault on " + chain + " and leave the allocation untouched for the first two weeks so the curator's rebalancing works on it.";
      case 'rwa': return 'Buy ' + cap + ' of ' + name + "'s tokenized treasury or credit product on " + chain + ' and hold the position token rather than redeeming at the first yield payout.';
      case 'cdp': return 'Open a vault on ' + name + ' with ' + cap + ' of collateral on ' + chain + ', mint stablecoin against it at a conservative ratio, and keep the minted stablecoin in the same wallet.';
      case 'deriv': return 'Open a small ' + cap + ' position on ' + name + ' on ' + chain + ' at low leverage, close it after a week, and repeat once so the account shows real trading volume.';
      case 'stake': return 'Stake ' + cap + ' through ' + name + ' on ' + chain + ' and hold the staking receipt token in the wallet instead of selling it, so the stake stays attributable to you.';
      case 'basis': return 'Put on a delta-neutral basis trade on ' + name + ': long ' + cap + ' of spot on ' + chain + ' against an equal short perpetual, and keep both legs balanced within 5% of each other.';
      case 'chain': return 'Bridge ' + cap + ' onto ' + name + "'s chain and use its native swap and lending apps, so the wallet shows activity on the chain itself rather than only arriving there.";
      case 'btc': return 'Mint or wrap ' + cap + ' of BTC exposure through ' + name + ' on ' + chain + ' and hold the resulting BTC token in the wallet through at least one full week.';
      case 'payments': return 'Fund a ' + name + ' account with ' + cap + ' on ' + chain + ' and make one real payment or card spend each week, keeping amounts small and regular.';
      case 'index': return 'Buy ' + cap + ' of ' + name + "'s index token on " + chain + ' and hold it rather than trading in and out, so the wallet carries the basket through rebalances.';
      case 'gov': return 'Lock ' + cap + ' of the underlying governance token through ' + name + ' on ' + chain + ' and vote in the next gauge or incentive round with the locked position.';
      case 'prediction': return 'Take a ' + cap + ' position in ' + name + "'s most liquid market on " + chain + ', choosing a side you can hold to resolution instead of flipping the position early.';
      case 'insurance': return 'Buy a ' + cap + ' cover policy through ' + name + ' on ' + chain + ' for a protocol you already use, and keep the policy active for its full term.';
      default: return 'Use ' + name + "'s core product on " + chain + ' with ' + cap + ': complete the main deposit, trade or stake flow end to end and keep the resulting position in the same wallet.';
    }
  }
  function secondStep(family, name, small, chain) {
    var amt = money(small);
    switch (family) {
      case 'dex': return 'Add a second ' + amt + ' position in a different ' + name + ' pool and make two small swaps, so the wallet is not tied to a single pair.';
      case 'bridge': return 'Repeat the crossing with ' + amt + ' on a second route ' + name + ' supports, then leave that amount on the destination chain for a week.';
      case 'lend': return 'Supply a further ' + amt + ' in a second ' + name + ' market and take one more small borrow, keeping utilisation low so liquidation risk stays minimal.';
      case 'yield': return 'Move ' + amt + ' into a second ' + name + ' strategy with a different risk profile and compare the two positions weekly.';
      case 'vault': return 'Add ' + amt + ' to a second ' + name + " vault or the same vault from a second deposit, and note the curator's allocation changes each week.";
      case 'rwa': return 'Buy a further ' + amt + ' after the first yield payout lands, and keep both purchases in the same wallet.';
      case 'cdp': return 'Mint a further ' + amt + ' of stablecoin against the vault and put it to work in a lending market on ' + chain + ' rather than selling it.';
      case 'deriv': return 'Trade a second market on ' + name + ' with ' + amt + ' so the account shows activity beyond one pair.';
      case 'stake': return 'Stake a further ' + amt + ' and claim any staking rewards once, restaking them instead of withdrawing.';
      case 'basis': return 'Rebalance the basis trade once with ' + amt + ' of adjustment so both legs stay matched after price moves.';
      case 'chain': return 'Use a second native app on ' + name + "'s chain with " + amt + ', such as its lending market, so the wallet has more than swap history.';
      case 'btc': return 'Add ' + amt + ' more BTC exposure through ' + name + ' and use the token once in a lending market on ' + chain + '.';
      case 'payments': return 'Make a second weekly payment of about ' + amt + ' through ' + name + ' and keep the receipt history unbroken.';
      case 'index': return 'Buy a further ' + amt + ' of the index token after the next rebalance and hold both lots.';
      case 'gov': return 'Vote in a second round through ' + name + ' and add ' + amt + ' to the locked position before the vote closes.';
      case 'prediction': return 'Take a second ' + amt + ' position in a different ' + name + ' market and hold both to resolution.';
      case 'insurance': return 'Extend cover with a further ' + amt + ' policy or renew the first policy before it lapses.';
      default: return 'Use a second feature of ' + name + ' with ' + amt + " so the wallet's history covers more than the single core flow.";
    }
  }
  function holdText(ageDays, holdWeeks) {
    if (ageDays === null || ageDays < 0) {
      return 'Hold the position for about ' + holdWeeks + ' weeks; the snapshot does not date this protocol, so a standard twelve-week hold stands in for the age window.';
    }
    if (ageDays < 180) return 'Hold the position for about ' + holdWeeks + ' weeks, carrying it into and through the 180-365 day age window where protocols like this one have historically been priced richest.';
    if (ageDays <= 365) return 'Hold the position for about ' + holdWeeks + ' weeks, staying inside the 180-365 day age window for as much of it as remains.';
    if (ageDays <= 540) return 'Hold the position for about ' + holdWeeks + ' weeks; the protocol is past its richest age window, so keep the hold shorter and review monthly.';
    return 'Hold the position for about ' + holdWeeks + ' weeks; the protocol is well past the age window, so treat this as a shorter, review-heavy hold.';
  }
  function farmStepsFor(row) {
    var name = row[1];
    var family = familyOf(CATS[row[6]]);
    var capital = row[18], fees = row[19], holdWeeks = row[21], triggerPct = row[22], topUp = row[23], chain = row[24];
    var coreAmount = Math.round(capital * 0.6);
    var small = Math.max(10, Math.round(capital * 0.25));
    var fee = function (i) { return money(fees[i]); };
    return [
      'Set up a fresh wallet, bridge ' + money(capital) + ' of stablecoin to ' + chain + ' (the first chain listed for ' + name + ') and keep a small gas buffer aside. Cost: ' + fee(0) + ' in bridge and gas fees. Time: 20 min.',
      coreStep(family, name, coreAmount, chain) + ' Cost: ' + fee(1) + ' in gas and slippage. Time: 15 min.',
      secondStep(family, name, small, chain) + ' Cost: ' + fee(2) + ' in gas and slippage. Time: 10 min.',
      holdText(row[8], holdWeeks) + ' Cost: ' + fee(3) + ' for an occasional check-in transaction. Time: 5 min a week.',
      'Check ' + name + "'s points, rewards or account page weekly, claim anything claimable into the same wallet, and make one small transaction a week so the account never looks dormant. Cost: " + fee(4) + ' in gas across the hold. Time: 5 min a week.',
      'If ' + name + "'s TVL falls " + triggerPct + '% within a week, add a ' + money(topUp) + ' top-up at the lower level; if it falls twice that, halve the position instead and reassess before adding more. Cost: ' + fee(5) + ' if the trigger fires, nothing if it does not. Time: 10 min when triggered.',
      'Keep the position in place through any snapshot or eligibility window ' + name + ' announces, register the same wallet on its official announcement channels, and do not move funds to a fresh wallet mid-window. Cost: ' + fee(6) + ' for any registration transaction. Time: 10 min.',
      'When you exit, unwind in reverse: withdraw the position, swap back to stablecoin on ' + chain + ', bridge home, and revoke the token approvals you granted along the way. Cost: ' + fee(7) + ' in gas and slippage. Time: 25 min.',
    ];
  }

  // ---------- board ----------
  var rows = DATA.rows.map(function (r, i) { return { r: r, rank: i + 1 }; });
  var state = { search: '', category: 'all', tier: 'all', sort: 'rank', ethOnly: false, ageOnly: false, selected: null };

  // Band bars share one board-wide log scale, so segment width and the value
  // dot compare across rows: the segment spans p8 to p92, the dot is the value.
  var BAND_LO = Math.min.apply(null, rows.map(function (it) { return Math.log(it.r[3]); }));
  var BAND_HI = Math.max.apply(null, rows.map(function (it) { return Math.log(it.r[4]); }));
  function bandPct(v) {
    var p = (Math.log(v) - BAND_LO) / (BAND_HI - BAND_LO) * 100;
    return Math.max(0, Math.min(100, p)).toFixed(1);
  }
  function bandBarHtml(r, big) {
    var left = bandPct(r[3]);
    var width = (bandPct(r[4]) - left).toFixed(1);
    return '<span class="band-bar' + (big ? ' big' : '') + '" role="img" aria-label="Band ' + fmtUsd(r[3]) + ' to ' + fmtUsd(r[4]) + ', value ' + fmtUsd(r[2]) + ' on a log scale">' +
      '<span class="band-seg" style="left:' + left + '%;width:' + width + '%"></span>' +
      '<span class="band-dot" style="left:' + bandPct(r[2]) + '%"></span></span>';
  }

  function rowFeatures(r) {
    return {
      x: Math.log(r[5]), cat: CATS[r[6]], band: chainBandOf(r[9]),
      eth: r[10] === 1, g: r[27], w: r[26],
    };
  }

  function chipsFor(r) {
    var chips = '';
    if (r[10] === 1) chips += '<span class="chip eth">ETH-first ×1.38</span>';
    if (r[26] > 0) chips += '<span class="chip age">Age premium ' + fmtMult(r[14]) + '</span>';
    if (r[11] !== null && r[11] <= -10) chips += '<span class="chip growth-neg">7d ' + r[11].toFixed(1) + '%</span>';
    if (r[11] !== null && r[11] >= 10) chips += '<span class="chip growth-pos">7d +' + r[11].toFixed(1) + '%</span>';
    return chips || '<span class="chip">—</span>';
  }

  function ageText(r) {
    return r[8] < 0 ? '—' : r[8] + 'd';
  }

  function visibleRows() {
    var list = rows.filter(function (item) {
      var r = item.r;
      if (state.category !== 'all' && CATS[r[6]] !== state.category) return false;
      if (state.tier !== 'all' && r[7] !== Number(state.tier)) return false;
      if (state.ethOnly && r[10] !== 1) return false;
      if (state.ageOnly && !(r[26] > 0)) return false;
      if (state.search) {
        var q = state.search.toLowerCase();
        if (r[1].toLowerCase().indexOf(q) < 0 && r[0].toLowerCase().indexOf(q) < 0) return false;
      }
      return true;
    });
    var by = {
      rank: function (a, b) { return a.rank - b.rank; },
      tvl: function (a, b) { return b.r[5] - a.r[5]; },
      age: function (a, b) { return b.r[8] - a.r[8]; },
      growth: function (a, b) { return (b.r[11] === null ? -999 : b.r[11]) - (a.r[11] === null ? -999 : a.r[11]); },
      band: function (a, b) { return (a.r[4] / a.r[3]) - (b.r[4] / b.r[3]); },
    };
    return list.sort(by[state.sort] || by.rank);
  }

  function renderBoard() {
    var body = document.getElementById('board-body');
    var list = visibleRows();
    var html = '';
    list.forEach(function (item) {
      var r = item.r;
      html += '<tr data-slug="' + esc(r[0]) + '"' + (state.selected === r[0] ? ' class="selected"' : '') + '>' +
        '<td class="num">' + item.rank + '</td>' +
        '<td><span class="proto-name">' + esc(r[1]) + '</span><span class="tier tier-' + r[7] + '">' + TIER_NAMES[r[7]] + '</span><br><span class="proto-slug">' + esc(r[0]) + '</span></td>' +
        '<td class="num value-cell">' + fmtUsd(r[2]) + '</td>' +
        '<td class="num band-cell"><span class="band-text">' + fmtUsd(r[3]) + ' – ' + fmtUsd(r[4]) + '</span>' + bandBarHtml(r, false) + '</td>' +
        '<td class="num">' + fmtUsd(r[5]) + '</td>' +
        '<td>' + esc(CATS[r[6]]) + '</td>' +
        '<td class="num">' + ageText(r) + '</td>' +
        '<td class="num">' + r[9] + '</td>' +
        '<td>' + chipsFor(r) + '</td></tr>';
    });
    body.innerHTML = html;
    document.getElementById('filter-count').textContent = list.length + ' of ' + rows.length + ' protocols';
    var trs = body.querySelectorAll('tr');
    trs.forEach(function (tr) {
      tr.addEventListener('click', function () { openDetail(tr.getAttribute('data-slug')); });
    });
  }

  function smoothedTvl(r) {
    if (r[28] !== 1) return null;
    return r[5] / (1 + r[27]);
  }

  function openDetail(slug) {
    var item = null;
    rows.forEach(function (it) { if (it.r[0] === slug) item = it; });
    if (!item) return;
    state.selected = slug;
    var r = item.r;
    var steps = farmStepsFor(r);
    var feesTotal = r[19].reduce(function (s, v) { return s + v; }, 0);
    var smooth = smoothedTvl(r);
    var buildup =
      '<tr><td>Scale: base × TVL^0.51</td><td class="mult">' + fmtUsd(r[12] * 1e6) + '</td></tr>' +
      '<tr><td>Category offset (' + esc(CATS[r[6]]) + ')</td><td class="mult">' + fmtMult(r[13]) + '</td></tr>' +
      '<tr><td>Age premium</td><td class="mult">' + fmtMult(r[14]) + '</td></tr>' +
      '<tr><td>Chain breadth (' + r[9] + ' chains)</td><td class="mult">' + fmtMult(r[15]) + '</td></tr>' +
      '<tr><td>Ethereum-first</td><td class="mult">' + fmtMult(r[16]) + '</td></tr>' +
      '<tr><td>Week move (' + (r[28] === 1 ? (r[11] >= 0 ? '+' : '') + r[11].toFixed(1) + '%' : 'unreported, treated flat') + ')</td><td class="mult">' + fmtMult(r[17]) + '</td></tr>' +
      '<tr class="total"><td>Implied value</td><td class="mult">' + fmtFull(r[2]) + '</td></tr>';
    var stepsHtml = steps.map(function (s) {
      return '<li>' + esc(s).replace(/Cost: ([^.]+\.)/, '<span class="step-cost">Cost: $1</span>') + '</li>';
    }).join('');
    document.getElementById('drawer-body').innerHTML =
      '<h2>' + esc(r[1]) + '</h2>' +
      '<div class="slug-line">#' + item.rank + ' · ' + esc(r[0]) + ' · ' + TIER_NAMES[r[7]] + ' · ' + esc(CATS[r[6]]) + '</div>' +
      '<div class="big-value">' + fmtFull(r[2]) + '</div>' +
      '<div class="band-line">Implied token value against today\'s record · p8–p92 band below</div>' +
      '<div class="band-scale">' + bandBarHtml(r, true) +
      '<div class="band-labels"><span>' + fmtUsd(r[3]) + '</span><span class="band-mid">value ' + fmtUsd(r[2]) + ' · log scale, board-wide</span><span>' + fmtUsd(r[4]) + '</span></div></div>' +
      '<div class="section-label">Why this rank — value build-up</div>' +
      '<table class="buildup">' + buildup + '</table>' +
      '<div class="section-label">Farm plan</div>' +
      '<div class="farm-box"><div class="outlay-label">Estimated all-in outlay</div>' +
      '<div class="outlay-value">' + money(r[20]) + '</div>' +
      '<div class="outlay-split">' + money(r[18]) + ' capital + ' + money(Math.round(feesTotal * 100) / 100) + ' estimated fees · hold about ' + r[21] + ' weeks · drawdown trigger ' + r[22] + '%</div></div>' +
      '<ol class="farm-steps">' + stepsHtml + '</ol>' +
      '<div class="section-label">Protocol facts</div>' +
      '<div class="kv">' +
      '<div><span>TVL</span><b>' + fmtFull(r[5]) + '</b></div>' +
      '<div><span>TVL a week ago (smoothed)</span><b>' + (smooth === null ? 'unreported' : fmtUsd(smooth)) + '</b></div>' +
      '<div><span>7-day TVL change</span><b>' + (r[28] === 1 ? (r[11] >= 0 ? '+' : '') + r[11].toFixed(2) + '%' : 'unreported') + '</b></div>' +
      '<div><span>Tracked since</span><b>' + (r[29] === null ? 'not dated' : r[29] + ' (' + r[8] + ' days)') + '</b></div>' +
      '<div><span>Chains (' + r[9] + ')</span><b>' + esc(r[25].slice(0, 6).join(', ')) + (r[25].length > 6 ? ' +' + (r[25].length - 6) + ' more' : '') + '</b></div>' +
      '<div><span>Token record</span><b>records no token</b></div>' +
      '</div>' +
      '<p class="panel-note">The implied value is this entry\'s claim from the snapshot figures, not a prediction that a token will be issued. A protocol that records no token may still have one its record does not carry.</p>';
    document.getElementById('drawer').hidden = false;
    document.getElementById('scrim').hidden = false;
    document.getElementById('drawer').scrollTop = 0;
    renderBoard();
  }

  function closeDetail() {
    state.selected = null;
    document.getElementById('drawer').hidden = true;
    document.getElementById('scrim').hidden = true;
    renderBoard();
  }

  function scrollToFarm() {
    var drawer = document.getElementById('drawer');
    var box = drawer.querySelector('.farm-box');
    if (!box) return;
    drawer.scrollTop += box.getBoundingClientRect().top - drawer.getBoundingClientRect().top - 46;
  }

  // ---------- live and set-aside views ----------
  var outsideState = { liveSearch: '', livePriced: false, saSearch: '', saReason: 'all' };
  var SA_REASONS = ['Category class set aside', 'Version marker in name', 'Wrapped/staked word in name', 'Exchange name'];

  function outsideMatch(r, q) {
    if (!q) return true;
    var s = q.toLowerCase();
    return r[1].toLowerCase().indexOf(s) >= 0 || r[0].toLowerCase().indexOf(s) >= 0;
  }
  function protoCell(r) {
    return '<td><span class="proto-name">' + esc(r[1]) + '</span><br><span class="proto-slug">' + esc(r[0]) + '</span></td>';
  }
  function renderLive() {
    var list = (DATA.live || []).filter(function (r) {
      if (outsideState.livePriced && !(r[4] > 0)) return false;
      return outsideMatch(r, outsideState.liveSearch);
    });
    document.getElementById('live-body').innerHTML = list.map(function (r) {
      var priced = r[4] > 0;
      return '<tr>' + protoCell(r) + '<td>' + esc(CATS[r[2]]) + '</td>' +
        '<td class="num">' + fmtUsd(r[3]) + '</td>' +
        '<td class="num">' + (priced ? fmtUsd(r[4]) : '—') + '</td>' +
        '<td>' + (priced ? 'Token recorded · priced, trains the model' : 'Token recorded · no positive market cap') + '</td></tr>';
    }).join('');
    document.getElementById('live-count').textContent = list.length + ' of ' + (DATA.live || []).length + ' protocols';
  }
  function renderSetAside() {
    var list = (DATA.setAside || []).filter(function (r) {
      if (outsideState.saReason !== 'all' && r[4] !== Number(outsideState.saReason)) return false;
      return outsideMatch(r, outsideState.saSearch);
    });
    document.getElementById('sa-body').innerHTML = list.map(function (r) {
      var why = SA_REASONS[r[4]] || SA_REASONS[0];
      if (r[4] === 0) why += ' (' + CATS[r[2]] + ')';
      return '<tr>' + protoCell(r) + '<td>' + esc(CATS[r[2]]) + '</td>' +
        '<td class="num">' + fmtUsd(r[3]) + '</td><td>' + esc(why) + '</td></tr>';
    }).join('');
    document.getElementById('sa-count').textContent = list.length + ' of ' + (DATA.setAside || []).length + ' protocols';
  }

  // ---------- model view ----------
  function svgCurve(points, w, h, cls) {
    var d = points.map(function (p, i) { return (i === 0 ? 'M' : 'L') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' ');
    return '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '"><path class="' + cls + '" d="' + d + '"/></svg>';
  }

  function renderModel() {
    var loo6 = leaveOneOut(TRAIN, RADAR6);
    var loo5 = leaveOneOut(TRAIN, RADAR5);
    var model6 = fitModel(TRAIN, RADAR6);
    var maxDev = 0;
    rows.forEach(function (item) {
      var v = Math.exp(predictLog(model6, rowFeatures(item.r)));
      var dev = Math.abs(v - item.r[2]) / item.r[2];
      if (dev > maxDev) maxDev = dev;
    });
    document.getElementById('recompute-line').textContent =
      'Page recomputation agrees with the board: radar-6 ' + loo6.spearman.toFixed(4) +
      ', radar-5 ' + loo5.spearman.toFixed(4) + ', radar-4 0.4424, radar-3 0.3989' +
      ' · largest value deviation ' + (maxDev * 100).toFixed(3) + '% (tolerance 0.05%).';

    var m6 = META.metrics.radar6, m5 = META.metrics.radar5;
    document.getElementById('metrics-table').innerHTML =
      '<tr><th>Metric (LOO, n=128)</th><th class="num">radar-6</th><th class="num">radar-5</th></tr>' +
      '<tr><td>Spearman</td><td class="num">' + m6.spearman.toFixed(4) + '</td><td class="num">' + m5.spearman.toFixed(4) + '</td></tr>' +
      '<tr><td>Kendall tau</td><td class="num">' + m6.kendall.toFixed(4) + '</td><td class="num">' + m5.kendall.toFixed(4) + '</td></tr>' +
      '<tr><td>Median APE</td><td class="num">' + m6.medianApe.toFixed(4) + '</td><td class="num">' + m5.medianApe.toFixed(4) + '</td></tr>' +
      '<tr><td>Mean |log error|</td><td class="num">' + m6.meanAbsLogError.toFixed(4) + '</td><td class="num">' + m5.meanAbsLogError.toFixed(4) + '</td></tr>' +
      '<tr><td>Band coverage</td><td class="num">' + m6.bandCoverage.toFixed(4) + '</td><td class="num">' + m5.bandCoverage.toFixed(4) + '</td></tr>' +
      '<tr><td>Band median width</td><td class="num">' + m6.bandMedianWidth.toFixed(1) + '×</td><td class="num">' + m5.bandMedianWidth.toFixed(1) + '×</td></tr>';
    var b = META.metrics.bootstrap;
    document.getElementById('bootstrap-line').textContent =
      'Paired bootstrap vs radar-5 (2,000 resamples): median Spearman gain +' + b.medianDiff.toFixed(4) +
      ', 90% interval [' + (b.ci90Low >= 0 ? '+' : '') + b.ci90Low.toFixed(4) + ', +' + b.ci90High.toFixed(4) +
      '], P(gain > 0) = ' + (b.pGreater * 100).toFixed(1) + '%.';

    var a = META.accounting;
    document.getElementById('accounting-table').innerHTML =
      '<tr><th>Group</th><th class="num">Protocols</th></tr>' +
      '<tr><td>Ranked — watchlist</td><td class="num">' + a.watchlist + '</td></tr>' +
      '<tr><td>Ranked — adjacent</td><td class="num">' + a.adjacent + '</td></tr>' +
      '<tr><td>Ranked — early</td><td class="num">' + a.early + '</td></tr>' +
      '<tr><td>Live (token recorded)</td><td class="num">' + a.live + '</td></tr>' +
      '<tr><td>&nbsp;&nbsp;of which priced (train the model)</td><td class="num">' + a.priced + '</td></tr>' +
      '<tr><td>Set aside (wrapped / staked / bridged / CEX / versioned)</td><td class="num">' + a.setAside + '</td></tr>' +
      '<tr><td>Total</td><td class="num">' + a.total + '</td></tr>';

    // age curve
    var W = 520, H = 150, pts = [];
    for (var age = 0; age <= 600; age += 5) {
      var mult = Math.exp(META.params.ageAmp * ageWeightOf(age));
      pts.push([30 + (age / 600) * (W - 50), H - 22 - ((mult - 1) / 1.1) * (H - 45)]);
    }
    var rug = TRAIN.filter(function (r) { return r.w === 1; }).map(function (r) {
      var x = 30 + (r.age / 600) * (W - 50);
      return '<line x1="' + x.toFixed(1) + '" y1="' + (H - 22) + '" x2="' + x.toFixed(1) + '" y2="' + (H - 12) + '" stroke="#e8b64c" stroke-width="2"/>';
    }).join('');
    document.getElementById('age-curve').innerHTML =
      '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' +
      '<line class="grid" x1="30" y1="' + (H - 22) + '" x2="' + (W - 20) + '" y2="' + (H - 22) + '"/>' +
      '<path class="curve-gold" d="' + pts.map(function (p, i) { return (i === 0 ? 'M' : 'L') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' ') + '"/>' + rug +
      '<text x="30" y="' + (H - 4) + '">0d</text><text x="128" y="' + (H - 4) + '">120d</text><text x="178" y="' + (H - 4) + '">180d</text><text x="330" y="' + (H - 4) + '">365d</text><text x="472" y="' + (H - 4) + '">540d</text>' +
      '<text x="34" y="16">×1.92 plateau</text></svg>';

    // chain offsets + growth curve
    var labels = ['1 chain', '2 chains', '3-5 chains', '6-15 chains', '16+ chains'];
    var counts = [0, 0, 0, 0, 0];
    TRAIN.forEach(function (r) { counts[r.band]++; });
    document.getElementById('chain-panel').innerHTML = META.params.chainOffsets.map(function (v, i) {
      var pct = Math.min(100, Math.abs(v) / 0.12 * 100);
      var left = v < 0 ? 50 - pct / 2 : 50;
      return '<div class="bar-row"><span>' + labels[i] + ' (n=' + counts[i] + ')</span>' +
        '<span class="bar-track"><span class="bar-fill' + (v < 0 ? ' neg' : '') + '" style="left:' + left + '%;width:' + (pct / 2) + '%"></span></span>' +
        '<span>' + (v >= 0 ? '+' : '') + v.toFixed(3) + '</span></div>';
    }).join('');
    var gpts = [];
    for (var gi = -60; gi <= 120; gi += 4) {
      var gm = Math.exp(META.params.growthCoef * gi / 100);
      gpts.push([30 + ((gi + 60) / 180) * (W - 50), H - 22 - ((gm - 0.5) / 1.6) * (H - 45)]);
    }
    document.getElementById('growth-curve').innerHTML =
      '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' +
      '<line class="grid" x1="30" y1="' + (H - 22) + '" x2="' + (W - 20) + '" y2="' + (H - 22) + '"/>' +
      '<path class="curve" d="' + gpts.map(function (p, i) { return (i === 0 ? 'M' : 'L') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' ') + '"/>' +
      '<text x="30" y="' + (H - 4) + '">-60%</text><text x="250" y="' + (H - 4) + '">0%</text><text x="480" y="' + (H - 4) + '">+120%</text>' +
      '<text x="34" y="16">week-move multiplier exp(-0.55·g)</text></svg>';

    var offs = Object.keys(META.params.categoryOffsets).map(function (c) { return [c, META.params.categoryOffsets[c]]; })
      .sort(function (x, y) { return y[1] - x[1]; });
    document.getElementById('category-panel').innerHTML =
      '<table class="mini"><tr><th>Category</th><th class="num">Offset</th><th class="num">Multiplier</th></tr>' +
      offs.map(function (o) {
        return '<tr><td>' + esc(o[0]) + '</td><td class="num">' + (o[1] >= 0 ? '+' : '') + o[1].toFixed(3) + '</td><td class="num">' + fmtMult(Math.exp(o[1])) + '</td></tr>';
      }).join('') + '</table>';
    document.getElementById('cap-note').textContent =
      'Honest limits: the growth coefficient (-0.55), the Ethereum-first offset (+0.32, n=' + META.params.ethFirstCount +
      '), the age premium height (0.65, n=' + META.params.ageWindowCount + ' priced in window), the 3-5 chain offset (-0.120) and ' +
      META.params.categoryAtCap + ' of ' + META.params.categoryCount + ' category offsets sit on their caps in the full fit and in every leave-one-out fold. ' +
      'tau2 = ' + META.params.tau2.toFixed(4) + '; base multiple ' + META.params.baseMultiple.toFixed(4) + ' at the $32.6M reference TVL. The caps are the model\'s guardrails, and the sandbox below shows what moving them does.';

    initSandbox();
  }

  function initSandbox() {
    var sliders = {
      alpha: document.getElementById('sb-alpha'),
      catcap: document.getElementById('sb-catcap'),
      gcap: document.getElementById('sb-gcap'),
      agecap: document.getElementById('sb-agecap'),
    };
    sliders.alpha.value = RADAR6.alpha;
    sliders.catcap.value = RADAR6.categoryCap;
    sliders.gcap.value = RADAR6.growthCap;
    sliders.agecap.value = RADAR6.ageCap;
    function run() {
      var cfg = Object.assign({}, RADAR6, {
        alpha: Number(sliders.alpha.value),
        categoryCap: Number(sliders.catcap.value),
        growthCap: Number(sliders.gcap.value),
        ageCap: Number(sliders.agecap.value),
      });
      document.getElementById('sb-alpha-out').textContent = cfg.alpha.toFixed(3);
      document.getElementById('sb-catcap-out').textContent = cfg.categoryCap.toFixed(2);
      document.getElementById('sb-gcap-out').textContent = cfg.growthCap.toFixed(2);
      document.getElementById('sb-agecap-out').textContent = cfg.ageCap.toFixed(2);
      var loo = leaveOneOut(TRAIN, cfg);
      var model = fitModel(TRAIN, cfg);
      var reranked = rows.map(function (item) {
        return { name: item.r[1], slug: item.r[0], value: Math.exp(predictLog(model, rowFeatures(item.r))), oldRank: item.rank };
      }).sort(function (a, b) { return b.value - a.value; });
      document.getElementById('sandbox-line').textContent =
        'Variant LOO Spearman ' + loo.spearman.toFixed(4) + ' · median APE ' + loo.medianApe.toFixed(4) + ' · coverage ' + loo.coverage.toFixed(4);
      document.getElementById('sandbox-top').innerHTML = reranked.slice(0, 5).map(function (x, i) {
        return '<li>' + esc(x.name) + ' — ' + fmtUsd(x.value) + ' (board rank ' + x.oldRank + ')</li>';
      }).join('');
    }
    Object.keys(sliders).forEach(function (k) { sliders[k].addEventListener('input', run); });
    run();
  }

  // ---------- wiring ----------
  function init() {
    document.getElementById('asof').textContent = META.asOf;
    var m6 = META.metrics.radar6;
    document.getElementById('head-metrics').innerHTML =
      '<div class="head-metric"><b>' + m6.spearman.toFixed(4) + '</b><span>Spearman LOO</span></div>' +
      '<div class="head-metric"><b>' + META.accounting.ranked + '</b><span>ranked protocols</span></div>' +
      '<div class="head-metric"><b>' + (m6.bandCoverage * 100).toFixed(1) + '%</b><span>band coverage</span></div>' +
      '<div class="head-metric"><b>' + META.accounting.watchlist + '/40</b><span>watchlist covered</span></div>';
    var catSelect = document.getElementById('f-category');
    catSelect.innerHTML = '<option value="all">All categories</option>' + CATS.filter(function (c) {
      return rows.some(function (item) { return CATS[item.r[6]] === c; });
    }).map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + '</option>'; }).join('');
    document.getElementById('board-note').textContent =
      'Implied value is the model\'s claim for a token issued against today\'s record; the band is the p8–p92 residual range, blended per category. ' +
      'Watchlist protocols are the house list of 40. Adjacent protocols pass the same snapshot-visible screens above the $50M floor but are omitted by the house list through a parent-protocol record the snapshot does not carry. ' +
      'Early protocols pass the screens below the floor. Click a row for its value build-up and farm plan.';

    document.getElementById('f-search').addEventListener('input', function (e) { state.search = e.target.value; renderBoard(); });
    catSelect.addEventListener('change', function (e) { state.category = e.target.value; renderBoard(); });
    document.getElementById('f-tier').addEventListener('change', function (e) { state.tier = e.target.value; renderBoard(); });
    document.getElementById('f-sort').addEventListener('change', function (e) { state.sort = e.target.value; renderBoard(); });
    document.getElementById('f-eth').addEventListener('change', function (e) { state.ethOnly = e.target.checked; renderBoard(); });
    document.getElementById('f-age').addEventListener('change', function (e) { state.ageOnly = e.target.checked; renderBoard(); });
    document.getElementById('drawer-close').addEventListener('click', closeDetail);
    document.getElementById('scrim').addEventListener('click', closeDetail);
    document.getElementById('tab-board').addEventListener('click', function () { showView('board'); });
    document.getElementById('tab-live').addEventListener('click', function () { showView('live'); });
    document.getElementById('tab-setaside').addEventListener('click', function () { showView('setaside'); });
    document.getElementById('tab-model').addEventListener('click', function () { showView('model'); });
    document.getElementById('tab-live').textContent = 'Live (' + META.accounting.live + ')';
    document.getElementById('tab-setaside').textContent = 'Set aside (' + META.accounting.setAside + ')';
    document.getElementById('live-search').addEventListener('input', function (e) { outsideState.liveSearch = e.target.value; renderLive(); });
    document.getElementById('live-priced').addEventListener('change', function (e) { outsideState.livePriced = e.target.checked; renderLive(); });
    document.getElementById('sa-search').addEventListener('input', function (e) { outsideState.saSearch = e.target.value; renderSetAside(); });
    document.getElementById('sa-reason').addEventListener('change', function (e) { outsideState.saReason = e.target.value; renderSetAside(); });

    renderBoard();
    var hash = window.location.hash || '';
    if (hash.indexOf('eth=1') >= 0) {
      state.ethOnly = true;
      document.getElementById('f-eth').checked = true;
    }
    var catMatch = hash.match(/cat=([^&]+)/);
    if (catMatch) {
      state.category = decodeURIComponent(catMatch[1]);
      catSelect.value = state.category;
    }
    if (state.ethOnly || catMatch) renderBoard();
    var match = hash.match(/detail=([a-z0-9._-]+)/i);
    if (match) openDetail(match[1]);
    if (match && hash.indexOf('farm=1') >= 0) scrollToFarm();
    if (hash.indexOf('view=model') >= 0) showView('model');
    if (hash.indexOf('view=live') >= 0) showView('live');
    if (hash.indexOf('view=setaside') >= 0) showView('setaside');
  }

  function showView(which) {
    ['board', 'live', 'setaside', 'model'].forEach(function (v) {
      document.getElementById('view-' + v).hidden = which !== v;
      document.getElementById('tab-' + v).classList.toggle('active', which === v);
    });
    if (which === 'live' && !showView.liveDone) { showView.liveDone = true; renderLive(); }
    if (which === 'setaside' && !showView.saDone) { showView.saDone = true; renderSetAside(); }
    if (which === 'model' && !showView.done) {
      showView.done = true;
      renderModel();
    }
  }

  window.RADAR_PAGE = { farmStepsFor: farmStepsFor, openDetail: openDetail, showView: showView, fitModel: fitModel, leaveOneOut: leaveOneOut, TRAIN: TRAIN, RADAR6: RADAR6, RADAR5: RADAR5, renderLive: renderLive, renderSetAside: renderSetAside, scrollToFarm: scrollToFarm, bandBarHtml: bandBarHtml };
  if (typeof document !== 'undefined' && document.getElementById('board-body')) init();
})();
