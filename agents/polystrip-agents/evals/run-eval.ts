import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { keccak256, toBytes } from "viem";
import {
  auditImplicationPair,
  computePolymarketTakerFeeUsd,
  evaluateRuleOnWorld,
  evaluateUnwindProfitability,
} from "@polystrip/shared";

interface EvalRow {
  id: string;
  valid: boolean;
  expectedTrap?: string;
  clarificationChanged?: boolean;
  ancillaryA: string;
  ancillaryB: string;
}

const dir = path.dirname(fileURLToPath(import.meta.url));
const lines = fs
  .readFileSync(path.join(dir, "pairs.jsonl"), "utf8")
  .trim()
  .split("\n")
  .map((l) => JSON.parse(l) as EvalRow);

let passed = 0;
let failed = 0;

const SAME_CANDLE_TRAPS = new Set(["DIRECTION", "COMPARATOR_MISMATCH", "TOUCH_VS_CLOSE"]);

for (const row of lines) {
  const edgeId = keccak256(toBytes(row.id));
  const res = auditImplicationPair(edgeId, row.ancillaryA, row.ancillaryB, {
    clarificationChanged: row.clarificationChanged,
  });

  let ok =
    res.validImplication === row.valid &&
    (!row.expectedTrap || res.trapClass === row.expectedTrap);

  if (!row.valid) {
    ok =
      ok &&
      res.witness !== undefined &&
      row.ancillaryA.includes(res.witness.quotes.a) &&
      row.ancillaryB.includes(res.witness.quotes.b);

    // Witness world consistency check:
    // 1. Same-candle traps must emit exactly 1 world point (never two conflicting closes for the same candle).
    // 2. For binary counterexamples (resolves.b === "NO" and not CLARIFICATION_DRIFT), evaluating rule A and B on world must yield A=YES, B=NO.
    if (ok && res.witness && res.parsedA && res.parsedB) {
      if (SAME_CANDLE_TRAPS.has(res.witness.trapClass)) {
        ok = ok && res.witness.world.length === 1;
      }
      if (res.witness.resolves.b === "NO" && res.witness.trapClass !== "CLARIFICATION_DRIFT") {
        const evalA = evaluateRuleOnWorld(res.parsedA, res.witness.world);
        const evalB = evaluateRuleOnWorld(res.parsedB, res.witness.world);
        ok = ok && evalA === "YES" && evalB === "NO";
      }
    }
  }

  if (ok) {
    passed++;
    console.log(
      `[PASS] ${row.id} -> valid=${res.validImplication} trap=${res.trapClass ?? "none"} worldPts=${res.witness?.world.length ?? 0}`
    );
  } else {
    failed++;
    console.error(`[FAIL] ${row.id} -> got valid=${res.validImplication} trap=${res.trapClass}`, res);
  }
}

// Verify Appendix C Table C3 Polymarket Taker Fee Golden Vectors
const feeCases: Array<[number, number, number]> = [
  [10, 0.5, 0.025],
  [10, 0.19, 0.01539],
  [10, 0.946, 0.0051084],
  [10, 0.99, 0.00099],
  [100, 0.2, 0.16],
];

for (const [shares, p, expected] of feeCases) {
  const actual = computePolymarketTakerFeeUsd(shares, p, 0.01);
  if (Math.abs(actual - expected) < 1e-6) {
    passed++;
    console.log(`[PASS] fee(${shares}, ${p}) = $${actual.toFixed(5)}`);
  } else {
    failed++;
    console.error(`[FAIL] fee(${shares}, ${p}) expected ${expected}, got ${actual}`);
  }
}

// Verify Exit Solver declines unprofitable unwind
const badUnwind = evaluateUnwindProfitability({
  spreadAmount: 10_000_000n,
  bidYesB: 190_000n,
  bidNoA: 946_000n,
  minUsdcOut: 1_500_000n,
});
if (!badUnwind.profitable) {
  passed++;
  console.log("[PASS] solver declines unprofitable unwind intent");
} else {
  failed++;
  console.error("[FAIL] solver accepted unprofitable unwind");
}

console.log(`\nEval Summary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
