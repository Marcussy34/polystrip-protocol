# PolyStrip protocol deep dive

The detail behind the [README](../README.md). The full spec, with every formula, contract and test plan, is [PRD.md](./specs/PRD.md).

## 0. Worked example: why the $1.00 floor is locked

Prediction market traders trap massive amounts of dead cash in logically linked positions.

Take an illustrative bet on Polymarket's daily ETH ladder (example prices): you believe ETH will finish between `$1,600` and `$1,800`. To express that view on the deep `"Ethereum above ___"` markets, you buy:
- **`1 YES`** on `"ETH > $1,600"` for `$0.60`
- **`1 NO`** on `"ETH > $1,800"` for `$0.55`
- **Total upfront cost:** `$1.15`

Because `ETH > $1,800` logically implies `ETH > $1,600` (`A ⇒ B`), the state `(A = YES, B = NO)` is impossible. That means **at least `$1.00` of your `$1.15` is mathematically guaranteed to pay back** across every valid binary outcome:
- ETH ends at `$1,400` → `NO(>$1,800)` pays **`$1.00`**
- ETH ends at `$1,700` → both legs pay **`$2.00`** (`$1.00` floor + `$1.00` range upside)
- ETH ends at `$2,000` → `YES(>$1,600)` pays **`$1.00`**

Today, that guaranteed `$1.00` sits locked inside Polymarket's CTF contract until expiry. Existing approaches fail to unlock it cleanly:
1. **Polymarket `NegRiskAdapter`** only nets inside admin-predeclared single-event bracket lists; it cannot link arbitrary pairs or unlock existing positions.
2. **Price-based prediction lending (e.g., Gondor / Morpho)** lends against volatile interim market prices (~50% LTV / 2x) and **liquidates traders on interim price wicks**, even when the final payout floor is intact.
3. **Smart contracts alone cannot read English rules:** Polymarket V1 stores resolution criteria as plain-English `ancillaryData` on `UmaCtfAdapter` rather than structured onchain fields, so contracts cannot verify `A ⇒ B` without offchain intelligence.

## 1. Cash Stripping Math (`PolyStripVault` + `TranchedCreditVault`)
When a trader deposits `1 YES(B) + 1 NO(A)` for an `ACTIVE` edge into `PolyStripVault.strip()`:
- **`pFloor` (internal senior claim):** Bought atomically by `TranchedCreditVault` at a deterministic maturity discount:
  $$\text{advance} = \text{par} \cdot \left(1 - r_{\text{annual}} \cdot \frac{\Delta t}{\text{YEAR}}\right) - \text{fee}$$
- **`pSpread` (ERC-20 with `ERC20Permit`):** Minted to the trader. Pays `max(0, realizedPayout - $1.00)` at settlement (`$1.00` when `B = YES` and `A = NO`, `$0` otherwise) with **zero margin calls and zero liquidations**.

### Why Strip Instead of Buying Just One Leg? (`$100` Bet Example)
| Strategy (with `$100`) | Effective Cost / Share | Shares Bought | Payout if ETH = `$1,700` | Payout if ETH = `$1,400` | Payout if ETH = `$2,000` |
| --- | --- | --- | --- | --- | --- |
| **Only `YES > $1,600`** | `$0.60` | 167 | `$167` (1.67x) | `$0` | `$167` |
| **Only `NO > $1,800`** | `$0.55` | 182 | `$182` (1.82x) | `$182` | `$0` |
| **Both (no PolyStrip)** | `$1.15` | 87 | `$174` (1.74x) | `$87` | `$87` |
| **PolyStrip (`pSpread`)** | **`$0.16`** | **625** | **`$625` (6.25x)** | `$0` | `$0` |

## 2. Continuous Settlement & Junior-First Waterfall (`TranchedCreditVault`)
- `TranchedCreditVault` splits liquidity into **Senior `sPolyUSDC`** (`85–90%`, passive savers) and **Junior `jPolyUSDC`** (`10–15%`, first-loss buffer), both 12-decimal ERC-4626 vaults (`_decimalsOffset() = 6` for inflation-attack defense).
- `PolyStripVault.settleEdge()` handles all **9 continuous `{0, 0.5, 1} × {0, 0.5, 1}`** Polymarket payout combinations. If an anomalous `[1, 1]` 50/50 split causes a leg shortfall (e.g., `$0.50` realized instead of `$1.00`), **`jPolyUSDC` absorbs the deficit first** while **`sPolyUSDC` stays 100% whole**.
- `LegacyCtfAdapter` virtualizes per-edge share accounting so Polymarket CTF's global `redeemPositions` burn never corrupts accounting when multiple edges share a leg.

## 3. Adversarial AI Agent Economy (`agents/polystrip-agents`)
1. **Discovery Agent:** Reads real onchain `UmaCtfAdapter.questions(questionId)` `ancillaryData`, proposes `A ⇒ B` edges with a `$5 USDC.e` bond into a mandatory **`$0`-cap warmup window** (`300s`), and activates clean edges with an EIP-712 `ClobQuote` once warmup passes.
2. **Adversarial Hunter Agent:** Continuously audits proposed edges and onchain clarification bulletins (`UmaCtfAdapter.getUpdates`). Its deterministic **9-class rule-trap auditor** (`DATE_MISMATCH`, `DIRECTION`, `SOURCE_MISMATCH`, `COMPARATOR_MISMATCH`, `TOUCH_VS_CLOSE`, `TIME_OR_CANDLE_MISMATCH`, `CANCEL_ASYMMETRY`, `ASSET_MISMATCH`, `CLARIFICATION_DRIFT`) builds a consistent counterexample witness JSON, submits `challengeEdge()`, settles via `FastChallengeArbitrator` (or `UmaOov3Arbitrator` in production), **kills the trap before `$1` of saver capital enters**, and collects the `$5` slashed bond.
3. **Exit Solver Agent (`IntentUnwindRouter`):** Because Polymarket's `CTFExchange` is `onlyOperator`, contracts cannot dump unwrapped shares directly onto the CLOB. Instead, traders sign a **gasless EIP-712 `UnwindIntent` + `ERC20Permit`** (wrapped in `try/catch` to block permit frontrunning DoS). The Exit Solver pays gas, supplies `$1.00` par + net profit in `USDC.e` onchain, unwraps the ERC-1155 shares atomically, and offloads them offchain.
4. **Settlement Keeper:** Calls `settleEdge()` once both legs resolve on CTF, repaying the credit vault and unlocking `claimSpread()` for `pSpread` holders.

## 4. Uniswap v4 `UtilizationFeeHook` (`sPolyUSDC / USDC.e` Secondary Exit Pool)
Even when vault utilization approaches 100% ahead of a major event, `sPolyUSDC` savers can exit immediately on Polygon's live Uniswap v4 `PoolManager` (`0x6736...`). `UtilizationFeeHook` reads `TranchedCreditVault.utilization()` inside `beforeSwap` and returns `fee | LPFeeLibrary.OVERRIDE_FEE_FLAG`:
- **`0% – 50%` utilization:** `0.05%` (`500` pips)
- **`50% – 85%` utilization:** linear ramp to `1.00%` (`10_000` pips)
- **`85% – 100%` utilization:** steep ramp to `5.00%` (`50_000` pips cap), protecting LPs from toxic runs during liquidity crunches.
