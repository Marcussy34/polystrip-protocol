# PolyStrip Implementation Plan (Polygon Fork + Uniswap v4)

**Scope adjustment from [PRD.md](./PRD.md):**
- **Fork-only (`anvil --chain-id 31337`, no Polygon Mainnet deploy):** Everything runs deterministically on a **pinned Polygon Mainnet Anvil Fork (`FORK_BLOCK = 98_393_649`, Chain ID `31337`)** interacting with real Polymarket V1 CTF (`0x4D97...`), real `UmaCtfAdapter` (`0x6507...`), real UMA `OptimisticOracleV3` (`0x5953...`), and real Uniswap v4 `PoolManager` (`0x6736...`). Using Chain ID `31337` prevents any EIP-712 signature from ever being valid on real Polygon Mainnet (`137`).
- **PRD Alignment:** A scope note at the top of [PRD.md](./PRD.md) explicitly states that this plan supersedes PRD Sections 7 and 8.
- **Uniswap v4 (`$3,000` Build with Uniswap) included right after core flow is green:** `UtilizationFeeHook.sol` + `sPolyUSDC / USDC.e` secondary exit pool + `HOOK-1` fork test + `FEEDBACK.md` + contract line pointers in `README.md`.
- **Remaining window:** ~50 hours (deadline Mon Dec 7, 01:00 MYT / Sun Dec 6, 12:00 PM EST).
- **ETHGlobal compliance:**
  - Keep `PRD.md` and `IMPLEMENTATION_PLAN.md` committed in the repo (required for spec-driven / AI-assisted workflows).
  - Add an **AI Usage** section to `README.md`.
  - Small, frequent commits at every sub-milestone (never one giant commit).

---

## Key Operational & Security Decisions (Added from Plan Review)
1. **Dedicated Demo Keys (`.env.example`, Anvil-only, never funded on real Polygon):**
   - `DEPLOYER_KEY` — deploys contracts & owns pause/param bounds.
   - `QUOTE_SIGNER_KEY` (`quoteSigner`) — signs EIP-712 `ClobQuote` for `activateEdge()`.
   - `RULING_SIGNER_KEY` (`rulingSigner`) — signs EIP-712 rulings for `FastChallengeArbitrator`.
   - `DISCOVERY_AGENT_KEY`, `HUNTER_AGENT_KEY`, `SOLVER_AGENT_KEY`, `TRADER_KEY` — funded on fork via `anvil_setBalance` + `USDC.e` whale/storage deal.
2. **Fixed Fork Quotes (`packages/shared/src/fixtures/fork-quotes.json`):**
   - Live Polymarket prices will not match block `98_393_649` (Dec 4 ladder). Use the verified kickoff snapshot quotes from PRD Section 2.1, signed on demand by `quoteSigner` with the current fork `block.timestamp`.
3. **Fork Resolution & Settlement Keeper (`scripts/fork-resolve.ts` + `agents/keeper/`):**
   - On an Anvil fork, UMA resolvers don't run automatically. Provide a fork resolution script using `anvil_impersonateAccount` on `UmaCtfAdapter` (`0x65070BE9...`) to call `ctf.reportPayouts(questionId, payouts)` for `[1,0]`, `[0,1]`, or `[1,1]` (50/50), plus a settlement keeper loop calling `settleEdge()`.
4. **Deterministic Anvil State Dump (`scripts/fork-start.sh`):**
   - Pre-warm the pinned fork at block `98_393_649`, run `DeployFork.s.sol`, and save an Anvil state dump (`--dump-state` / `--load-state`) so demos and video capture never stall on archive RPC calls.
5. **Foundry EVM Version:** Set `evm_version = "cancun"` in `foundry.toml` (required for Uniswap v4 EIP-1153 transient storage).
6. **LLM Provider Config:** Configurable `LLM_PROVIDER` (`openai` | `anthropic` | `gemini`), `LLM_MODEL`, and `LLM_API_KEY` in `.env.example`. Deterministic parser handles templated ladder pairs; LLM writes explanations/witnesses and handles non-templated rules (works cleanly even if API quota is tight).
7. **MetaMask / Anvil Safety (`Chain ID 31337`):** Run `anvil --fork-url $POLYGON_ARCHIVE_RPC --fork-block-number 98393649 --chain-id 31337`. Label the network **`"Polygon Fork (Local)"`** in `wagmi` with a persistent UI banner. Neither Polymarket CTF, `UmaCtfAdapter`, nor Uniswap v4 `PoolManager` depends on `chainId = 137`, and `31337` eliminates all real-mainnet replay risk.
8. **Safer Gasless Unwind (`try/catch ERC20Permit`, EOA-only):** `PSpreadToken` extends OpenZeppelin `ERC20Permit`; `IntentUnwindRouter.fillUnwind` wraps `permit()` inside `try/catch` before `transferFrom()` so frontrunning a permit signature cannot DoS the fill. Because OpenZeppelin `ERC20Permit` validates EOA `ecrecover` signatures only, gasless unwind targets EOAs (smart-wallet ERC-1271 unwind is deferred post-hackathon).
9. **Judge Q&A on `UtilizationFeeHook`:** *"Dynamic fees rising with utilization are standard congestion pricing (like Aave/Morpho kink rates) — compensating secondary LPs for duration risk while giving `sPolyUSDC` savers an instant exit when the vault's idle buffer is depleted."*

---

## Parallel Tracks, Ownership & MYT Checkpoints

To fit comfortably inside the remaining ~49 hours with sleep and buffer, work runs in **3 parallel tracks** after Phase 1 bootstrap:

| Track | Owner | Scope | Target Checkpoint (MYT, GMT+8) |
| --- | --- | --- | --- |
| **Track A: Smart Contracts & Uniswap v4** | Contracts Agent / Eng 1 | Phase 1 bootstrap → Phase 2 core contracts + core tests + `DeployFork.s.sol` → Phase 5 `UtilizationFeeHook` + `HOOK-1` | Core deployed on fork: **Sat 14:00** · Hook done: **Sun 15:00** |
| **Track B: Shared & 3 Autonomous Agents** | Agents Agent / Eng 2 | Phase 3 `packages/shared`, `fork-questions.json`, Discovery/Hunter/Solver agents, `fork-resolve.ts` + keeper | Agents E2E working: **Sat 22:00** |
| **Track C: Frontend (`apps/web`)** | Specialized Frontend Agent (via [frontend_handoff.md](./frontend_handoff.md)) | Phase 4 Next.js UI built in parallel in `NEXT_PUBLIC_MOCK_MODE=true`, then switched to live Anvil fork once `deployments.json` lands | Frontend E2E wired: **Sun 10:00** |
| **Integration, Freeze & Submission** | All | Feature freeze **Sun 18:00** → Record 3-min video by **Sun 23:00** → Submit by **Mon 00:00** (1h before Mon 01:00 MYT deadline) | **Mon 00:00 MYT** |

---

## Phase 1: Docs Alignment, Monorepo & Foundry Bootstrap (~1–2h)
1. Update `README.md` (note fork-only demo mode + add **AI Usage** section placeholder) and commit `IMPLEMENTATION_PLAN.md`.
2. Initialize root workspace (`pnpm-workspace.yaml`, `package.json`, `.gitignore`, `.env.example` with `POLYGON_ARCHIVE_RPC`, `LLM_PROVIDER`/`LLM_API_KEY`, and Anvil demo keys).
3. Scaffold `contracts/` with Foundry (`foundry.toml` with `solc = "0.8.26"`, `evm_version = "cancun"`, remappings):
   - Install `OpenZeppelin/openzeppelin-contracts@v5.7.0`
   - Install `Uniswap/v4-core` and `Uniswap/v4-periphery`
4. Add `contracts/test/fork/ForkRecipes.t.sol` verifying the 6 PRD Section 9.4 fork recipes against `FORK_BLOCK = 98_393_649`.

**Checkpoint commit:** `chore: bootstrap monorepo, foundry cancun config, and fork recipes`

---

## Phase 2: Core Smart Contracts + Core Test Suite (~8–10h)
Build the core protocol in `contracts/src/`:
1. `tokens/PSpreadToken.sol` — 6-decimal `ERC20` + `ERC20Permit` minted/burned by `PolyStripVault`.
2. `adapters/IPositionAdapter.sol` & `adapters/LegacyCtfAdapter.sol` — virtualized per-`positionId` cash ledger (`redeemAndCache`, `payoutPerShare`, donated-share protection).
3. `arbitrators/IRuleArbitrator.sol`, `FastChallengeArbitrator.sol` (`$5` demo bond, EIP-712 `rulingSigner` ruling), and `UmaOov3Arbitrator.sol` (`$500` bond, `ASSERT_TRUTH2`, non-reverting callbacks, pull-based bond payouts).
4. `ImplicationRegistry.sol` — edge state machine (`PROPOSED -> CHALLENGED -> ACTIVE -> FROZEN/CLOSED -> SETTLED/REJECTED`), 4 deterministic V1 checks, EIP-712 `ClobQuote` (`>= $0.92`, `<= 120s`, verified against `quoteSigner`), single-edge loss bound.
5. `TranchedCreditVault.sol` — ERC-4626 `sPolyUSDC` (Senior) + `jPolyUSDC` (Junior) with `_decimalsOffset() = 6` (12-dec shares), cost-basis `totalAssets()`, 70/20/10 revenue split, Junior-first loss waterfall, `utilization()` view, idle-cash withdrawal cap.
6. `PolyStripVault.sol` — `previewStrip`, `strip`, `recombine`, `sweepEarlyResolution`, `settleEdge`, `claimSpread`, continuous `{0, 0.5, 1}` payout math, capped overdue fee, `ReentrancyGuard`, `ERC1155Holder`, `Pausable` (blocks `strip`/`deposit` only, never exits).
7. `IntentUnwindRouter.sol` — gasless EIP-712 `UnwindIntent` + `try/catch` `ERC20Permit` signature (EOA-only), unordered nonce bitmap, `cancelIntent`, atomic `recombine` + trader payout.
8. `mocks/MockLendingVault.sol` — 2x LTV (50% LTV / 77% liquidation threshold) price-based lending benchmark for Beat 3.

**Core test suite (high-signal set first, expand if time allows):**
- Unit (`test/unit/`): `test_StripGoldenVectors` (all 17 Table C1 rows), `test_RevenueSplitGoldenVectors`, `test_Waterfall_JuniorThenSenior`, `test_FirstDepositorCannotInflate`, `test_Pause_OnlyBlocksStripAndDeposit`, `testFuzz_StripRecombineNeverProfits`.
- Fork (`test/fork/`): the 5 mandatory PRD Section 9.1 tests (`test_GlobalRedeemVirtualization`, `test_AsymmetricFiftyFiftySplitSolvency`, `test_WarmupBlocksMevDrain`, `test_UmaOov3ProductionArbitration`, `test_FlashCrashZeroLiquidationVsMorpho2x`) + `test_PayoutMatrixAllNineStates` (all 9 Table C2 rows) + `test_FillUnwind_TraderHasNoGas`.
- Invariant (`test/invariant/`): core invariants `INV-1`, `INV-4`, `INV-5`, `INV-6`, `INV-8`, `INV-10`.

**Deploy & State Script (`contracts/script/DeployFork.s.sol` + `scripts/fork-start.sh`):**
- Deploys core stack on local Anvil fork, funds agent/trader accounts, seeds `$35` Senior + `$15` Junior, writes `packages/shared/src/deployments.json`, and saves an Anvil state snapshot.

**Checkpoint commits:** One commit per contract group, one for core tests, one for `DeployFork.s.sol`.

---

## Phase 3: Shared Package, Agents & Fork Settlement Scripts (~8–10h)
1. `packages/shared/` — exported ABIs, `deployments.json` loader, EIP-712 signers (`ClobQuote` via `quoteSigner`, `FastChallengeRuling` via `rulingSigner`, `UnwindIntent` + `ERC20Permit`), `fixtures/fork-quotes.json`, `fixtures/fork-questions.json` (pinned block `98_393_649` `questionId` + `conditionId` fixture list, since `UmaCtfAdapter.questions()` is lookup-by-ID only), onchain `UmaCtfAdapter.questions(questionID)` decoder, Polymarket taker fee math (`shares * feeRate * p * (1 - p)`).
2. `agents/discovery-agent/` — reads V1 ladder fixtures from fork `UmaCtfAdapter`, deterministic template parser + LLM explanation writer, `--careless` flag (plants `DATE_MISMATCH` trap for Beat 1), calls `proposeEdge` and `activateEdge` (with `quoteSigner` EIP-712 quote).
3. `agents/hunter-agent/` — watches `EdgeProposed` warmup queue and `AncillaryDataUpdated`, runs 9-class deterministic trap taxonomy + LLM verification, emits `polystrip.witness.v1` JSON with exact `ancillaryData` substring quotes, submits `challengeEdge` + `rulingSigner` ruling + `resolveChallenge`.
4. `agents/solver-agent/` — consumes signed `UnwindIntent` + `permit`, checks fee/margin profitability, calls `IntentUnwindRouter.fillUnwind` atomically.
5. `scripts/fork-resolve.ts` & `agents/keeper/` — impersonates `UmaCtfAdapter` on Anvil to call `ctf.reportPayouts` for Beat 2 (clean resolution) and Beat 3 (`[1, 1]` 50/50 split), then triggers `settleEdge()`.
6. `agents/evals/pairs.jsonl` — compact offline eval runner (`pnpm --filter agents eval`) proving trap detection accuracy.

**Checkpoint commits:** `feat(shared): ABIs, signers, and fork quote fixtures`, `feat(agents): Discovery, Hunter, Solver, and fork settlement scripts`

---

## Phase 4: Frontend (`apps/web`) (~10–12h)
Next.js + Tailwind + `shadcn/ui` + `viem`/`wagmi` connected to **`"Polygon Fork (Local)"`** (`Chain ID 31337`, persistent fork banner):
1. **Agent Economy Command Center:** Live Discovery, Hunter, and Exit Solver cards (`USDC.e` balances, bonds staked, fees earned, slashing bounties won) + 1-click demo triggers (`Propose Trap`, `Run Hunter Audit`, `Activate Clean Edge`).
2. **Warmup Audit & Rule-Diff Inspector:** Side-by-side raw `ancillaryData` decoded from onchain `UmaCtfAdapter`, highlighted trap diff, witness JSON, and live slashing tx readout.
3. **Stripper & Gasless Unwind:** Live `previewStrip` (computed efficiency `c / n`, never hardcoded), 1-click `strip()`, gasless EIP-712 `IntentUnwind` + `ERC20Permit`, and `settleEdge()` / `claimSpread()`.
4. **Counterfactual Stress-Test Arena:**
   - 1-click **45% Flash Crash:** `MockLendingVault` (2x loan) liquidates on the left while PolyStrip `pSpread` survives untouched on the right.
   - 1-click **Asymmetric `[1, 1]` 50/50 Split:** calls fork resolver API (`[1, 1]` on Leg B), runs `settleEdge()`, proves `jPolyUSDC` absorbs `$0.50` while `sPolyUSDC` stays 100% whole.

**Checkpoint commits:** `feat(web): scaffold Next.js app + Polygon Fork wagmi config`, `feat(web): Command Center & Rule-Diff Inspector`, `feat(web): Stripper, Gasless Unwind & Stress-Test Arena`

---

## Phase 5: Uniswap v4 `UtilizationFeeHook` + Secondary Exit Pool (~4–6h)
*(Built immediately once the core end-to-end flow in Phases 2–4 is green, so it never blocks the core demo.)*
1. `contracts/src/hooks/UtilizationFeeHook.sol`
   - `beforeSwap` dynamic fee hook on Polygon `PoolManager` (`0x67366782805870060151383f4bbff9dab53e5cd6`).
   - Pool initialized with `LPFeeLibrary.DYNAMIC_FEE_FLAG` (`0x800000`), returning `dynamicFee | OVERRIDE_FEE_FLAG` (`0x400000`), capped at `50_000` (5%).
   - Reads `TranchedCreditVault.utilization()`, scales fee monotonically as idle buffer drops.
   - Handles `sPolyUSDC` (12-dec) vs `USDC.e` (6-dec) currency sorting and `sqrtPriceX96` scaling.
2. Update `DeployFork.s.sol` to mine the `BEFORE_SWAP_FLAG` CREATE2 salt via `HookMiner` (verify exact import path `test/shared/HookMiner.sol` vs `src/utils/HookMiner.sol` after installing `v4-periphery`), initialize & seed the `sPolyUSDC / USDC.e` pool, and re-dump the Anvil state.
3. Add `test_HookFeeTracksUtilization` (`HOOK-1`) fork test verifying real swaps and monotonic fee rise on Polygon `PoolManager`.
4. Add the **Uniswap v4 `sPolyUSDC / USDC.e` Exit Panel** inside `apps/web` showing live vault utilization, live dynamic hook fee, and 1-click swap.

**Checkpoint commit:** `feat(uniswap-v4): add UtilizationFeeHook, pool deployment, HOOK-1 test, and UI panel`

---

## Phase 6: Deliverables, `FEEDBACK.md`, Demo Recording & Submission (~4–6h)
1. Write `FEEDBACK.md` in repo root documenting real Uniswap v4 developer feedback (`PoolManager`, `HookMiner` path in `v4-periphery`, 12-dec vs 6-dec `sqrtPriceX96`, `OVERRIDE_FEE_FLAG`).
2. Update `README.md` with:
   - Exact file/line pointers for `UtilizationFeeHook.sol` and pool deployment scripts (Uniswap requirement).
   - `forge snapshot` gas table + `forge test` summary.
   - Completed **AI Usage** section (ETHGlobal rule).
   - Reproducible 1-command local demo instructions (`./scripts/fork-start.sh`).
3. Record a 3-minute, 720p+ human-voiced video from the pre-warmed Anvil state dump: Hook → Beat 1 (Hunter Slashing) → Beat 2 (Strip + Gasless Unwind + Settlement + Uniswap v4 Dynamic-Fee Exit) → Beat 3 (Flash Crash + 50/50 Split).
4. Submit on ETHGlobal + submit `https://developers.uniswap.org/hackathon-feedback`.
