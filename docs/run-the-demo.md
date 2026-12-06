# Run the PolyStrip demo

Setup, the click-by-click demo and every test suite. For what PolyStrip is and why, start with the [README](../README.md).

## 1. Two-stage rollout and local setup

> **Status (Dec 6, 2026):** Stage 1 runs today, end to end, on a Polygon Mainnet fork. Stage 2 (live Polygon Mainnet) has its deploy script, preflight and guarded wrapper ready, but is not deployed yet. The Stage 2 text below is the plan.

PolyStrip is engineered to run **live on Polygon Mainnet (`Chain ID 137`) directly against real Polymarket V1 CTF contracts (`0x4D97...`), `UmaCtfAdapter` (`0x6507...`), `USDC.e` (`0x2791...`), UMA `OOv3` (`0x5953...`), and Uniswap v4 `PoolManager` (`0x6736...`)**. We verify every contract, agent, and UI flow locally on a Polygon Mainnet fork (`Chain ID 31337`) first, then broadcast the verified sandbox deployment (`$50 USDC.e` deposit cap, `$5` bonds) to Polygon Mainnet for submission and live finalist judging.

- **Beats 1 and 2 (Live Polygon Mainnet, `Chain ID 137`):** Real unresolved V1 daily ETH markets (Dec 5, Dec 6, and Dec 7 ladders), live Hunter rule auditing and bond slashing, real Polymarket CTF `splitPosition` and `strip()`, gasless EIP-712 `IntentUnwind`, live Uniswap v4 `sPolyUSDC / USDC.e` exit swaps, and real `UmaCtfAdapter` resolution + `settleEdge()`.
- **Beat 3 (Labeled Anvil Polygon Fork, `Chain ID 31337`):** Counterfactual 45% flash crash vs 2x lending liquidation and forced `[1, 1]` 50/50 split waterfall, which cannot be forced on live Mainnet.

### Stage 1: Verify Locally on the Polygon Mainnet Fork (`Chain ID 31337`)

#### Prerequisites
- [Foundry](https://book.getfoundry.sh/) (`forge`, `anvil`, `cast`)
- Node.js `>= 20` and `pnpm >= 9`

### Step 1: Install Dependencies & Build
```bash
# 1. Solidity dependencies & compile
cd contracts
forge install foundry-rs/forge-std OpenZeppelin/openzeppelin-contracts@v5.7.0 Uniswap/v4-core Uniswap/v4-periphery --no-git
forge build

# 2. TypeScript workspace (shared, agents, web)
cd ..
pnpm install
pnpm -r build
```

### Step 2: Start the Pinned Polygon Fork (`Chain ID 31337`, Block `98,393,649`)
Open **Terminal 1**:
```bash
./scripts/fork-start.sh
```
> Starts Anvil forked from Polygon Mainnet at block `98,393,649` with `--chain-id 31337` (so local signatures can never replay on real Polygon Mainnet `137`). Pressing `Ctrl-C` saves `anvil-state.json` for instant warm restarts.

### Step 3: Deploy Contracts, Uniswap v4 Pool & Seed Vault
Open **Terminal 2**:
```bash
./scripts/deploy-fork.sh
```
What this script does automatically:
1. **Clears Polygon EIP-7702 delegation code** (`anvil_setCode <addr> 0x`) on all 7 Anvil default accounts (on Polygon Mainnet those keys carry live sweeper-bot delegation code that rejects ERC-1155 `onERC1155BatchReceived`).
2. **Funds the deployer with `500 USDC.e`** via `anvil_setStorageAt` on `USDC.e` slot `0`.
3. **Broadcasts `DeployFork.s.sol` (27 txs):** deploys all 11 core contracts, mines a `BEFORE_SWAP_FLAG` salt via `HookMiner`, deploys `UtilizationFeeHook` + initializes & seeds the `sPolyUSDC / USDC.e` pool on Polygon's live Uniswap v4 `PoolManager`, seeds `$35 Senior / $15 Junior`, funds all agent & trader accounts, and writes `packages/shared/src/deployments.json`.

### Step 4A: Launch the Live Web UI (Recommended)
Open **Terminal 3**:
```bash
cp apps/web/.env.example apps/web/.env.local   # already pre-configured for fork mode (NEXT_PUBLIC_MOCK_MODE=false)
pnpm --filter web dev
```
Open **[http://localhost:3000](http://localhost:3000)** in your browser.
*(Tip: want to preview the UI without running Anvil? Set `NEXT_PUBLIC_MOCK_MODE=true` in `apps/web/.env.local`.)*

### Step 4B: Or Run the Full 9-Step CLI Demo End-to-End
In **Terminal 2** (after `deploy-fork.sh`):
```bash
./scripts/demo-run.sh
```
Executes all 9 onchain steps automatically: careless trap proposal → Hunter audit & `$5` slash → clean edge proposal & activation → trader CTF split & strip → gasless Solver unwind → fork resolve Leg A (`NO`) & Leg B (`YES`) → Keeper `settleEdge()` → Trader `claimSpread()`.

### Stage 2: Deploy Live to Polygon Mainnet (`Chain ID 137`, Phase 7)

After all local tests and fork rehearsals pass green, Phase 7 in [IMPLEMENTATION_PLAN.md](./specs/IMPLEMENTATION_PLAN.md) promotes the exact same contracts to live Polygon Mainnet (`Chain ID 137`):

1. **Preflight live Polygon Mainnet dependencies:** Confirm `chain-id == 137`, live `UmaCtfAdapter` (`0x6507...`), `OOv3` minimum bond (`500e6`), Uniswap v4 `PoolManager` (`0x6736...`), and unresolved Dec 6 / Dec 7 V1 daily ETH markets (`PRD.md` Appendix B1b).
2. **Deploy & verify with fresh funded keys (never Anvil keys):** Broadcast `DeployMainnet.s.sol` (`$50 USDC.e` vault cap, `$5` bond, 5-minute real onchain warmup, no `MockLendingVault`) with `--verify` to PolygonScan, seed `$35 Senior / $15 Junior`, and initialize the live `sPolyUSDC / USDC.e` Uniswap v4 pool.
3. **Host `apps/web` on Chain ID `137`:** Configure `NEXT_PUBLIC_CHAIN_ID=137` and a Polygon Mainnet RPC, use connected browser wallets via `wagmi` (zero browser private keys on Mainnet), display clickable PolygonScan links, and keep fork-only actions (`Reset demo`, forced `reportPayouts`, Beat 3 stress harness) gated to fork mode.
4. **Record live PolygonScan evidence:** Run Beat 1 (real Dec 7 vs Dec 6 `DATE_MISMATCH` trap slash) and Beat 2 (real Dec 6 V1 pair strip, gasless unwind, Uniswap v4 exit swap, and real `UmaCtfAdapter` settlement) and populate the table below before submission.

| Deliverable | Status | PolygonScan / Live URL |
| --- | --- | --- |
| Hosted Web App (`apps/web`, Chain ID `137`) | Pending Phase 7 deploy | _TBD after Vercel deploy_ |
| Verified Core Contracts (`PolyStripVault`, `ImplicationRegistry`, `TranchedCreditVault`, `IntentUnwindRouter`, `LegacyCtfAdapter`, `FastChallengeArbitrator`, `UmaOov3Arbitrator`) | Pending Phase 7 deploy | _TBD after `DeployMainnet.s.sol --verify`_ |
| Verified Uniswap v4 `UtilizationFeeHook` + `sPolyUSDC / USDC.e` Pool | Pending Phase 7 deploy | _TBD after `DeployMainnet.s.sol --verify`_ |
| Live Beat 1 & Beat 2 Mainnet Tx Hashes (E1 to E12 in `PRD.md` Section 9.7) | Pending Phase 7 deploy | _TBD after live Mainnet execution_ |

## 2. Live-market fork (real Dec 5, 6 and 7 markets, no real funds)

The same demo on a fork of the **latest** Polygon block, so the real, unresolved Polymarket V1 ETH markets exist on the fork. The chain ID stays `31337`, and nothing is ever sent to real Polygon (`137`).

```bash
./scripts/live-fork-start.sh                            # Terminal 1
./scripts/deploy-live-fork.sh && ./scripts/demo-live-run.sh   # Terminal 2: deploy, then the 9-step CLI demo
```

For the web app, uncomment `NEXT_PUBLIC_MARKET_SET=live` in `apps/web/.env.local`. Each script explains its steps in its header comment.

## 3. Web UI walkthrough

The Paper-Ledger UI (`apps/web`, `http://localhost:3000` locally or the hosted Polygon Mainnet deployment in Phase 7) has 4 tabs designed around the 3 demo beats:

1. **Tab 1: `/audit` (Beat 1: Warmup Audit & Adversarial Hunter Slashing)**
   - Click **Propose trap** to have the Careless Discovery Agent propose a real `DATE_MISMATCH` pair (Dec 5 vs Dec 4 on the local fork; Dec 7 vs Dec 6 on live Polygon Mainnet) with a `$5 USDC.e` bond.
   - Inspect the **Rule Diff** panel decoding raw onchain `ancillaryData` directly from Polygon's `UmaCtfAdapter` (`0x6507...`) with the mismatched dates highlighted.
   - Click **Run Hunter audit** to run `auditImplicationPair()`, generate the structured counterexample witness JSON, challenge, settle via `FastChallengeArbitrator`, kill the edge, and win `+$5.00 USDC.e` onchain.
   - Click **Activate clean edge** to propose a verified same-date pair, clear the 5-minute warmup (warped on the local fork; real 5-minute countdown on Polygon Mainnet), sign the EIP-712 `ClobQuote`, and activate the edge.

2. **Tab 2: `/strip` (Beat 2: Strip, Gasless Unwind, Settlement & Uniswap v4 Exit)**
   - **Step 1 (Pick a pair):** Select an active ETH ladder pair and inspect the live `$100` comparison table.
   - **Step 2 (Preview & Strip):** Enter share count (e.g., `10`), inspect the live onchain `previewStrip()` advance/discount/fee, and click **Strip** (auto-splits real Polymarket V1 CTF shares and mints `pSpread`).
   - **Step 3 (Exit or Settle):**
     - **Gasless Unwind:** Sign an EIP-712 `UnwindIntent` + `ERC20Permit`; the Exit Solver fills it onchain (`/api/demo/unwind`) while the trader's native `POL` balance stays **unchanged (`0` gas spent)**.
     - **Resolve & Settle:** On the local fork, resolve Leg A (`NO [0,1]`) and Leg B (`YES [1,0]`); on live Polygon Mainnet, wait for Polymarket's real `UmaCtfAdapter` to resolve both legs. Then click **Settle** (`settleEdge()`) and **Claim pSpread** (`claimSpread()`).
   - **Uniswap v4 Secondary Exit Panel (bottom of `/strip`):** Displays live `TranchedCreditVault.utilization()`, live `UtilizationFeeHook.getDynamicFee()`, and a 1-click **Swap 2 sPolyUSDC -> USDC.e** button executing directly against Polygon's real Uniswap v4 `PoolManager`.

3. **Tab 3: `/stress` (Beat 3: Counterfactual Flash-Crash & 50/50 Split Arena, Local Fork Only)**
   - **45% Flash Crash:** Triggers `MockLendingVault` (`openLoan` 2x -> `setMockPrice(-45%)` -> `liquidate` at >=77% LTV) on the left while PolyStrip's stripped `pSpread` survives untouched on the right.
   - **Asymmetric `[1, 1]` 50/50 Split:** Forces a `[1, 1]` resolution on Leg B, runs `settleEdge()`, and proves `jPolyUSDC` absorbs the `$0.50` deficit while Senior `sPolyUSDC` stays 100% whole.

4. **Tab 4: `/` (Markets & Agent Economy Command Center)**
   - Live cards for Discovery, Hunter, and Exit Solver agents (onchain `USDC.e` balances, bonds staked, bounties won, intents filled), active pair cards, real-time onchain event log, and (in fork mode) the top-bar **Reset demo** button.

## 4. Test suite and gas benchmarks

Run all suites:
```bash
cd contracts
forge test --match-path "test/unit/*"
POLYGON_ARCHIVE_RPC=https://polygon.drpc.org forge test --match-path "test/fork/*"
forge test --match-path "test/invariant/*"
cd ..
pnpm --filter @polystrip/agents eval
pnpm --filter web test
```

| Suite | Result | Coverage & Highlights |
| --- | --- | --- |
| **Unit (`PolyStripCoreUnitTest`)** | **7 / 7 PASS** | 17 golden pricing vectors, 70/20/10 split, Junior→Senior waterfall, inflation defense, pause exits, 257-run strip+recombine fuzz, early-repaid sweep/recombine/claim accounting |
| **Polygon Fork Recipes (`ForkRecipesTest`)** | **6 / 6 PASS** | Real Polygon CTF split, asymmetric `[1,1]`, global redeem burn, dust, wrong-oracle revert, real OOv3 `$500` dispute |
| **Polygon Fork E2E (`PolyStripForkTest`)** | **7 / 7 PASS** | All 9 payout matrix states, global redeem virtualization, 50/50 split solvency, warmup MEV block, real OOv3 arbitration, 45% flash crash vs 2x loan, gasless `IntentUnwind` |
| **Uniswap v4 Hook (`UtilizationFeeHookForkTest`)** | **1 / 1 PASS** | `HOOK-1`: monotonic fee scaling (`0.05% → 1.00% → 5.00%`) + live `sPolyUSDC → USDC.e` swaps on Polygon `PoolManager` (`564,673` gas) |
| **Invariants (`PolyStripInvariantTest`)** | **5 / 5 PASS** | 256 runs and 16,384 calls per invariant: `INV-1`, `INV-4`, `INV-5`, `invariant_VaultCashSolvency`, and ghost-counter liveness |
| **Agent Rule-Audit Eval (`@polystrip/agents`)** | **22 / 22 PASS** | Deterministic 9-class trap detection, single-candle witness consistency, clause-specific quotes, fee math, solver declines unprofitable intents |
| **Frontend (`web`)** | **16 / 16 PASS** | `previewStrip`, efficiency ordering, `[1,1]` 50/50 shortfall, 2x liquidation model, solver payout, v4 swap price limits, chunked log scanner + `check:literals` guard |

Snapshot highlights (full output in [`contracts/.gas-snapshot`](../contracts/.gas-snapshot)):
- `UtilizationFeeHookForkTest::test_HookFeeTracksUtilization()`: `564,673` gas
- `PolyStripForkTest::test_WarmupBlocksMevDrain()`: `858,482` gas
- `PolyStripForkTest::test_FillUnwind_TraderHasNoGas()`: `2,305,060` gas
- `PolyStripForkTest::test_AsymmetricFiftyFiftySplitSolvency()`: `2,433,119` gas
- `PolyStripForkTest::test_FlashCrashZeroLiquidationVsMorpho2x()`: `2,741,652` gas
- `PolyStripCoreUnitTest::testFuzz_StripRecombineNeverProfits`: `257` runs, median `1,616,502` gas
