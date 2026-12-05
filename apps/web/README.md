# apps/web: PolyStrip Frontend

Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4, viem + wagmi + TanStack Query, and recharts (crash chart). Uses the paper-ledger visual theme (Spectral + IBM Plex fonts) shipped in PR #1 (`feat/ledger-ui`).

```bash
# Run the scripts with the local binaries (pnpm --filter can trigger a workspace auto-install):
#   ./node_modules/.bin/next build | ./node_modules/.bin/vitest run | ./node_modules/.bin/tsc --noEmit
cp .env.example .env.local
pnpm --filter web dev             # http://localhost:3000
pnpm --filter web build
pnpm --filter web test            # shared math unit tests
pnpm --filter web check:literals  # acceptance grep: must print nothing
```

## Two-Stage Target Topology

1. **Stage 1 (Current Local Setup: Polygon Mainnet Anvil Fork, `Chain ID 31337`):**
   - Connects to `http://127.0.0.1:8545` (`NEXT_PUBLIC_MOCK_MODE=false`) for fast local E2E testing and Beat 3 counterfactual stress tests (`/stress`).
   - Uses `NEXT_PUBLIC_DEMO_TRADER_KEY` strictly on Chain ID `31337` (Anvil-only account, meaningless on real Polygon).
2. **Stage 2 (Phase 7 Live Deployment: Polygon Mainnet, `Chain ID 137`):**
   - Deployed live (e.g., Vercel) pointing at Polygon Mainnet (`NEXT_PUBLIC_CHAIN_ID=137`) and verified contracts against real Polymarket V1 CTF (`0x4D97...`), `UmaCtfAdapter` (`0x6507...`), and Uniswap v4 `PoolManager` (`0x6736...`).
   - **Wallet security on Mainnet:** Never set or read `NEXT_PUBLIC_DEMO_TRADER_KEY` on Chain ID `137`. Trader actions (`strip`, gasless EIP-712 `UnwindIntent` + `ERC20Permit` signing, and `claimSpread`) must sign through a connected browser wallet via `wagmi`.
   - **Mainnet UI requirements:** Chunked `eth_getLogs` from `deployBlock` (for Polygon RPC block-range limits), clickable PolygonScan links on every tx hash and contract address, live `UmaCtfAdapter` resolution status on `/strip`, and gating fork-only actions (`Reset demo`, forced `reportPayouts`, and Beat 3 `/stress` counterfactual harness) to Chain ID `31337`.

## Chain Selection (`NEXT_PUBLIC_CHAIN_ID`)

| | `31337` (default, fork) | `137` (live Polygon Mainnet) |
| --- | --- | --- |
| `@deployments` (webpack alias in `next.config.ts`) | `packages/shared/src/deployments.json` | `packages/shared/src/deployments.mainnet.json` (or `DEPLOYMENTS_MAINNET_PATH`); build fails if missing, wrong `chainId`, or no `deployBlock` |
| Trader signer | Anvil demo key (`NEXT_PUBLIC_DEMO_TRADER_KEY`) | connected wagmi wallet; build aborts if `NEXT_PUBLIC_DEMO_TRADER_KEY` is set |
| RPC | `http://127.0.0.1:8545` | `NEXT_PUBLIC_RPC_URL` required (browser-visible, use a rate-limited public key) |
| Event reads | chunked `eth_getLogs` from `forkBlock`, no cache (Reset demo must drop reverted logs) | chunked `eth_getLogs` from `deployBlock` (`NEXT_PUBLIC_LOG_CHUNK_BLOCKS`, default 2,000), retry + window halving, cached below a 32-block reorg margin |
| `/api/demo/*` | Anvil agents, solver, keeper, forced resolve, reset, crash | **all 403**; the hosted app holds no private keys, agents run as CLIs |
| Unwind | demo key signs, server Solver fills | wallet signs `UnwindIntent` + permit; UI copies the JSON for `solver --intent` (never signs `minUsdcOut = 0`) |
| `settleEdge` / v4 exit swap | server route | wallet-signed in the browser |
| Pairs fixture (`src/lib/fixtures.ts`) | `shared-draft/fixtures/fork-quotes.json` | `shared-draft/fixtures/mainnet-quotes.json` (Dec 5 / 6 / 7, **placeholder snapshot prices**) + legs from `packages/shared/src/fixtures/mainnet-questions.json` |
| `/stress` | Beat 3 harness | notice: Beat 3 runs on the labelled Anvil fork |

## Live-market local demo (no real funds)

`NEXT_PUBLIC_MARKET_SET=live` (only on `31337`) points the UI at the live Dec 5 / 6 / 7 Polymarket markets on a local Anvil fork of the latest Polygon block. The chain id stays `31337`, Anvil keys are used and no real funds move. Default `pinned` is the unchanged Dec 4 fork.

```bash
# Terminal 1 (repo root)
./scripts/live-fork-start.sh
# Terminal 2 (repo root)
./scripts/deploy-live-fork.sh && ./scripts/demo-live-run.sh     # optional CLI run of the 9 steps
# Terminal 3
cd apps/web && NEXT_PUBLIC_MARKET_SET=live ./node_modules/.bin/next dev
```

- `@deployments` → `packages/shared/src/deployments.live-fork.json` (the build fails if it is missing or not `31337`). Server routes re-read it on every request.
- Pairs: the mainnet list with the clean Dec 6 pair first (Dec 6 / Dec 5 / Dec 7), priced from the `mainnet-quotes.json` CLOB snapshot. The careless proposal is the Dec 7 ⇒ Dec 6 trap. Proposals use the real UMA expected-end times plus a 2-day dispute buffer, and forced resolve maps the live questionIds.
- Reset demo reverts to `.live-fork-snapshot-id` (written by `deploy-live-fork.sh`). The banner reads "Local fork of Polygon Mainnet @ block N (live markets) · chain 31337 · no real funds".

## Current Layout

```text
src/
  app/
    layout.tsx                SimBanner + TopNav + paper-ledger theme shell
    page.tsx                  Markets & Agent Economy Command Center (/)
    audit/page.tsx            Beat 1: Warmup Audit, Rule Diff, Witness & Hunter Slashing (/audit)
    strip/page.tsx            Beat 2: Strip, Gasless Unwind, Settlement & Uniswap v4 Exit (/strip)
    stress/page.tsx           Beat 3: Counterfactual 45% Flash Crash & 50/50 Split (/stress, fork-only)
    api/demo/*/route.ts       Server-side agent, solver, v4 swap, and fork-only demo handlers (Node runtime)
  components/
    hud/                      HudCard, Ticker, StatusChip, TerminalLog, Stamp, SourceRow, NeonButton, TxCard
    shell/                    SimBanner, TopNav (tabs, TVL, Reset demo)
    markets/                  PairCard, AgentFeed
    audit/ strip/ stress/     Tab feature components (including strip/V4ExitCard.tsx)
  hooks/useProtocol.ts        useP (reads), useAction (writes + network guard), useChainNow
  lib/
    protocol.ts               getProtocol() -> mockProtocol | forkProtocol (NEXT_PUBLIC_MOCK_MODE)
    protocol/{types,mock,onchain,logs,demoClient}.ts   onchain = fork (31337) + mainnet (137)
    chain.ts                  viem + wagmi chain config, IS_MAINNET, explorerTx / explorerAddress
    fixtures.ts               chain-selected pairs/quotes fixture
    v4.ts                     Uniswap v4 exit swap args (browser on 137, server on fork)
    solverIntent.ts           signed-intent JSON for the mainnet Solver CLI
    server/{demo,forkActions}.ts
    shared-draft/             math.ts, math.test.ts, fixtures/fork-quotes.json
```

## Rules Enforced in Code

- ESLint `no-restricted-syntax` blocks reading agent/signer secret env vars outside `src/app/api/` and `src/lib/server/`.
- Mock mode (`NEXT_PUBLIC_MOCK_MODE=true`) visibly labels data as `Mock data, not onchain` and prefixes every fake hash with `mock:`.
- No hardcoded result constants in components: advance, efficiency, payout multiple, gas, and waterfall values all come from `@shared/math` or onchain reads/events (`pnpm --filter web check:literals`).
