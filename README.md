# PolyStrip

> **Full Technical Specification:** See [PRD.md](./PRD.md) for the complete protocol design, Polygon Mainnet contract addresses, Polymarket CTF plumbing, economic math, and agent market game theory. See [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md) for the active **fork-only (`anvil --chain-id 31337`, pinned to Polygon block `98,393,649`) + Uniswap v4 `UtilizationFeeHook`** build plan.

## One-Liner

**Pendle for Polymarket, policed by AI agents:** strip the guaranteed cash floor out of logically linked prediction bets to unlock up to 22x capital efficiency with zero liquidation risk.

## The Problem We Are Solving

Prediction market traders trap massive amounts of dead cash in logically linked positions.

Take a simple real-world bet on Polymarket's live daily ETH ladder: you think ETH (trading near `$1,520`) will finish between `$1,600` and `$1,800`. To express that view on the deep `"Ethereum above ___"` markets, you buy two shares:

- `YES` on `"ETH > $1,600"` for `$0.60`
- `NO` on `"ETH > $1,800"` for `$0.55`

Your total upfront cost is **`$1.15`**. Here is the hidden waste: ETH cannot finish above `$1,800` without also finishing above `$1,600`. That means **at least `$1.00` of your `$1.15` is mathematically guaranteed to pay back** no matter where ETH lands:

- If ETH ends at `$1,400`, `NO(>$1,800)` pays `$1.00`.
- If ETH ends at `$1,700`, both shares pay `$1.00` (`$2.00` total).
- If ETH ends at `$2,000`, `YES(>$1,600)` pays `$1.00`.

Today, that guaranteed `$1.00` floor sits locked and useless inside Polymarket until expiry. Recent research by Hongjian Shi and Daojing Zhai (`arXiv:2610.23517`, October 2026) analyzed 745,000 Polymarket contracts and uncovered **1.9 million logical relationships** across 255,000+ contracts, leaving **491,939 combinatorial arbitrage windows** open largely because relation discovery and locked collateral are too expensive.

Existing solutions fail to solve this general problem:

1. **Polymarket's `NegRiskAdapter` only nets inside one event:** It unlocks collateral only inside small, admin-predeclared single-event lists (such as mutually exclusive `$100` range brackets), and a multi-bracket range crosses one spread per bracket. On the daily ETH markets we measured, the cumulative `"Ethereum above ___"` ladder was `1.4x` deeper in total and `5.8x` more traded than the bracket event, with tighter spreads on far strikes. It also unlocks cash for people who already hold two linked legs, which no bracket does.
2. **Existing prediction-market lending apps liquidate traders:** Live Polygon lending protocols (such as Gondor on Morpho) lend against volatile market prices rather than mathematical payoff floors. They cap users at roughly 50% LTV (2x leverage) and **liquidate positions on sudden price wicks**, even when the final payout floor is intact.
3. **Smart contracts alone cannot connect markets:** Onchain, Polymarket does not store structured fields like `asset`, `strike`, or `expiry`. Every V1 market is just a hash of plain-English resolution rules (`ancillaryData`). A contract cannot read English prose to verify whether Market A logically implies Market B, and human admins cannot hand-curate 1.9 million pairs.

## The Solution

**PolyStrip** is a permissionless cash-stripping protocol deployed directly on **Polygon Mainnet** on top of real Polymarket V1 ERC-1155 tokens (`USDC.e` collateral), curated and policed by a live two-sided economy of autonomous AI agents. Zero integration or permission from Polymarket is needed.

### 1. Permissionless Cash Stripping (`PolyStripVault` + `TranchedCreditVault`)
When a trader deposits a verified linked pair (`1 YES(B) + 1 NO(A)` where `A => B`), the vault splits it into two claims:

- **`pFloor` (Guaranteed `$1.00` Floor Claim):** Senior zero-coupon claim redeemed at `$1.00` from Polymarket's own locked payout at settlement, held internally by our credit vault.
- **`pSpread` (Pure Upside Token):** ERC-20 junior claim that pays `$1.00` if `B` resolves `YES` and `A` resolves `NO` (the target range hits), and `$0` otherwise.

A **Tranched Credit Vault** (`85% to 90%` passive Senior `sPolyUSDC` savers with a `10% to 15%` idle `USDC.e` withdrawal buffer, plus `10% to 15%` Junior `jPolyUSDC` Curator stake) buys `pFloor` atomically inside `strip()` at a deterministic maturity discount (for example, `$0.99`).

- **For traders:** Your net cash outlay drops from `$1.15` to **`$0.16`** on the illustrative pair, up to **`22x` capital efficiency** on wide ranges, with **zero margin calls and zero liquidations**.
- **For passive USDC savers:** You deposit `USDC.e` for `sPolyUSDC` to earn safe, fixed-maturity yield backed by Polymarket's locked escrow, with instant idle-buffer withdrawals and the `jPolyUSDC` Junior Tranche absorbing rare 50/50 split anomalies first. Even if vault utilization hits 100% before a major event, a standalone **`sPolyUSDC / USDC.e` Uniswap v4 pool** on Polygon (paired with a dynamic utilization fee hook) gives savers an instant secondary exit without waiting for Polymarket resolution.

#### Why Strip Instead of Buying Just One Leg? (`$100` Bet Example)
Without PolyStrip, buying both legs (`$1.15`) actually gives worse upside than buying the single best leg. With PolyStrip, selling away the guaranteed `$1.00` floor lets you stop paying for outcomes you do not believe in (`< $1,600` and `> $1,800`) and concentrate 100% of your `$100` purely into the `$1,600 to $1,800` slice:

| Strategy (with `$100`) | Effective Cost / Share | Shares Bought | Payout if ETH = `$1,700` | Payout if ETH = `$1,400` | Payout if ETH = `$2,000` |
| --- | --- | --- | --- | --- | --- |
| **Only `YES > $1,600`** | `$0.60` | 167 | **`$167`** (1.67x) | `$0` | `$167` |
| **Only `NO > $1,800`** | `$0.55` | 182 | **`$182`** (1.82x) | `$182` | `$0` |
| **Both (no PolyStrip)** | `$1.15` | 87 | **`$174`** (1.74x) | `$87` | `$87` |
| **PolyStrip (`pSpread`)** | **`$0.16`** | **625** | **`$625` (6.25x)** | `$0` | `$0` |

Just like a Wall Street options spread, this works for any logically linked pair where Polymarket never lists the exact "in-between" market (for example: *"Team makes the Finals, but loses the Championship"* or *"Candidate wins the Primary, but loses the General"*).

### 2. The Adversarial AI Agent Economy (Why Agents Are Essential)
Because Polymarket V1 resolution rules are written in plain English, PolyStrip replaces centralized human admins with three competing autonomous agents backed by a pluggable `IRuleArbitrator` (`UmaOov3Arbitrator` with Polygon's `$500 USDC.e` minimum bond for production vaults, and `FastChallengeArbitrator` with `$5 USDC.e` bonds and a `$50` cap for our live Mainnet demo sandbox):

- **Discovery Curator Agents (AI):** Continuously scan live Polymarket V1 rulebooks directly from onchain `UmaCtfAdapter` `ancillaryData`, find valid `A => B` links, stake a fixed Proposal Bond per edge, and earn protocol fees on every dollar stripped.
- **Adversarial Hunter Agents (AI):** Every newly proposed edge enters a mandatory warmup window with a `$0` borrow cap before a single dollar of saver capital can touch it. Independent Hunter Agents inspect the exact English fine print to expose hidden traps: for example, mismatched close dates (two different daily ladders), touch versus close wording, mismatched price sources, or asymmetric 50/50 cancellation rules. When a Hunter submits a counterexample during warmup and wins the ex-ante rule dispute, the edge is killed and the Hunter wins the proposer's bond immediately.
- **Exit Solver Agents (Algorithmic Bots):** Because Polymarket's orderbook restricts matching to approved operators, cash-poor `pSpread` holders cannot run an onchain flash-loan exit directly. Instead, traders sign a one-click gasless sell intent (`IntentUnwind`). Competing Solver Agents supply `$1.00` onchain, unwrap the raw Polymarket shares, pay the trader their net profit atomically (accounting for Polymarket's live fee formula: `0%` maker, or `shares * feeRate * p * (1 - p)` taker), and offload the shares on Polymarket's orderbook.

## What Live Demo We Show

Our 3-minute video and local demo run on a **pinned Polygon Mainnet Anvil Fork (`anvil --chain-id 31337`, block `98,393,649`)** interacting directly with Polygon's real Polymarket V1 CTF (`0x4D97...`), real `UmaCtfAdapter` (`0x6507...`), real UMA `OptimisticOracleV3` (`0x5953...`), and real Uniswap v4 `PoolManager` (`0x6736...`):

1. **Beat 1: Adversarial Rule-Trap Slashing**
   A careless Discovery Agent proposes a real Polymarket V1 pair with a date mismatch in its onchain `ancillaryData` (`"ETH > $1,800 on Dec 5"` paired with `"ETH > $1,600 on Dec 4"`). During the `$0`-cap warmup window, our Hunter Agent dissects both onchain rule strings, submits a structured counterexample witness, settles the dispute via `FastChallengeArbitrator`, kills the edge, and wins the `$5 USDC.e` bond before a single dollar of saver capital enters.
2. **Beat 2: Strip, Gasless Unwind, Settlement & Uniswap v4 Dynamic-Fee Exit**
   A clean verified pair (`"ETH > $1,800 on Dec 4"` `=>` `"ETH > $1,600 on Dec 4"`) clears warmup. A trader strips `10` real Polymarket ERC-1155 shares inside `PolyStripVault`, receives the advance immediately, and holds the pure `pSpread` range upside. Our Exit Solver Agent fills a gasless EIP-712 `IntentUnwind` + `ERC20Permit` order for `4` shares, then we resolve both legs on the fork, run the Settlement Keeper (`settleEdge()`), and claim `pSpread` payouts (`claimSpread()`). Meanwhile, `sPolyUSDC` savers can exit immediately through our Uniswap v4 `sPolyUSDC / USDC.e` pool powered by `UtilizationFeeHook`.
3. **Beat 3: Counterfactual Flash-Crash & 50/50 Split Stress Tests**
   Verified via Foundry fork tests on block `98,393,649`: a 45% interim price crash liquidates a 2x Gondor/Morpho-style loan (`MockLendingVault`) while PolyStrip's `pSpread` survives untouched; and an asymmetric `[1, 1]` 50/50 split resolution proves `jPolyUSDC` absorbs the `$0.50` deficit while Senior `sPolyUSDC` stays 100% whole.

## Reproducible Build & Test Setup

```bash
# Install Solidity dependencies & build
cd contracts
forge install foundry-rs/forge-std OpenZeppelin/openzeppelin-contracts@v5.7.0 Uniswap/v4-core Uniswap/v4-periphery --no-git
forge build

# Run unit, fork (block 98,393,649), and invariant suites
forge test --match-path "test/unit/*"
POLYGON_ARCHIVE_RPC=https://polygon.drpc.org forge test --match-path "test/fork/*"
forge test --match-path "test/invariant/*"

# Install JS workspace & run 19-case offline agent rule-audit eval suite
cd ..
pnpm install
pnpm -r build
pnpm --filter @polystrip/agents eval
```

### Local Polygon Fork Demo (`anvil --chain-id 31337`)

```bash
# Terminal 1: start pinned Polygon fork (Ctrl-C persists anvil-state.json)
./scripts/fork-start.sh

# Terminal 2: clear EIP-7702 code on Anvil keys, deploy contracts + Uniswap v4 pool, seed $35/$15
./scripts/deploy-fork.sh

# Terminal 2: run the full 9-step agent + trader + settlement demo end-to-end
./scripts/demo-run.sh
```

> **Note on Anvil default keys:** On Polygon Mainnet, Anvil's default test accounts carry live EIP-7702 sweeper-bot delegation code that rejects ERC-1155 `onERC1155BatchReceived` callbacks. `scripts/deploy-fork.sh` clears their code via `anvil_setCode <addr> 0x`, which persists in `anvil-state.json`.

## Test Suite & Gas Benchmarks (`forge snapshot`)

| Suite | Result | Highlights |
| --- | --- | --- |
| **Unit (`PolyStripCoreUnitTest`)** | **7 / 7 PASS** | 17 golden pricing vectors, 70/20/10 split, Junior→Senior waterfall, inflation defense, pause exits, 257-run strip+recombine fuzz, early-repaid sweep/recombine/claim accounting |
| **Polygon Fork Recipes (`ForkRecipesTest`)** | **6 / 6 PASS** | Real Polygon CTF split, asymmetric `[1,1]`, global redeem burn, dust, wrong-oracle revert, real OOv3 `$500` dispute |
| **Polygon Fork E2E (`PolyStripForkTest`)** | **7 / 7 PASS** | All 9 payout matrix states, global redeem virtualization, 50/50 split solvency, warmup MEV block, real OOv3 arbitration, 45% flash crash vs 2x loan, gasless `IntentUnwind` |
| **Uniswap v4 Hook (`UtilizationFeeHookForkTest`)** | **1 / 1 PASS** | `HOOK-1`: monotonic fee scaling (`0.05% → 1.00% → 5.00%`) + live `sPolyUSDC → USDC.e` swaps on Polygon `PoolManager` (`564,673` gas) |
| **Invariants (`PolyStripInvariantTest`)** | **5 / 5 PASS** | 256 runs × 16,384 calls (`65,536` calls): `INV-1`, `INV-4`, `INV-5`, `invariant_VaultCashSolvency`, and ghost-counter liveness |
| **Agent Rule-Audit Eval (`@polystrip/agents`)** | **19 / 19 PASS** | Deterministic 9-class trap detection, single-candle witness consistency, clause-specific quotes |

Snapshot highlights (full output in [`contracts/.gas-snapshot`](./contracts/.gas-snapshot)):
- `UtilizationFeeHookForkTest::test_HookFeeTracksUtilization()` — `564,673` gas
- `PolyStripForkTest::test_WarmupBlocksMevDrain()` — `858,482` gas
- `PolyStripForkTest::test_FillUnwind_TraderHasNoGas()` — `2,305,060` gas (full setup + split + strip + permit + solver unwind)
- `PolyStripForkTest::test_AsymmetricFiftyFiftySplitSolvency()` — `2,433,119` gas
- `PolyStripForkTest::test_FlashCrashZeroLiquidationVsMorpho2x()` — `2,741,652` gas
- `PolyStripCoreUnitTest::testFuzz_StripRecombineNeverProfits` — `257` runs, median `1,616,502` gas

## Uniswap v4 Integration (`Build with Uniswap`)

- **Dynamic-fee hook:** [`contracts/src/hooks/UtilizationFeeHook.sol`](./contracts/src/hooks/UtilizationFeeHook.sol) (lines `23–78`: piecewise-linear utilization fee curve `0.05% → 1.00% → 5.00%` + `beforeSwap` returning `fee | LPFeeLibrary.OVERRIDE_FEE_FLAG`)
- **CREATE2 `HookMiner` deployment & `sPolyUSDC / USDC.e` pool initialization:** [`contracts/script/DeployFork.s.sol`](./contracts/script/DeployFork.s.sol) (lines `91–151`, targeting Polygon `PoolManager` `0x67366782805870060151383F4BbFF9daB53e5cD6`)
- **Polygon fork swap verification (`HOOK-1`):** [`contracts/test/fork/UtilizationFeeHook.t.sol`](./contracts/test/fork/UtilizationFeeHook.t.sol) (`test_HookFeeTracksUtilization`)
- **Developer feedback:** [`FEEDBACK.md`](./FEEDBACK.md)

## AI Usage Disclosure

Per ETHGlobal rules, all planning specifications ([PRD.md](./PRD.md), [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md), [frontend_handoff.md](./frontend_handoff.md)) are committed in this repository. AI coding assistants were used to assist with spec drafting, Solidity contract scaffolding, Foundry test generation, agent runtime scripts, and frontend UI components, with human review and onchain fork verification at every step.
