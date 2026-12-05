import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadChainFixtures, type PairQuote } from "@polystrip/shared";
import { fetchLivePairQuote } from "./polymarket.js";

/**
 * Captures live Polymarket top-of-book quotes for the mainnet clean, finalist and Dec 5 pairs and writes
 * packages/shared/src/fixtures/mainnet-quotes.json (the snapshot fallback used when the live API is down).
 * Read-only: public Gamma + CLOB APIs, no chain writes.
 *
 * Usage: pnpm --filter @polystrip/agents quotes:snapshot [-- --print]
 */
async function main() {
  const printOnly = process.argv.includes("--print");
  const fx = loadChainFixtures(137);
  const refs = [fx.questions.cleanPair, fx.questions.finalistPair, fx.questions.dec5Pair].filter(Boolean) as Array<{
    legA: string;
    legB: string;
  }>;

  const pairs: Record<string, PairQuote> = {};
  for (const ref of refs) {
    const a = fx.market(ref.legA);
    const b = fx.market(ref.legB);
    const q = await fetchLivePairQuote(a.conditionId, b.conditionId);
    pairs[`${ref.legA}=>${ref.legB}`] = q;
    const sum = (q.askYesB + q.askNoA) / 1e6;
    console.log(
      `${ref.legA}=>${ref.legB}  askYesB=${q.askYesB} askNoA=${q.askNoA} (sum $${sum.toFixed(3)})  bidYesB=${q.bidYesB} bidNoA=${q.bidNoA}`
    );
  }

  const out = {
    _note:
      "Snapshot of live Polymarket top-of-book for Polygon Mainnet edges A => B (YES of leg B, NO of leg A). 6-dec prices. Fallback only: agents fetch live Gamma/CLOB quotes first. Regenerate with `pnpm --filter @polystrip/agents quotes:snapshot`.",
    chainId: 137,
    capturedAt: new Date().toISOString(),
    source: "https://clob.polymarket.com/book (token ids via https://gamma-api.polymarket.com/markets?condition_ids=...)",
    feeSchedule: { rate: 0.01, exponent: 1, takerOnly: true },
    pairs,
  };

  if (printOnly) {
    console.log(JSON.stringify(out, null, 2));
    return;
  }
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const target = path.resolve(dir, "../../../packages/shared/src/fixtures/mainnet-quotes.json");
  fs.writeFileSync(target, JSON.stringify(out, null, 2) + "\n");
  console.log(`wrote ${target}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
