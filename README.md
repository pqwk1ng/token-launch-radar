# Token Launch Radar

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
