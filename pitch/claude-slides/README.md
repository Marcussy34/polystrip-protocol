# PolyStrip pitch deck (Claude Slides source)

This folder is a snapshot of the PolyStrip pitch deck built as a claude.ai Slides artifact.
The live, editable deck is the artifact itself. These files are kept for history and review.

- Artifact: https://claude.ai/artifact/RNP2Gq5MWuaryArATnkanZ
- Snapshot of artifact version `1796460625-2363` (Dec 5, 2026)
- Theme: matches `apps/web/src/app/globals.css` ("paper ledger": Spectral, IBM Plex Sans, IBM Plex Mono, 87/13 floor-spread rule)

## Files

- `deck.json`: slide order, sections and fonts.
- `deck.css`: shared styles for every slide.
- `slides/<id>.html`: one slide each. Speaker notes (voiceover, timing, sources) sit in each slide's `<aside>`.
- `assets/`: the Polymarket screenshots used on the problem slides.

## Slide order (sub-3-minute pitch, then Q&A appendix)

1. `cover`: title
2. `hook`: "Why is a guaranteed dollar frozen?"
3. `trap`: Problem 01, the capital trap (Polymarket ladder screenshot)
4. `fail`: Problem 02, why existing solutions fail
5. `english`: Problem 03, why smart contracts alone can't fix it (Polymarket Rules screenshot)
6. `solution`: IS A / WHERE / AND
7. `how`: architecture diagram (icons, contract and function names)
8. `demo`: "Demo." divider, with the live run sheet in its notes
9. `close`: closing line
10. `appx-compare`, `appx-fee`, `appx-upgrade`, `appx-sources`: appendix for Q&A only

## Image references

Slides load images from the artifact's asset store (`/_blob/<id>`). They map to the files here:

| Asset id in slides | File |
| --- | --- |
| `/_blob/8e2fc23f30cda9d14d0eebba5ba8ab91` | `assets/polymarket-pair-dec6.png` |
| `/_blob/47bd48fc5c96f4c292307d13aae3c206` | `assets/polymarket-rules-traps-dec6.png` |

Both screenshots were captured from polymarket.com on Dec 5, 2026. The pair image is cropped:
only the empty probability column was removed, and the two legs are ringed.

## Evidence

Every number in the deck traces to `PRD.md` Section 2 and Appendix A (Evidence Ledger),
an onchain read of `UmaCtfAdapter.questions()` on Polygon, or the PolyStrip fork tests.
Each slide's speaker notes list its sources. Prices in the screenshots will move: re-check before demo day.
