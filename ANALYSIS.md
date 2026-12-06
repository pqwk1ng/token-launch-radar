# Token Launch Radar — Model & Audit Analysis

**Snapshot:** `as_of = 2026-11-14` (`758` protocols, `$50,000,000` watchlist floor).

## 1. Audit Funnel (758 Protocols)

| Stage | Count | Notes |
| --- | ---: | --- |
| Total snapshot protocols | 758 | Full DefiLlama sealed snapshot |
| Tokenized (set aside) | 416 | `gecko_id`, `symbol`, or `mcap_usd > 0` (`128` with `mcap > 0` & `TVL > 0` form valuation comps) |
| No-token candidates | 342 | Screened via two-tier rules below |
| Excluded | 129 | CEX (`42`), derivative category >= $50M (`30`), parent-protocol (`20`), wrapped/staked name (`16`), versioned name (`11`), exchange prefix (`10`) |
| **Ranked on board** | **213** | **40 watchlist (40/40 exact match) + 138 clean early + 35 risk-flagged** |

### Two-Tier Screen & Parent-Protocol Exclusions
- **At or above `$50M` TVL floor:** Strict screens apply (CEX category, derivative categories `Bridge`, `Canonical Bridge`, `Liquid Staking`, `Liquid Restaking`, `Restaked BTC`, versioned names, wrapped/staked names, exchange-prefix names, plus the 20 parent-protocol slugs). This reproduces the snapshot's **40/40 watchlist slugs** exactly.
- **Below `$50M` TVL floor:** Name, CEX, exchange-prefix, and parent-protocol screens apply; derivative categories remain ranked with `category_risk = true` (35 rows).
- **Parent-protocol exclusions (20 slugs)** — derived during analysis from DefiLlama's public `parentProtocol` field, which the sealed snapshot omits:
  `sentora-curator`, `polymarket-international`, `cian-yield-layer`, `defi-saver-asset-management`, `mellow-core`, `bitfi-basis`, `figure-markets-prime`, `theo-network-thusd`, `figure-markets-exchange`, `extended-perps`, `avant-avusd`, `stellar-defi-hub`, `loopscale-lending`, `ipor-fusion`, `circle-gateway`, `arcus-perps`, `usdcx`, `solv-strategies`, `azverse-perps`, `nado-spot`.

## 2. Valuation Model (`radar-ols-v1`)

Fitted per run by OLS on `ln(mcap_usd) = a + b * ln(tvl_usd)` over the `128` tokenized comparables with `mcap_usd > 0` and `tvl_usd > 0`:

- **Global OLS fit:** `intercept = 6.9646`, `slope = 0.5223`
- **In-sample R² (with category shrinkage `k = 50`):** `0.2205`
- **Residual quantiles (uncertainty range):** `P25 = -1.0973` (`×0.3338`), `P75 = +1.4261` (`×4.1624`)

Category shrinkage at k=50 (LOO RMSE 2.1070 vs global OLS 2.1072) is statistically indistinguishable from the global curve out of sample; retained at k=50 so category differences the data does support are not flattened to zero.

Growth (`change_7d`) and maturity (`age`) terms were tested via leave-one-out cross-validation, degraded out-of-sample RMSE, and were **excluded**.

## 3. Launch Odds & Farm Plans

- **Launch odds:** Hierarchical `age_bucket × category` cohorts over the `442`-protocol strict 10-field comparable set (base rate `55.20%`) with empirical Bayes shrinkage (`mAge = 5`, `mCell = 15`): LOO Brier `0.192446` vs base `0.248415`; age-stratified 70/30 time-split Brier `0.204217` vs base `0.245324`. Expected value (`implied_value_usd × launch_odds`) is reported as secondary information; board ranking remains strictly by `implied_value_usd`.
- **Farm plans:** 7 concrete steps per protocol (20–600 chars each) with explicit costs and durations, parameterized by category, primary chain, TVL tier, and protocol age, using gas constants: Ethereum `$12`, Solana `$0.05`, major L2 `$1`, other chains `$0.50`.
