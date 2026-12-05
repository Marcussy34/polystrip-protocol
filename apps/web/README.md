# apps/web: PolyStrip Frontend

Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4, viem + wagmi + TanStack Query, and recharts (crash chart). Uses the paper-ledger visual theme (Spectral + IBM Plex fonts) shipped in PR #1 (`feat/ledger-ui`).

```bash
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
    protocol/{types,mock,fork,demoClient}.ts
    chain.ts                  viem + wagmi chain config
    server/{demo,forkActions}.ts
    shared-draft/             math.ts, math.test.ts, fixtures/fork-quotes.json
```

## Rules Enforced in Code

- ESLint `no-restricted-syntax` blocks reading agent/signer secret env vars outside `src/app/api/` and `src/lib/server/`.
- Mock mode (`NEXT_PUBLIC_MOCK_MODE=true`) visibly labels data as `Mock data, not onchain` and prefixes every fake hash with `mock:`.
- No hardcoded result constants in components: advance, efficiency, payout multiple, gas, and waterfall values all come from `@shared/math` or onchain reads/events (`pnpm --filter web check:literals`).
