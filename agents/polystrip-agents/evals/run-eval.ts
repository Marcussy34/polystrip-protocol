import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { keccak256, toBytes } from "viem";
import {
  auditImplicationPair,
  computePolymarketTakerFeeUsd,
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

for (const row of lines) {
  const edgeId = keccak256(toBytes(row.id));
  const res = auditImplicationPair(edgeId, row.ancillaryA, row.ancillaryB, {
    clarificationChanged: row.clarificationChanged,
  });

  const ok =
    res.validImplication === row.valid &&
    (!row.expectedTrap || res.trapClass === row.expectedTrap) &&
    (row.valid ||
      (res.witness !== undefined &&
        row.ancillaryA.includes(res.witness.quotes.a) &&
        row.ancillaryB.includes(res.witness.quotes.b)));

  if (ok) {
    passed++;
    console.log(`[PASS] ${row.id} -> valid=${res.validImplication} trap=${res.trapClass ?? "none"}`);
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
  minUsdcOut: 1_500_000n, // demands more than max $1.34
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
