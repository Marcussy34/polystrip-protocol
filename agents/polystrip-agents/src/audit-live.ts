import { keccak256, toBytes, type Hex } from "viem";
import { auditImplicationPair, loadChainFixtures } from "@polystrip/shared";
import {
  CHAIN_ID,
  CHAIN_LABEL,
  assertRpcChain,
  readOnchainAncillaryData,
  readOnchainClarifications,
  readOnchainQuestionCreator,
} from "./clients.js";

/**
 * Read-only preflight: runs the deterministic parser on the LIVE onchain ancillaryData
 * (UmaCtfAdapter.questions(qid).ancillaryData) for the chain's clean / finalist / trap pairs,
 * confirms the fixture creator is the onchain question creator, and lists bulletin-board updates.
 * Sends no transactions.
 *
 * Usage: CHAIN_ID=137 POLYGON_RPC_URL=... pnpm --filter @polystrip/agents audit:live
 */
async function main() {
  await assertRpcChain();
  const fx = loadChainFixtures(CHAIN_ID);
  const { adapter, creator } = fx.questions;
  const pairs: Array<[string, { legA: string; legB: string; trapClass?: string } | undefined]> = [
    ["clean", fx.questions.cleanPair],
    ["finalist", fx.questions.finalistPair],
    ["dec5", fx.questions.dec5Pair],
    ["trap", fx.questions.trapPair],
  ];

  let failures = 0;
  const checkedQids = new Set<string>();
  for (const [label, ref] of pairs) {
    if (!ref) continue;
    const a = fx.market(ref.legA);
    const b = fx.market(ref.legB);
    const [ancA, ancB] = await Promise.all([
      readOnchainAncillaryData(adapter, a.questionId),
      readOnchainAncillaryData(adapter, b.questionId),
    ]);
    const edgeId = keccak256(toBytes(`${a.conditionId}:${b.conditionId}`)) as Hex;
    const res = auditImplicationPair(edgeId, ancA, ancB);
    const expectValid = label !== "trap";
    const ok = expectValid ? res.validImplication : !res.validImplication && res.trapClass === (ref.trapClass ?? "DATE_MISMATCH");
    if (!ok) failures++;
    console.log(
      JSON.stringify({
        chain: CHAIN_LABEL,
        pair: label,
        legs: `${ref.legA} => ${ref.legB}`,
        valid: res.validImplication,
        trapClass: res.trapClass ?? null,
        reason: res.reason,
        parsedA: res.parsedA && {
          strike: res.parsedA.strike,
          date: res.parsedA.closeDate,
          time: res.parsedA.closeTimeEt,
          src: `${res.parsedA.source} ${res.parsedA.pair} ${res.parsedA.candle}`,
          cmp: res.parsedA.comparator,
          obs: res.parsedA.observationType,
        },
        parsedB: res.parsedB && {
          strike: res.parsedB.strike,
          date: res.parsedB.closeDate,
          time: res.parsedB.closeTimeEt,
          src: `${res.parsedB.source} ${res.parsedB.pair} ${res.parsedB.candle}`,
          cmp: res.parsedB.comparator,
          obs: res.parsedB.observationType,
        },
        result: ok ? "PASS" : "FAIL",
      })
    );
    if (process.argv.includes("--verbose")) {
      console.log(`--- A (${ref.legA}) ---\n${ancA}\n--- B (${ref.legB}) ---\n${ancB}\n`);
    }

    for (const m of [a, b]) {
      if (checkedQids.has(m.questionId)) continue;
      checkedQids.add(m.questionId);
      const onchainCreator = await readOnchainQuestionCreator(adapter, m.questionId);
      const updates = await readOnchainClarifications(adapter, m.questionId, onchainCreator);
      const creatorOk = onchainCreator.toLowerCase() === creator.toLowerCase();
      if (!creatorOk) failures++;
      console.log(
        JSON.stringify({
          market: m.id,
          questionId: m.questionId,
          onchainCreator,
          fixtureCreatorMatches: creatorOk,
          bulletinUpdates: updates.length,
          ...(updates.length ? { updates: updates.map((u) => ({ ts: u.timestamp.toString(), text: u.update })) } : {}),
        })
      );
    }
  }

  console.log(failures === 0 ? "\nLive audit: all checks passed." : `\nLive audit: ${failures} check(s) failed.`);
  if (failures > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
