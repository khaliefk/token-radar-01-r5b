# Token Launch Radar — radar-6

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/khaliefk/token-radar-01-r5b/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/khaliefk/token-radar-01-r5b/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

Entry for the make.fun bounty [Build the best token launch radar](https://make.fun/c/token-radar-01).
The board ranks 198 pre-token protocols from the sealed snapshot by an implied
token value, shows the build-up behind every rank, and gives each protocol an
eight-step farm plan with costs and times.

## Results (leave-one-out on the 128 priced protocols)

| Metric | radar-6 | radar-5 (previous entry) |
| --- | ---: | ---: |
| Spearman | 0.5231 | 0.4884 |
| Kendall tau | 0.3716 | 0.3408 |
| Median APE | 0.8200 | 0.8324 |
| Mean \|log error\| | 1.5177 | 1.5326 |
| Band coverage (p8–p92) | 0.7813 | 0.7813 |
| Band median width | 84.0× | 84.9× |

Paired bootstrap against radar-5 (2,000 resamples, seed 20261208): median
Spearman gain +0.0343, 90% interval [+0.0069, +0.0635], P(gain > 0) = 98.2%.
The dashboard page refits both models from the priced protocols in its own
data and agrees with the board to within 0.007% on every value.

Accounting: 758 protocols = 198 ranked (40 watchlist + 20 adjacent + 138
early) + 416 live (128 priced) + 144 set aside. Every watchlist protocol is
ranked; no ranked protocol records a token.

## The model

log value = intercept + 0.51·ln(TVL) + category offset + chain-band offset
+ Ethereum-first offset − 0.55·g + 0.65·w(age), where g is the seven-day TVL
change clamped to [−60, +120] percent (unreported counts as flat and is
flagged), and w(age) is a trapezoid over ln(age+30): 0 under 120 days, 1
between 180 and 365 days, 0 past 540 days.

Fitting is six passes of median backfitting on the 128 protocols whose token
already trades with a positive market cap:

- Category offsets: empirical-Bayes shrunk means of winsorised (±1.7) partial
  residuals. tau2 by method of moments (0.5133 in the full fit); shrinkage
  uses the winsorised residual variance, a conservative choice for
  one-protocol categories. Cap ±0.20.
- Chain-band offsets (1, 2, 3–5, 6–15, 16+ chains): same EB machinery, cap
  0.12. The 3–5 band fits −0.120; the other bands sit within ±0.015.
- Ethereum-first offset: median residual gap for protocols whose first listed
  chain is Ethereum, shrunk n/(n+5), cap 0.32 (×1.38, n=62).
- Growth coefficient: OLS slope of partial residuals on g, shrunk 0.7, cap
  0.55. It fits −0.55: in this snapshot most priced TVL fell during the week
  while market caps held, so prices look through the dip to last week's TVL.
- Age premium: median partial residual inside the full-weight window, shrunk
  n/(n+2), cap 0.65.
- Uncertainty band: residual p8–p92, blended per category with weight
  n/(n+6).

Base multiple 0.2572 at the $32.6M reference TVL (median priced TVL).

### Honest limits

Several fitted parameters sit on their caps in the full fit and in every
leave-one-out fold: the growth coefficient (−0.55), the Ethereum-first offset
(+0.32), the age premium height (0.65), the 3–5 chain offset (−0.120), and
24 of 34 category offsets. The age premium height rests on the 7 priced
protocols inside its full-weight window. The caps are guardrails chosen by
leave-one-out score, and the dashboard's sandbox lets a reader move them and
watch the ranking and score change.

## The board

- **Watchlist (40):** the house list — above the $50M floor, records no
  token, not a wrapped, staked or bridged product.
- **Adjacent (20):** above the floor and passes every snapshot-visible
  screen, but the house list omits them through a parent-protocol record the
  snapshot does not carry.
- **Early (138):** passes the same screens below the floor.
- **Set aside (144):** pre-token protocols in wrapped, staked, bridged, CEX
  or versioned classes. **Live (416):** already record a token.

Say a protocol *records* no token, never that it has none: DefiLlama's record
is not proof. An implied value is this entry's claim for a token issued
against today's record, not a prediction that one will be issued.

The dashboard carries Live and Set aside tabs listing all 416 live and 144
set-aside protocols with the reason each sits outside the board. Every band
on the board and in the detail drawer carries a log-scale bar: the segment
spans p8 to p92 on one board-wide scale and the dot marks the value inside
it. The detail drawer fits the full eight-step farm plan, outlay box
included, in one screen.

## Farm plans

Eight steps per protocol. Step 2 is the category's core action (add liquidity
on a DEX, move a stablecoin across a bridge, buy cover, lock and vote, take a
prediction-market position, and so on). Every step states a dollar cost and a
time; capital runs $25–$150 by tier and rank; the hold follows the
age-premium window; step 6 carries a drawdown trigger sized from the
protocol's seven-day move; step 8 ends with a single instruction to revoke
approvals. The detail view totals capital plus estimated fees as the
estimated all-in outlay.

## Run it

Node 22.18 or later, standard library only:

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```

Writes `out/board.json`, `out/data.js`, `out/dashboard/`, `out/screenshots/`
and `out/dossier.json`. Two runs write the same bytes.

## Layout

- `main.ts` — entrypoint: fit, rank, emit board, data and dossier.
- `lib/model.ts` — radar-6 model, leave-one-out harness, paired bootstrap.
- `lib/farm.ts` — farm plan generator.
- `dashboard/` — board, Live and Set aside tabs, detail drawer and model
  view; refits the model in the page and checks itself against the board.
- `vendor/makefun-board.ts` — the kit's dossier library, byte-identical.
- `screenshots/`: board, detail, filtered and live views at 1440×900.

## License

MIT. See [LICENSE](LICENSE).
