import type { Hex } from 'viem';
import type { SignedUnwind } from './protocol/types';

/**
 * Exact JSON accepted by the mainnet Solver CLI (`solver --intent <file|->`):
 * { intent: { trader, edgeId, spreadAmount, minUsdcOut, deadline, nonce }, intentSig, permitSig: { deadline, v, r, s } }
 * with bigints as decimal strings.
 */
export function solverIntentJson(s: SignedUnwind): string {
  const sig = s.permitSig.slice(2);
  const r = `0x${sig.slice(0, 64)}` as Hex;
  const sv = `0x${sig.slice(64, 128)}` as Hex;
  let v = parseInt(sig.slice(128, 130), 16);
  if (v < 27) v += 27;
  return JSON.stringify(
    { intent: s.intent, intentSig: s.intentSig, permitSig: { deadline: s.permit.deadline, v, r, s: sv } },
    null,
    2,
  );
}
