import { NextResponse } from 'next/server';
import type { Address, Hex } from 'viem';
import { body, mainnetForbidden } from '@/lib/server/demo';
import { runSolverUnwind } from '@/lib/server/forkActions';

export const runtime = 'nodejs';

/** Exit Solver endpoint: fills trader's gasless EIP-712 UnwindIntent + ERC20Permit on IntentUnwindRouter. */
export async function POST(req: Request) {
  const forbidden = mainnetForbidden('unwind');
  if (forbidden) return forbidden;
  try {
    const payload = await body<{
      intent: { trader: Address; edgeId: Hex; spreadAmount: string; minUsdcOut: string; deadline: string; nonce: string };
      intentSig: Hex;
      permit: { deadline: string };
      permitSig: Hex;
    }>(req);
    const res = await runSolverUnwind(payload);
    return NextResponse.json(res);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
