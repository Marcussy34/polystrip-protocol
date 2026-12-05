# PolyStrip Protocol

> **Pendle for Polymarket, policed by AI agents:** strip the guaranteed `$1.00` cash floor out of logically linked Polymarket V1 prediction bets to unlock capital efficiency with **zero mark-to-market liquidation risk**.

**Specs & Submission Docs:** [PRD.md](./PRD.md) · [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md) · [frontend_handoff.md](./frontend_handoff.md) · [FEEDBACK.md](./FEEDBACK.md)

---

## 1. The Problem We Are Solving

Prediction market traders trap massive amounts of dead cash in logically linked positions.

Take a real-world bet on Polymarket's daily ETH ladder: you believe ETH will finish between `$1,600` and `$1,800`. To express that view on the deep `"Ethereum above ___"` markets, you buy:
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

---

## 2. Protocol Logic & Architecture

```mermaid
flowchart LR
  subgraph PM["Real Polygon Mainnet Contracts (Chain ID 137 · Tested Locally on Fork)"]
    CTF["Gnosis CTF\n0x4D97...6045"]
    UMA["UmaCtfAdapter\n0x6507...2A7"]
    OOV3["UMA OOv3\n0x5953...AD3D"]
    V4PM["Uniswap v4 PoolManager\n0x6736...5cD6"]
  end

  subgraph CORE["PolyStrip Core Contracts"]
    REG["ImplicationRegistry\n(Warmup + EIP-712 Quotes)"]
    ARB["FastChallengeArbitrator\n/ UmaOov3Arbitrator"]
    VAULT["PolyStripVault\n(strip / recombine / settle)"]
    ADAPT["LegacyCtfAdapter\n(Virtualized Redemptions)"]
    CREDIT["TranchedCreditVault\n(sPolyUSDC + jPolyUSDC)"]
    ROUTER["IntentUnwindRouter\n(Gasless EIP-712 + Permit)"]
    HOOK["UtilizationFeeHook\n(Dynamic beforeSwap Fee)"]
  end

  subgraph AGENTS["Autonomous AI Agent Economy"]
    DISC["Discovery Agent"]
    HUNT["Hunter Agent\n(9-Class Trap Auditor)"]
    SOLV["Exit Solver Agent"]
    KEEP["Settlement Keeper"]
  end

  WEB["Next.js Paper-Ledger UI\n(apps/web)"]

  DISC -->|"proposeEdge / activateEdge"| REG
  HUNT -->|"read ancillaryData"| UMA
  HUNT -->|"challengeEdge + witness"| REG
  REG <--> ARB
  ARB -.-> OOV3
  VAULT --> ADAPT --> CTF
  VAULT <--> CREDIT
  ROUTER --> VAULT
  SOLV -->|"fillUnwind"| ROUTER
  KEEP -->|"settleEdge"| VAULT
  HOOK -->|"utilization()"| CREDIT
  V4PM <--> HOOK
  WEB <--> CORE
  WEB <--> AGENTS
```

### 2.1 Cash Stripping Math (`PolyStripVault` + `TranchedCreditVault`)
When a trader deposits `1 YES(B) + 1 NO(A)` for an `ACTIVE` edge into `PolyStripVault.strip()`:
- **`pFloor` (internal senior claim):** Bought atomically by `TranchedCreditVault` at a deterministic maturity discount:
  $$\text{advance} = \text{par} \cdot \left(1 - r_{\text{annual}} \cdot \frac{\Delta t}{\text{YEAR}}\right) - \text{fee}$$
- **`pSpread` (ERC-20 with `ERC20Permit`):** Minted to the trader. Pays `max(0, realizedPayout - $1.00)` at settlement (`$1.00` when `B = YES` and `A = NO`, `$0` otherwise) with **zero margin calls and zero liquidations**.

#### Why Strip Instead of Buying Just One Leg? (`$100` Bet Example)
| Strategy (with `$100`) | Effective Cost / Share | Shares Bought | Payout if ETH = `$1,700` | Payout if ETH = `$1,400` | Payout if ETH = `$2,000` |
| --- | --- | --- | --- | --- | --- |
| **Only `YES > $1,600`** | `$0.60` | 167 | `$167` (1.67x) | `$0` | `$167` |
| **Only `NO > $1,800`** | `$0.55` | 182 | `$182` (1.82x) | `$182` | `$0` |
| **Both (no PolyStrip)** | `$1.15` | 87 | `$174` (1.74x) | `$87` | `$87` |
| **PolyStrip (`pSpread`)** | **`$0.16`** | **625** | **`$625` (6.25x)** | `$0` | `$0` |

### 2.2 Continuous Settlement & Junior-First Waterfall (`TranchedCreditVault`)
- `TranchedCreditVault` splits liquidity into **Senior `sPolyUSDC`** (`85–90%`, passive savers) and **Junior `jPolyUSDC`** (`10–15%`, first-loss buffer), both 12-decimal ERC-4626 vaults (`_decimalsOffset() = 6` for inflation-attack defense).
- `PolyStripVault.settleEdge()` handles all **9 continuous `{0, 0.5, 1} × {0, 0.5, 1}`** Polymarket payout combinations. If an anomalous `[1, 1]` 50/50 split causes a leg shortfall (e.g., `$0.50` realized instead of `$1.00`), **`jPolyUSDC` absorbs the deficit first** while **`sPolyUSDC` stays 100% whole**.
- `LegacyCtfAdapter` virtualizes per-edge share accounting so Polymarket CTF's global `redeemPositions` burn never corrupts accounting when multiple edges share a leg.

### 2.3 Adversarial AI Agent Economy (`agents/polystrip-agents`)
1. **Discovery Agent:** Reads real onchain `UmaCtfAdapter.questions(questionId)` `ancillaryData`, proposes `A ⇒ B` edges with a `$5 USDC.e` bond into a mandatory **`$0`-cap warmup window** (`300s`), and activates clean edges with an EIP-712 `ClobQuote` once warmup passes.
2. **Adversarial Hunter Agent:** Continuously audits proposed edges and onchain clarification bulletins (`UmaCtfAdapter.getUpdates`). Its deterministic **9-class rule-trap auditor** (`DATE_MISMATCH`, `DIRECTION`, `SOURCE_MISMATCH`, `COMPARATOR_MISMATCH`, `TOUCH_VS_CLOSE`, `TIME_OR_CANDLE_MISMATCH`, `CANCEL_ASYMMETRY`, `ASSET_MISMATCH`, `CLARIFICATION_DRIFT`) builds a consistent counterexample witness JSON, submits `challengeEdge()`, settles via `FastChallengeArbitrator` (or `UmaOov3Arbitrator` in production), **kills the trap before `$1` of saver capital enters**, and collects the `$5` slashed bond.
3. **Exit Solver Agent (`IntentUnwindRouter`):** Because Polymarket's `CTFExchange` is `onlyOperator`, contracts cannot dump unwrapped shares directly onto the CLOB. Instead, traders sign a **gasless EIP-712 `UnwindIntent` + `ERC20Permit`** (wrapped in `try/catch` to block permit frontrunning DoS). The Exit Solver pays gas, supplies `$1.00` par + net profit in `USDC.e` onchain, unwraps the ERC-1155 shares atomically, and offloads them offchain.
4. **Settlement Keeper:** Calls `settleEdge()` once both legs resolve on CTF, repaying the credit vault and unlocking `claimSpread()` for `pSpread` holders.

### 2.4 Uniswap v4 `UtilizationFeeHook` (`sPolyUSDC / USDC.e` Secondary Exit Pool)
Even when vault utilization approaches 100% ahead of a major event, `sPolyUSDC` savers can exit immediately on Polygon's live Uniswap v4 `PoolManager` (`0x6736...`). `UtilizationFeeHook` reads `TranchedCreditVault.utilization()` inside `beforeSwap` and returns `fee | LPFeeLibrary.OVERRIDE_FEE_FLAG`:
- **`0% – 50%` utilization:** `0.05%` (`500` pips)
- **`50% – 85%` utilization:** linear ramp to `1.00%` (`10_000` pips)
- **`85% – 100%` utilization:** steep ramp to `5.00%` (`50_000` pips cap), protecting LPs from toxic runs during liquidity crunches.

---

## 3. Repository Layout

```text
polystrip-protocol/
├── contracts/                  # Foundry (Solidity 0.8.26, evm_version = cancun)
│   ├── src/                    # 11 core contracts + hooks/UtilizationFeeHook.sol
│   ├── script/DeployFork.s.sol # Deploys core + HookMiner v4 hook/pool + seeds $35/$15
│   ├── test/{unit,fork,invariant}/
│   └── .gas-snapshot           # Foundry gas snapshot
├── packages/shared/            # ABIs, EIP-712 signers, 9-class parser, fork fixtures, deployments.json
├── agents/polystrip-agents/    # Discovery, Hunter, Solver, Keeper, ForkResolve, 19-case eval suite
├── apps/web/                   # Next.js 15 paper-ledger UI (Spectral + IBM Plex, 9 fork API routes)
└── scripts/                    # fork-start.sh, deploy-fork.sh, demo-run.sh
```

---

## 4. Two-Stage Rollout: Local Verification First, Then Live Polygon Mainnet (`Chain ID 137`)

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

### Live-market local demo (no real funds)

Same 9-step story, but on the **real, unresolved Dec 5 / 6 / 7 Polymarket V1 ETH markets** (`packages/shared/src/fixtures/mainnet-questions.json`) instead of the Dec 4 pinned fork. All PolyStrip contracts are deployed to a local Anvil fork of the **latest** Polygon block. The chain id stays `31337`, so Anvil demo keys, `/api/demo/*`, forced resolution, Reset demo and `/stress` all keep working, and nothing signed locally can replay on Polygon (`137`). Nothing is ever sent to the real chain: the fork only reads remote state. Activation asks and Solver bids come from the live Polymarket CLOB, with `mainnet-quotes.json` as a fallback.

```bash
# Terminal 1: Anvil fork of the latest Polygon block (chain 31337, state in ./anvil-live-state.json)
./scripts/live-fork-start.sh

# Terminal 2: deploy (writes packages/shared/src/deployments.live-fork.json, gitignored), then run the demo
./scripts/deploy-live-fork.sh
./scripts/demo-live-run.sh                  # SCENARIO=in|below|above (default in), --real-wallet optional

# Terminal 3: web UI against the live fork
cd apps/web && NEXT_PUBLIC_MARKET_SET=live ./node_modules/.bin/next dev    # http://localhost:3000
```

- `demo-live-run.sh` runs the agents with `MARKET_SET=live` using the local `tsx` binary (not `pnpm --filter`). It covers the Dec 7 $1,500 ⇒ Dec 6 $1,400 `DATE_MISMATCH` trap slash, then activates the clean Dec 6 $1,500 ⇒ $1,400 edge at live asks. It strips 10 shares, has the Solver unwind 4 at live-bid fair value, resolves both legs on the fork, settles, and claims, then prints a summary with the live numbers. If the fork already has edges, it reverts to the post-deploy snapshot first.
- `--real-wallet` also strips 5 shares from a **real Polymarket holder's wallet**. It impersonates the controlling EOA on the fork: Proxy Wallet via `ProxyWalletFactory.proxy`, or a 1-of-1 Safe via `execTransaction`. The step is skipped if no holder at the fork block has both legs.
- To start fresh from a newer block: stop Anvil, then `rm anvil-live-state.json .live-fork-block` and re-run the three commands. Pinned mode (`fork-start.sh` / `deploy-fork.sh` / `demo-run.sh`, `deployments.json`) is unchanged: `MARKET_SET` defaults to `pinned`.

### Stage 2: Deploy Live to Polygon Mainnet (`Chain ID 137`, Phase 7)

After all local tests and fork rehearsals pass green, Phase 7 in [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md) promotes the exact same contracts to live Polygon Mainnet (`Chain ID 137`):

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

---

## 5. How to Use the Demo (Web UI Walkthrough)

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

---

## 6. Uniswap v4 Integration (`Build with Uniswap`)

- **Dynamic-fee hook:** [`contracts/src/hooks/UtilizationFeeHook.sol`](./contracts/src/hooks/UtilizationFeeHook.sol) (lines `23–78`: piecewise-linear utilization fee curve `0.05% → 1.00% → 5.00%` + `beforeSwap` returning `fee | LPFeeLibrary.OVERRIDE_FEE_FLAG`)
- **CREATE2 `HookMiner` deployment & `sPolyUSDC / USDC.e` pool initialization:** [`contracts/script/DeployFork.s.sol`](./contracts/script/DeployFork.s.sol) (lines `91–151`, targeting Polygon `PoolManager` `0x67366782805870060151383F4BbFF9daB53e5cD6`)
- **Polygon fork swap verification (`HOOK-1`):** [`contracts/test/fork/UtilizationFeeHook.t.sol`](./contracts/test/fork/UtilizationFeeHook.t.sol) (`test_HookFeeTracksUtilization`)
- **Frontend v4 Exit Panel & API:** [`apps/web/src/components/strip/V4ExitCard.tsx`](./apps/web/src/components/strip/V4ExitCard.tsx) + [`apps/web/src/app/api/demo/v4-swap/route.ts`](./apps/web/src/app/api/demo/v4-swap/route.ts)
- **Developer feedback:** [`FEEDBACK.md`](./FEEDBACK.md)

---

## 7. Test Suite & Gas Benchmarks (`forge snapshot`)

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
| **Invariants (`PolyStripInvariantTest`)** | **5 / 5 PASS** | 256 runs × 16,384 calls (`65,536` calls): `INV-1`, `INV-4`, `INV-5`, `invariant_VaultCashSolvency`, and ghost-counter liveness |
| **Agent Rule-Audit Eval (`@polystrip/agents`)** | **19 / 19 PASS** | Deterministic 9-class trap detection, single-candle witness consistency, clause-specific quotes |
| **Frontend Math (`web`)** | **6 / 6 PASS** | `previewStrip`, efficiency ordering, `[1,1]` 50/50 shortfall, 2x liquidation model + `check:literals` guard |

Snapshot highlights (full output in [`contracts/.gas-snapshot`](./contracts/.gas-snapshot)):
- `UtilizationFeeHookForkTest::test_HookFeeTracksUtilization()` — `564,673` gas
- `PolyStripForkTest::test_WarmupBlocksMevDrain()` — `858,482` gas
- `PolyStripForkTest::test_FillUnwind_TraderHasNoGas()` — `2,305,060` gas
- `PolyStripForkTest::test_AsymmetricFiftyFiftySplitSolvency()` — `2,433,119` gas
- `PolyStripForkTest::test_FlashCrashZeroLiquidationVsMorpho2x()` — `2,741,652` gas
- `PolyStripCoreUnitTest::testFuzz_StripRecombineNeverProfits` — `257` runs, median `1,616,502` gas

---

## 8. AI Usage Disclosure

Per ETHGlobal rules, all planning specifications ([PRD.md](./PRD.md), [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md), [frontend_handoff.md](./frontend_handoff.md)) are committed in this repository. AI coding assistants were used to assist with spec drafting, Solidity contract scaffolding, Foundry test generation, agent runtime scripts, and frontend UI components, with human architectural direction, security review, and live Polygon fork verification at every step.
