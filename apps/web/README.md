# apps/web — PolyStrip frontend

Next.js 15 (App Router) · React 19 · TypeScript · Tailwind v4 · viem + wagmi + TanStack Query · recharts (crash chart only).

```bash
cp .env.example .env.local
pnpm --filter web dev        # http://localhost:3000 → /audit
pnpm --filter web build
pnpm --filter web test       # shared math (draft) unit tests
pnpm --filter web check:literals   # acceptance grep — must print nothing
```

## Layout

```
src/
  app/
    layout.tsx               GradientASCII mounted once (fixed, -z-10) + SimBanner + TopNav
    audit/  strip/  stress/  agents/      the four tabs (Priorities 1–4)
    api/demo/*/route.ts      careless-proposal · hunter-audit · clean-edge · resolve · settle · crash · reset (Node runtime)
  components/
    bg/GradientASCII.tsx     ReactBits registry file, unchanged (GradientASCII-TS-TW.json)
    bg/Background.tsx        ?bg=static → /bg-static.png · ?bg=off → plain #05070d
    hud/                     HudCard · Ticker · StatusChip · TerminalLog · Stamp · SourceRow · NeonButton · TxCard
    shell/                   SimBanner (persistent) · TopNav (tabs, TVL/util pills, Reset demo, wallet + wrong-network guard)
    audit/ strip/ stress/    tab components
  hooks/useProtocol.ts       useP (reads) · useAction (writes, blocked by guard) · useChainNow
  lib/
    protocol.ts              getProtocol() → mockProtocol | forkProtocol (NEXT_PUBLIC_MOCK_MODE)
    protocol/{types,mock,fork,demoClient}.ts
    chain.ts                 "Polygon Fork (Local)" chain 31337, wagmi config, demo signer
    server/demo.ts           server-only: mock delay, CLI runner, Anvil RPC
    shared-draft/            DRAFTS for packages/shared (see below)
```

## Hand-overs / open TODOs

- **Shared math + fixtures** live in `src/lib/shared-draft/` (`math.ts`, `math.test.ts`, `fixtures/fork-quotes.json`, `deployments.json`) because `packages/shared` had not landed. Hand these to the agents/shared owner, then point the `@shared/*` alias (tsconfig + vitest) at `../../packages/shared/src/*` and delete the draft folder. The tests still need PRD Appendix C Tables C1/C2 rows.
- **ABIs**: `shared-draft/abi/placeholders.ts` holds the §4.4 placeholder names only. Every call site is marked `TODO(abi)` — grep for it once `packages/shared/src/abi/` is committed.
- **Agent CLIs**: route handlers call `pnpm --filter <agent> start -- … --json` and expect the last stdout line to be `{"txs":[…],"data":{…}}`. Names/flags are marked `TODO(agents)`.
- **`public/bg-static.png`** must be captured once from the live background at 1440×900 (not committed here).
- **Priority 5** (Uniswap v4 exit panel) is below the cut line and not built. The Strip tab's right column is where it goes.

## Rules enforced in code

- Only `NEXT_PUBLIC_DEMO_TRADER_KEY` (Anvil account) is read client-side; ESLint `no-restricted-syntax` blocks other key env reads outside `app/api` and `lib/server`.
- Mock mode shows `MOCK DATA — NOT ONCHAIN` in the banner and prefixes every fake hash with `mock:`.
- No result constant in components: advance, efficiency, payout, gas and waterfall values all come from `@shared/math` or chain/event reads.
