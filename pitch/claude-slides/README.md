# PolyStrip pitch deck (Claude Slides source)

This folder is a snapshot of the PolyStrip pitch deck built as a claude.ai Slides artifact.
The live, editable deck is the artifact itself. These files are kept for history and review.

- Artifact: https://claude.ai/artifact/RNP2Gq5MWuaryArATnkanZ
- Snapshot of artifact version `1796560085-e354` (Dec 6, 2026)
- Logo: the perforated-ticket mark from `apps/web/src/components/shell/TopNav.tsx`.
- Theme: matches `apps/web/src/app/globals.css` ("paper ledger": Spectral, IBM Plex Sans, IBM Plex Mono, 87/13 floor-spread rule)
- Positioning: a cash-stripping protocol for onchain prediction markets, with Polymarket as the first live integration.
- Editable export for anyone without Claude: [`../polystrip-pitch.pptx`](../polystrip-pitch.pptx) (PowerPoint, Keynote or Google Slides). It uses IBM Plex fonts; install them or the app substitutes a similar face.
- The pptx was exported from this same version (`1796560085-e354`).

## Files

- `deck.json`: slide order, sections and fonts.
- `deck.css`: shared styles for every slide.
- `slides/<id>.html`: one slide each. Speaker notes (voiceover, timing, sources) sit in each slide's `<aside>`.
- `assets/`: the Polymarket screenshots used on the problem slides.
- `assets/logos/`: venue and chain icons used on the roadmap slide.

## Slide order (sub-3-minute pitch, then Q&A appendix)

1. `cover`: title, "Cash-stripping protocol for prediction market spreads." (0:00)
2. `hook`: $1.8B onchain 7-day volume, $110,000 locked vs $10,000 at risk, "Why is a guaranteed dollar frozen?" (0:08)
3. `trap`: Problem 01, the capital trap (Polymarket ladder screenshot, plus "1M+ implication pairs" scale band) (0:10)
4. `fail`: Problem 02, why existing solutions fail (NegRisk, V2 Collateral Return, price-based loans) (0:24)
5. `english`: Problem 03, plain-English rules a contract can't read (Polymarket Rules screenshot, plus the 42.7% AI audit rate) (0:35)
6. `solution`: IS A / WHERE / AND (0:46)
7. `how`: architecture diagram (icons, contract and function names) (1:00)
8. `roadmap`: "Polymarket first. Every onchain market next." with venue logos; M3 is all 1.9M logical relations (1:08)
9. `demo`: "Demo." divider, with the live run sheet in its notes (1:17 to 2:47)
10. `close`: closing line (2:47 to 2:52)
11. `appx-compare`, `appx-fee`, `appx-upgrade`, `appx-sources`: appendix for Q&A only

## Image references

Slides load images from the artifact's asset store (`/_blob/<id>`). They map to the files here:

| Asset id in slides | File |
| --- | --- |
| `/_blob/8e2fc23f30cda9d14d0eebba5ba8ab91` | `assets/polymarket-pair-dec6.png` |
| `/_blob/49dda9a9d18d20e4a5babdb3007efafe` | `assets/polymarket-rules-traps-dec6.png` |
| `/_blob/22df73b724d676cb5ee445d0f1ee667e` | `assets/logos/polymarket.png` |
| `/_blob/7f62be6e1c07e644d4bf235bdb6df778` | `assets/logos/predict-fun.png` |
| `/_blob/03e42eec52e0c84fdd7c588eb7578339` | `assets/logos/opinion.png` |
| `/_blob/4f109e53aba36acd900e2275363bd0e3` | `assets/logos/overtime.png` |
| `/_blob/9b55ff4173a4d3410403c03c84e63e3a` | `assets/logos/limitless.png` |
| `/_blob/189ccfed628e66977a6c344eec9132a9` | `assets/logos/seer.png` |
| `/_blob/55efa08a84c2c98d2f7aaf74858dd310` | `assets/logos/myriad-markets.png` |
| `/_blob/dc84233793316e496270116f2f08d5be` | `assets/logos/polygon.png` |
| `/_blob/b6c3d9d7cf9e419b04925eec0516e3f9` | `assets/logos/base.png` |
| `/_blob/82db2db623f59e09e08a322f9a183bb3` | `assets/logos/gnosis.png` |
| `/_blob/b94a35dfb486a87af68560a89aa98c4b` | `assets/logos/chain-binance.png` |
| `/_blob/7b6b64e5536a9d14810e74075a9d4545` | `assets/logos/chain-abstract.png` |
| `/_blob/15b16d1b582c2b1ee3d15602c19d61e5` | `assets/logos/chain-optimism.png` |

Both screenshots were captured from polymarket.com on Dec 5, 2026. The pair image is cropped:
only the empty probability column was removed, and the two legs are ringed. The Rules image boxes the three fine-print traps in red.

Logos are each venue's or chain's own icon (site icons via Google's favicon service, or DefiLlama's
icon CDN). They name integration targets only: no partnership or affiliation is implied.

## Evidence

Every number in the deck traces to `PRD.md` Section 2 and Appendix A (Evidence Ledger),
an onchain read of `UmaCtfAdapter.questions()` on Polygon, the PolyStrip fork tests, venue docs
(Limitless and Seer both confirm the Gnosis Conditional Tokens Framework), or DefiLlama's
Prediction Market category (Dec 5, 2026; the hook's $1.8B excludes Kalshi, which is off-chain).
Each slide's speaker notes list its sources.

The problem slides also cite Shi and Zhai, arXiv:2610.23517 v4 (Table 4: 1,017,691 implication
relations on Polymarket; Table 3: 42.7% of AI-proposed pairs confirmed by both auditor models),
Polymarket's Collateral Return docs (it merges only YES and NO of the same market), and the
published terms of Gondor and PredMart (price-based loans that liquidate on price moves).
Prices in the screenshots will move: re-check before demo day.
