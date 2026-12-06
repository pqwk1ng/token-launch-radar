# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/pqwk1ng/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/pqwk1ng/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Pre-token DeFi protocol valuation radar and deterministic farm-plan generator for `token-radar-01`.

## Overview

- **Audit Funnel:** Screens all 758 protocols in the sealed DefiLlama snapshot (`as_of = 2026-11-14`), separating 416 tokenized protocols and ranking 213 pre-token candidates (40/40 watchlist + 138 clean early + 35 risk-flagged).
- **Valuation (`radar-ols-v1`):** Per-run OLS fit of `ln(mcap)` on `ln(TVL)` over 128 tokenized comparables with category shrinkage (`k = 50`) and P25/P75 residual-quantile uncertainty bands.
- **Launch Odds:** Hierarchical `age_bucket × category` empirical Bayes cohorts (`mAge = 5`, `mCell = 15`), with expected value (`implied × odds`) shown as secondary information.
- **Farm Plans:** 7 concrete, costed, time-bounded steps per protocol.
- **Offline Dashboard:** Hand-written HTML/CSS/JS with zero network requests and client-side formula parity verification.

## Usage

```bash
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=f1g9e4se&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
