# PolyStrip Frontend Handoff (`apps/web`)

> **Status Note (Dec 5, 2026):** Retained as a historical planning artifact per ETHGlobal spec-driven workflow disclosure. Two later decisions supersede parts of this handoff:
> 1. **Visual Theme:** PR #1 (`feat/ledger-ui`) replaced the neon / `GradientASCII` theme with the paper-ledger theme (Spectral + IBM Plex fonts).
> 2. **Live Polygon Mainnet Deployment:** Per updated [PRD.md](./PRD.md) and [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md) (Phase 7), the local Polygon fork (`Chain ID 31337`) is Stage 1 verification and the Beat 3 stress harness only. The final hosted deployment targets **live Polygon Mainnet (`Chain ID 137`)** against real Polymarket V1 CTF and Uniswap v4 contracts using connected browser wallets via `wagmi` (never reading `NEXT_PUBLIC_DEMO_TRADER_KEY` in the browser on Mainnet).
>
> **Audience:** Frontend agent building `apps/web` in parallel with contracts (`contracts/`) and agents (`agents/`).
> **Repo root:** `<repo-root>`
> **Reference docs:** [PRD.md](./PRD.md) (Sections 2.1, 3.2 to 3.6, 5.2, 7.1 to 7.2) and [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md) (including Phase 7 for live Polygon Mainnet deployment).

---

## 0. Ground Rules (Read First)

1. **Workspace:** the root `package.json` and `pnpm-workspace.yaml` (which already include `apps/*`) belong to the contracts owner. Create only `apps/web/` and never edit files outside it. If you need something in `packages/shared/`, ask the agents/shared owner.
2. **Contract interfaces come from `packages/shared/src/abi/`.** The contracts owner commits the ABIs and TypeScript types (function names, args, events, errors) before you wire live calls. Never invent function or event names. Until they land, code against the placeholder names in Section 4.4 and mark every call site with `// TODO(abi)`.
3. **Every number comes from shared math or chain reads.** Pricing and payout math lives once in `packages/shared/src/math.ts` (Section 4.2). Mock mode and fork mode both use it. No result constant goes in a component.
4. **Mock data is always visibly labeled** (Section 4.1).

---

## 1. Product Summary (What You Are Visualizing)

**PolyStrip** is *"Pendle for Polymarket, policed by AI agents"*. It is a permissionless cash-stripping protocol for logically linked Polymarket V1 bets (`A => B`, e.g. `ETH > $1,800 => ETH > $1,600` on the same date):

- **Traders:** deposit `1 YES(B) + 1 NO(A)` into `PolyStripVault`. They get about `$0.997 USDC.e` back per pair immediately, by selling the guaranteed `$1.00` floor to `TranchedCreditVault`, and keep **`pSpread`**: the pure range upside, with no liquidation risk.
- **Three autonomous agents run the market:**
  1. **Discovery Curator Agent:** proposes `A => B` pairs with a `$5 USDC.e` bond.
  2. **Adversarial Hunter Agent:** audits the raw English `ancillaryData` during warmup, catches traps such as `DATE_MISMATCH`, and slashes the proposer's bond.
  3. **Exit Solver Agent:** fills gasless EIP-712 `UnwindIntent` + `ERC20Permit` orders so `pSpread` holders can exit early.
- **Uniswap v4 `UtilizationFeeHook`:** a `sPolyUSDC / USDC.e` secondary exit pool. Its swap fee rises with vault utilization, so Senior savers can exit even at 100% utilization.

---

## 2. Visual Direction: Web3 Neon / Futuristic Quant Terminal

The look must read as **"neon trading terminal"** within one second of any video frame. Sections 2.1 to 2.4 are requirements, not suggestions.

### 2.1 Background: ReactBits **Gradient ASCII** (required)

- Source: **https://reactbits.dev/backgrounds/gradient-ascii**. The component is named `GradientASCII` (ASCII in capitals), it uses a default export and needs no npm dependencies.
- Install (registry name verified, case-sensitive; `GradientAscii` returns 404):

  ```bash
  cd apps/web && npx shadcn@latest add https://reactbits.dev/r/GradientASCII-TS-TW.json
  ```

  If the shadcn CLI is not set up, download that JSON and copy its single file (`GradientASCII/GradientASCII.tsx`) to `apps/web/src/components/bg/GradientASCII.tsx` unchanged. **Do not rebuild or imitate the effect. Use the real component.**
- Mount it once in `app/layout.tsx`, fixed behind everything. These are starting values; tune them with the page's "Open in BG Studio" panel but keep the palette:

  ```tsx
  import GradientASCII from '@/components/bg/GradientASCII';

  <div className="fixed inset-0 -z-10 pointer-events-none">
    <GradientASCII
      colors={['#7c3aed', '#00f0ff', '#00ff9d', '#e6fbff']}
      shape="horizon"
      characters=" .:-=+*#%@"
      cellSize={16}
      density={0.7}
      glyphOpacity={0.6}
      gradientOpacity={0.55}
      glow={0.35}
      flicker={0.15}
      grain={0.06}
      speed={0.6}
      mouseInteraction={false}
      clickEffect="none"
      fontFamily='"JetBrains Mono", ui-monospace, monospace'
    />
  </div>
  ```

  - `colors` run from the edge of the shadow to the brightest point; dark areas stay transparent, so the `#05070d` body background shows through.
  - `mouseInteraction={false}` and `clickEffect="none"`: the layer sits under `pointer-events-none`, and cursor scramble distracts in video.
- **Recording fallback:**
  - `?bg=static` renders a screenshot of the same background (`public/bg-static.png`, captured once).
  - `?bg=off` renders plain `#05070d`.
  - Use these only if glass blur over the animated canvas drops frames while recording.

### 2.2 Palette and Surfaces (Tailwind v4 `@theme` tokens in `globals.css`)

| Token | Value | Meaning |
| --- | --- | --- |
| `--color-void` | `#05070d` | Page base |
| `--color-glass` | `rgba(10, 15, 28, 0.78)` | Card fill, with `backdrop-blur-md` |
| `--color-edge` | `rgba(0, 240, 255, 0.16)` | 1px card border |
| `--color-cyan` | `#00f0ff` | Brand, primary actions, `pSpread` |
| `--color-emerald` | `#00ff9d` | `ACTIVE`, Senior safe, survived |
| `--color-violet` | `#a855f7` | AI agents, Uniswap hook |
| `--color-crimson` | `#ff2e63` | `REJECTED`, slashed, `LIQUIDATED` |
| `--color-amber` | `#ffb800` | `PROPOSED`, warmup, `FROZEN`, Junior first-loss |

### 2.3 Signature Elements (these make it neon and futuristic)

Build these as small reusable components in `src/components/hud/` and use them on every tab:

1. **`<HudCard>`:** a glass card with four 10px L-shaped corner brackets in the accent color (CSS pseudo-elements). It takes an optional mono caps title strip such as `// AGENT.HUNTER`.
2. **Neon glow on state:**
   - Border: `box-shadow: 0 0 0 1px <accent>40, 0 0 24px -4px <accent>80`.
   - Text: `text-shadow: 0 0 12px <accent>66`.
   - Only on state changes and key numbers, never on everything.
3. **`<Ticker>` numbers:** JetBrains Mono `tabular-nums`. The value counts from old to new in 300ms, then flashes in its semantic color for 600ms.
4. **`<StatusChip>`:** a pill with a pulsing 6px dot and a mono caps label: `ACTIVE`, `WARMUP 04:12`, `SLASHED`.
5. **`<TerminalLog>`:** a black glass panel of cyan/emerald mono lines, each prefixed with block and time (`[#98393702 12:04:31] EdgeChallenged edge=0x9f…`). New lines type in.
6. **Scanlines:** one 2px `repeating-linear-gradient` at 3% opacity on cards, not on text-heavy panels.
7. **Stamps:** `LIQUIDATED`, `SURVIVED` and `SLASHED` as bordered mono stamps rotated -6° that scale in.

### 2.4 Typography and Motion

- **Headings:** `Space Grotesk` 600/700. `Orbitron` is allowed for the hero title only.
- **All numbers, prices, hashes, timers and addresses:** `JetBrains Mono` with `tabular-nums`. Load both fonts with `next/font/google`.
- **Motion:** transitions of 150–300ms, no constant jitter.
- **Contrast:** body text at least 4.5:1 on glass.
- **Layout:** design for **1440×900** and **1280×720** recording. Narrow screens must not break, but don't polish them.

---

## 3. Tech Stack and Chain Safety

- Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4, `shadcn/ui`, `lucide-react`.
- `viem` + `wagmi` + `@tanstack/react-query`. Use `recharts` only for the fee curve and the crash chart.

**Chain (MANDATORY):**

- **Network:** local Anvil fork at `http://127.0.0.1:8545`, **Chain ID `31337`**, named **`"Polygon Fork (Local)"`** in the `wagmi` chain config. With `31337`, no signature made here is valid on real Polygon.
- **Persistent banner on every page:** `SIMULATION · POLYGON MAINNET FORK @ BLOCK 98,393,649 · CHAIN 31337 · REAL POLYMARKET V1 CTF & UNISWAP V4 POOLMANAGER`.
- **Wrong-network guard:** if an external wallet is connected on any chain other than `31337`, disable every write and show an amber `Switch to Polygon Fork (Local)` button.

**Demo signer (default):**

- The trader signs with a built-in local account, `privateKeyToAccount(process.env.NEXT_PUBLIC_DEMO_TRADER_KEY)`, using an Anvil-only key, so the video has no MetaMask pop-ups.
- `Connect wallet` stays available as an option.
- The trader key is the only key allowed in the browser. Agent, quote-signer and ruling-signer keys stay server-side (Section 4.3).

---

## 4. Data Layer (Mock-First, Same Code Path)

All chain and agent I/O goes through **`apps/web/src/lib/protocol.ts`**: one interface, two implementations (`mockProtocol`, `forkProtocol`).

### 4.1 Mode Switch and Labeling

- `NEXT_PUBLIC_MOCK_MODE=true|false`. Default `true` until the contracts owner confirms `packages/shared/src/deployments.json`.
- **In mock mode:**
  - The banner shows a crimson `MOCK DATA — NOT ONCHAIN` chip.
  - Every fake tx hash is prefixed `mock:`.
- No mock screen may appear in the video.

### 4.2 Shared Math (no hardcoded results)

Import from `packages/shared/src/math.ts`. It is owned by the agents/shared owner; if it is late, draft it yourself and hand it over.

- **`previewStrip(amount, tMax, now, rAnnual, feeBps)`** returns `{ advance, discount, fee }`. Exact `bigint` math with `mulDivUp`, as in PRD Section 3.4.
- **Ratios:**
  - `pairCost(askYesB, askNoA)`
  - `efficiency(c, a) = c / (c - a)`
  - `payoutMultiple(c, a) = 1 / (c - a)`
- **`settle(amount, payoutsA, payoutsB)`** returns `{ realized, senior, juniorShortfall, spread }` (PRD Section 3.2).
- **Tests:** unit-tested against PRD Appendix C Tables C1 and C2.

**How mock and fork modes use it:**

- **Mock mode** feeds the math the fork quote fixtures (`packages/shared/src/fixtures/fork-quotes.json`) and a mock clock. So `$9.9668` at a 3-day horizon appears because the formula produces it, not because it is typed in.
- **Fork mode** shows the contract's own `previewStrip()` result. In dev builds it logs a warning if that differs from the TypeScript result.

### 4.3 Demo Actions Run Server-Side

Agent runs, fork resolution and the crash need keys or Anvil impersonation. They run in **Next.js route handlers** (`apps/web/src/app/api/demo/*/route.ts`, Node runtime), which read keys from server-only env variables (no `NEXT_PUBLIC_` prefix).

| Route | Does | Calls (provided by the agents owner) |
| --- | --- | --- |
| `POST /api/demo/careless-proposal` | Discovery agent with `--careless` | `agents/discovery-agent` CLI |
| `POST /api/demo/hunter-audit` | Hunter challenge, ruling and slash | `agents/hunter-agent` CLI |
| `POST /api/demo/clean-edge` | Propose, warp past warmup, activate with a signed quote | `agents/discovery-agent` + `evm_increaseTime` |
| `POST /api/demo/resolve` | `{ leg, payouts }`, such as `[1,0]`, `[0,1]`, `[1,1]` | `scripts/fork-resolve.ts` (impersonates the `UmaCtfAdapter`) |
| `POST /api/demo/settle` | `settleEdge` | keeper |
| `POST /api/demo/crash` | `{ pct: 45 }`: set the mock lending price, then liquidate | `MockLendingVault` |
| `POST /api/demo/reset` | Reload the pre-warmed Anvil state dump | `anvil_loadState` |

- The frontend owns the route files.
- The agents owner owns the CLIs and scripts they call.
- In mock mode, each route returns a scripted response after a realistic 1–3 s delay.

### 4.4 Placeholder Interfaces (replace with `packages/shared/src/abi/` once committed)

```ts
// TODO(abi): placeholder names until the contracts owner commits ABIs.
// ImplicationRegistry: getEdge(edgeId) -> { conditionIdA, conditionIdB, proposer, state, warmupEnd, maxCapacityUsdc, evidenceHash }
//   events: EdgeProposed, EdgeChallenged, EdgeRejected, EdgeActivated, EdgeFrozen, EdgeSettled
// PolyStripVault: previewStrip(edgeId, amount) -> (advance, discount, fee); strip(edgeId, amount, minOut);
//   recombine; settleEdge; claimSpread. Events: Stripped, Recombined, EarlySwept, Settled, SpreadClaimed
// TranchedCreditVault: seniorAssets, juniorAssets, idleUsdc, totalOutstandingPar, utilization (bps),
//   sPolyUSDC / jPolyUSDC convertToAssets(1e12)
// IntentUnwindRouter: EIP-712 UnwindIntent{trader, edgeId, spreadAmount, minUsdcOut, deadline, nonce}
//   + ERC-2612 permit on PSpreadToken; fillUnwind is sent by the Solver, never by the trader
// UtilizationFeeHook: current fee in pips (500 = 0.05% … 50_000 = 5%); swap via a v4 router
// MockLendingVault: ltvBps, isLiquidated, collateralValue
```

---

## 5. Screens (Build in This Order; Stop at the Cut Line If Late)

**Top nav:** logo, network badge, `MOCK` chip when on, vault TVL and utilization pills, a `Reset demo` button (`/api/demo/reset`), and the tabs.

### Priority 1: Tab "Rule Audit" (Beat 1 hero)

- **Edge queue sidebar:** `PROPOSED`, `CHALLENGED`, `ACTIVE` and `REJECTED` edges, with a warmup countdown and a `CAP $0` chip during warmup.
- **Side-by-side `ancillaryData` diff:**
  - Raw rule text decoded from `UmaCtfAdapter.questions(questionID)` for leg A and leg B, with the question id and adapter address under each.
  - The mismatch span is highlighted in crimson, with a `TRAP CLASS: DATE_MISMATCH` stamp.
  - Compute the diff with a word diff (the `diff` package is fine). Never hand-place highlights.
- **Witness panel (`polystrip.witness.v1`):** collapsible JSON with the counterexample world state and `witnessHash`.
- **Bond readout:** `Proposer −$5.00 → Hunter +$5.00`, edge `REJECTED`, with tx hashes. Both values are read from events.
- **Buttons:** `Run careless proposal`, then `Run Hunter audit`.

### Priority 2: Tab "Strip" (Beat 2 hero), left column

- **"Why strip" header** (the video opening):
  - The selected pair's cost `c` and its net cost after stripping `n`.
  - A mini `$100` comparison: best single leg against the `pSpread` payout.
  - Everything is computed from fixture quotes through `math.ts`.
- **Pair selector:** fork fixture ladder pairs, each showing its computed efficiency.
- **Share input:** default `10`, minimum `5`.
- **`previewStrip` breakdown:**
  - Pair cost `c`, advance `a` (4 decimals), discount, fee (25 bps).
  - Net capital at risk `n`, efficiency `c / n`, payout multiple `1 / n`.
  - Each value has a source tooltip: `Onchain read`, `Fork fixture` or `Contract event`.
- **`Strip shares` button:** updates the trader's `USDC.e` and `pSpread` balances and shows a tx card.
- **Gasless unwind card:**
  - The trader signs `UnwindIntent` + permit with the demo signer; the Solver fills it.
  - "Trader gas spent" is read from the trader's native balance before and after, not typed in.
- **Settlement card:** `Resolve legs` (`/api/demo/resolve`), then `settleEdge`, then `claimSpread`, showing the realized payout.

### Priority 3: Tab "Stress Test" (Beat 3 hero)

Fixed crimson-outlined label: `COUNTERFACTUAL STRESS TEST · ANVIL FORK`.

- **A. 45% flash crash:**
  - Left card, `Model of price-based lending · 2x`: LTV climbs past the 77% threshold, then a `LIQUIDATED` stamp appears.
  - Right card, `PolyStrip pSpread · {computed}x efficiency`:
    - Shows `Liquidation price: none` and a `SURVIVED` stamp.
    - The position balance is read before and after the crash and shown unchanged.
- **B. Asymmetric 50/50 split:**
  - Button: `Force A = YES [1,0], B = 50/50 [1,1]`.
  - A waterfall computed by `settle()` and confirmed by contract reads:
    - Realized `$5.00` against `$10.00` owed on 10 pairs.
    - Junior absorbs `−$5.00`.
    - Senior share price stays `1.0000`.

### Priority 4: Tab "Agents" (telemetry)

- **Three agent cards (Discovery, Hunter, Solver):** address, `USDC.e` balance, bonds staked, fees or bounties earned, intents filled. All read from chain and events.
- **Event log:** a full-height `<TerminalLog>` of every protocol event.

**——— CUT LINE: build below only when Priorities 1–4 are done ———**

### Priority 5: Uniswap v4 exit panel (right column of "Strip", once the hook is deployed)

- **Vault bar:** Senior, Junior and idle buffer. Label it `Demo sandbox: $35 Senior / $15 Junior`; the production target is 10–15% Junior (PRD Section 3.3).
- **Utilization gauge and fee curve:** the curve plots the hook's fee function; the live dot is the hook's current fee, read from chain.
- **Swap:** `sPolyUSDC` amount, then a quote, then `Swap on Uniswap v4`.

---

## 6. Acceptance Checklist

- [ ] `pnpm --filter web dev` and `pnpm --filter web build` pass with zero TypeScript and ESLint errors.
- [ ] The background is the **real ReactBits `GradientASCII`** from `https://reactbits.dev/r/GradientASCII-TS-TW.json`, mounted once in the layout with the Section 2.1 props. `?bg=static` and `?bg=off` work.
- [ ] All seven Section 2.3 signature elements are used across the tabs.
- [ ] A 1280×720 screenshot of any tab reads as a neon terminal at a glance, and all text stays legible.
- [ ] Priorities 1–4 work end-to-end in mock mode and in fork mode through the same `protocol.ts` interface.
- [ ] Mock mode shows `MOCK DATA — NOT ONCHAIN` on every screen.
- [ ] No efficiency, advance, payout or gas figure is a literal in a component: `grep -rnE "7\.2x|9\.96|6\.9x|22\.1x" apps/web/src` returns nothing.
- [ ] The banner shows chain `31337`, and the wrong-network guard blocks writes.
- [ ] No private key except `NEXT_PUBLIC_DEMO_TRADER_KEY` (Anvil-only) is reachable from client code.
- [ ] Commits are small and touch only `apps/web/`.
