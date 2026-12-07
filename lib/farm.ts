// Farm plan generator: eight concrete steps per ranked protocol.
//
// Every step states a dollar cost and a time. Step 2 is the category's core
// action (add liquidity on a DEX, move a stablecoin across a bridge, buy cover,
// lock and vote, and so on). Capital varies by tier and rank between $25 and
// $150. The hold in step 4 follows the age-premium window, step 6 carries a
// drawdown trigger sized from the protocol's seven-day move, and step 8 ends
// with exactly one instruction to revoke approvals. The dashboard ships the
// same templates and the per-row parameters computed here, so the page's farm
// plan and board.json agree word for word.

import type { Features, ProtocolRow, Tier } from './model.ts';

export interface FarmParams {
  capital: number;
  fees: number[];
  outlay: number;
  holdWeeks: number;
  triggerPct: number;
  topUp: number;
  homeChain: string;
  coreAmount: number;
}

const CHAIN_GAS: Record<string, number> = {
  Ethereum: 4.5,
  Bitcoin: 3,
  Arbitrum: 0.6,
  Base: 0.4,
  Optimism: 0.5,
  Polygon: 0.2,
  Solana: 0.05,
  Binance: 0.3,
  Avalanche: 0.5,
  Tron: 0.8,
  Sui: 0.1,
  Linea: 0.4,
  Mantle: 0.3,
  Sonic: 0.2,
  Berachain: 0.3,
  Hyperliquid: 0.5,
  'Hyperliquid L1': 0.5,
  Monad: 0.3,
  Plasma: 0.3,
};

function gasOf(chain: string): number {
  return CHAIN_GAS[chain] ?? 1.2;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function money(v: number): string {
  return Number.isInteger(v) ? '$' + String(v) : '$' + v.toFixed(2);
}

export function farmParams(p: ProtocolRow, f: Features, tier: Tier, rank: number): FarmParams {
  const base = tier === 'watchlist' ? 120 : tier === 'adjacent' ? 95 : 55;
  const capital = Math.max(25, Math.min(150, Math.round((base + ((rank * 7) % 21) - 10) / 5) * 5));
  const homeChain = p.chains.length > 0 ? p.chains[0] : 'Ethereum';
  const gas = gasOf(homeChain);
  const coreAmount = Math.round(capital * 0.6);
  const units = [1.2, 1.6, 1.0, 0.15, 0.5, 0.9, 0.25, 1.4];
  const fees = units.map((u, i) => {
    let fee = gas * u;
    if (i === 1) fee += coreAmount * 0.003;
    if (i === 7) fee += capital * 0.003;
    return Math.max(0.02, round2(fee));
  });
  const outlay = round2(capital + fees.reduce((s, v) => s + v, 0));
  let holdDays: number;
  if (f.ageDays === null) holdDays = 84;
  else if (f.ageDays < 365) holdDays = Math.max(45, Math.min(240, 395 - f.ageDays));
  else if (f.ageDays <= 540) holdDays = 60;
  else holdDays = 45;
  const holdWeeks = Math.max(4, Math.round(holdDays / 7));
  const triggerPct = f.growthReported
    ? Math.max(8, Math.min(25, Math.round(Math.abs((p.change_7d as number) * 1.2))))
    : 15;
  const topUp = Math.max(10, Math.round(capital * 0.2));
  return { capital, fees, outlay, holdWeeks, triggerPct, topUp, homeChain, coreAmount };
}

type Family =
  | 'dex'
  | 'bridge'
  | 'lend'
  | 'yield'
  | 'vault'
  | 'rwa'
  | 'cdp'
  | 'deriv'
  | 'stake'
  | 'basis'
  | 'chain'
  | 'btc'
  | 'payments'
  | 'index'
  | 'gov'
  | 'prediction'
  | 'insurance'
  | 'generic';

export function familyOf(category: string): Family {
  switch (category) {
    case 'Dexs':
    case 'Liquidity Manager':
    case 'OTC Marketplace':
      return 'dex';
    case 'Bridge':
    case 'Canonical Bridge':
    case 'Cross Chain Bridge':
      return 'bridge';
    case 'Lending':
    case 'Uncollateralized Lending':
    case 'Collateral Markets':
    case 'Collateral Management':
      return 'lend';
    case 'Yield':
    case 'Yield Aggregator':
    case 'Farm':
    case 'Leveraged Farming':
      return 'yield';
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
      return 'vault';
    case 'RWA':
      return 'rwa';
    case 'CDP':
    case 'CDP Manager':
    case 'Dual-Token Stablecoin':
    case 'Stablecoin Wrapper':
    case 'Algo-Stables':
      return 'cdp';
    case 'Derivatives':
    case 'Interest Rate Derivatives':
    case 'Options':
    case 'Synthetics':
      return 'deriv';
    case 'Staking Pool':
    case 'Restaking':
    case 'Liquid Staking':
    case 'Liquid Restaking':
    case 'Token Locker':
      return 'stake';
    case 'Basis Trading':
      return 'basis';
    case 'Chain':
      return 'chain';
    case 'Anchor BTC':
    case 'Decentralized BTC':
    case 'Restaked BTC':
      return 'btc';
    case 'Payments':
    case 'Crypto Card Issuer':
      return 'payments';
    case 'Indexes':
      return 'index';
    case 'Governance Incentives':
      return 'gov';
    case 'Prediction Market':
      return 'prediction';
    case 'Insurance':
      return 'insurance';
    default:
      return 'generic';
  }
}

function coreStep(family: Family, name: string, fp: FarmParams): string {
  const cap = money(fp.coreAmount);
  const chain = fp.homeChain;
  switch (family) {
    case 'dex':
      return `Add ${cap} of liquidity to ${name}'s deepest pool on ${chain}, split evenly across the pair, and stake the LP receipt if the pool pays incentives.`;
    case 'bridge':
      return `Bridge ${cap} of stablecoin across ${name} from ${chain} to its busiest destination chain, then bridge half of it back two days later so both directions are on record.`;
    case 'lend':
      return `Supply ${cap} of stablecoin to ${name} on ${chain}, borrow a small amount against it for a week, then repay in full so the account shows both sides of the market.`;
    case 'yield':
      return `Deposit ${cap} into ${name}'s highest-TVL strategy on ${chain} and turn on auto-compounding if the vault offers it, keeping the receipt token in the same wallet.`;
    case 'vault':
      return `Allocate ${cap} to ${name}'s flagship curated vault on ${chain} and leave the allocation untouched for the first two weeks so the curator's rebalancing works on it.`;
    case 'rwa':
      return `Buy ${cap} of ${name}'s tokenized treasury or credit product on ${chain} and hold the position token rather than redeeming at the first yield payout.`;
    case 'cdp':
      return `Open a vault on ${name} with ${cap} of collateral on ${chain}, mint stablecoin against it at a conservative ratio, and keep the minted stablecoin in the same wallet.`;
    case 'deriv':
      return `Open a small ${cap} position on ${name} on ${chain} at low leverage, close it after a week, and repeat once so the account shows real trading volume.`;
    case 'stake':
      return `Stake ${cap} through ${name} on ${chain} and hold the staking receipt token in the wallet instead of selling it, so the stake stays attributable to you.`;
    case 'basis':
      return `Put on a delta-neutral basis trade on ${name}: long ${cap} of spot on ${chain} against an equal short perpetual, and keep both legs balanced within 5% of each other.`;
    case 'chain':
      return `Bridge ${cap} onto ${name}'s chain and use its native swap and lending apps, so the wallet shows activity on the chain itself rather than only arriving there.`;
    case 'btc':
      return `Mint or wrap ${cap} of BTC exposure through ${name} on ${chain} and hold the resulting BTC token in the wallet through at least one full week.`;
    case 'payments':
      return `Fund a ${name} account with ${cap} on ${chain} and make one real payment or card spend each week, keeping amounts small and regular.`;
    case 'index':
      return `Buy ${cap} of ${name}'s index token on ${chain} and hold it rather than trading in and out, so the wallet carries the basket through rebalances.`;
    case 'gov':
      return `Lock ${cap} of the underlying governance token through ${name} on ${chain} and vote in the next gauge or incentive round with the locked position.`;
    case 'prediction':
      return `Take a ${cap} position in ${name}'s most liquid market on ${chain}, choosing a side you can hold to resolution instead of flipping the position early.`;
    case 'insurance':
      return `Buy a ${cap} cover policy through ${name} on ${chain} for a protocol you already use, and keep the policy active for its full term.`;
    default:
      return `Use ${name}'s core product on ${chain} with ${cap}: complete the main deposit, trade or stake flow end to end and keep the resulting position in the same wallet.`;
  }
}

function secondStep(family: Family, name: string, fp: FarmParams): string {
  const small = money(Math.max(10, Math.round(fp.capital * 0.25)));
  switch (family) {
    case 'dex':
      return `Add a second ${small} position in a different ${name} pool and make two small swaps, so the wallet is not tied to a single pair.`;
    case 'bridge':
      return `Repeat the crossing with ${small} on a second route ${name} supports, then leave that amount on the destination chain for a week.`;
    case 'lend':
      return `Supply a further ${small} in a second ${name} market and take one more small borrow, keeping utilisation low so liquidation risk stays minimal.`;
    case 'yield':
      return `Move ${small} into a second ${name} strategy with a different risk profile and compare the two positions weekly.`;
    case 'vault':
      return `Add ${small} to a second ${name} vault or the same vault from a second deposit, and note the curator's allocation changes each week.`;
    case 'rwa':
      return `Buy a further ${small} after the first yield payout lands, and keep both purchases in the same wallet.`;
    case 'cdp':
      return `Mint a further ${small} of stablecoin against the vault and put it to work in a lending market on ${fp.homeChain} rather than selling it.`;
    case 'deriv':
      return `Trade a second market on ${name} with ${small} so the account shows activity beyond one pair.`;
    case 'stake':
      return `Stake a further ${small} and claim any staking rewards once, restaking them instead of withdrawing.`;
    case 'basis':
      return `Rebalance the basis trade once with ${small} of adjustment so both legs stay matched after price moves.`;
    case 'chain':
      return `Use a second native app on ${name}'s chain with ${small}, such as its lending market, so the wallet has more than swap history.`;
    case 'btc':
      return `Add ${small} more BTC exposure through ${name} and use the token once in a lending market on ${fp.homeChain}.`;
    case 'payments':
      return `Make a second weekly payment of about ${small} through ${name} and keep the receipt history unbroken.`;
    case 'index':
      return `Buy a further ${small} of the index token after the next rebalance and hold both lots.`;
    case 'gov':
      return `Vote in a second round through ${name} and add ${small} to the locked position before the vote closes.`;
    case 'prediction':
      return `Take a second ${small} position in a different ${name} market and hold both to resolution.`;
    case 'insurance':
      return `Extend cover with a further ${small} policy or renew the first policy before it lapses.`;
    default:
      return `Use a second feature of ${name} with ${small} so the wallet's history covers more than the single core flow.`;
  }
}

function holdText(f: Features, fp: FarmParams): string {
  const weeks = fp.holdWeeks;
  if (f.ageDays === null) {
    return `Hold the position for about ${weeks} weeks; the snapshot does not date this protocol, so a standard twelve-week hold stands in for the age window.`;
  }
  if (f.ageDays < 180) {
    return `Hold the position for about ${weeks} weeks, carrying it into and through the 180-365 day age window where protocols like this one have historically been priced richest.`;
  }
  if (f.ageDays <= 365) {
    return `Hold the position for about ${weeks} weeks, staying inside the 180-365 day age window for as much of it as remains.`;
  }
  if (f.ageDays <= 540) {
    return `Hold the position for about ${weeks} weeks; the protocol is past its richest age window, so keep the hold shorter and review monthly.`;
  }
  return `Hold the position for about ${weeks} weeks; the protocol is well past the age window, so treat this as a shorter, review-heavy hold.`;
}

export function farmSteps(p: ProtocolRow, f: Features, fp: FarmParams): string[] {
  const name = p.name;
  const family = familyOf(f.category);
  const fee = (i: number): string => money(fp.fees[i]);
  const steps: string[] = [];
  steps.push(
    `Set up a fresh wallet, bridge ${money(fp.capital)} of stablecoin to ${fp.homeChain} (the first chain listed for ${name}) and keep a small gas buffer aside. Cost: ${fee(0)} in bridge and gas fees. Time: 20 min.`,
  );
  steps.push(`${coreStep(family, name, fp)} Cost: ${fee(1)} in gas and slippage. Time: 15 min.`);
  steps.push(`${secondStep(family, name, fp)} Cost: ${fee(2)} in gas and slippage. Time: 10 min.`);
  steps.push(`${holdText(f, fp)} Cost: ${fee(3)} for an occasional check-in transaction. Time: 5 min a week.`);
  steps.push(
    `Check ${name}'s points, rewards or account page weekly, claim anything claimable into the same wallet, and make one small transaction a week so the account never looks dormant. Cost: ${fee(4)} in gas across the hold. Time: 5 min a week.`,
  );
  steps.push(
    `If ${name}'s TVL falls ${fp.triggerPct}% within a week, add a ${money(fp.topUp)} top-up at the lower level; if it falls twice that, halve the position instead and reassess before adding more. Cost: ${fee(5)} if the trigger fires, nothing if it does not. Time: 10 min when triggered.`,
  );
  steps.push(
    `Keep the position in place through any snapshot or eligibility window ${name} announces, register the same wallet on its official announcement channels, and do not move funds to a fresh wallet mid-window. Cost: ${fee(6)} for any registration transaction. Time: 10 min.`,
  );
  steps.push(
    `When you exit, unwind in reverse: withdraw the position, swap back to stablecoin on ${fp.homeChain}, bridge home, and revoke the token approvals you granted along the way. Cost: ${fee(7)} in gas and slippage. Time: 25 min.`,
  );
  return steps;
}
