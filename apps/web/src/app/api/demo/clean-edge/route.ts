import { MOCK, body, handle, mockResponse } from '@/lib/server/demo';
import { runCleanEdge } from '@/lib/server/forkActions';

export const runtime = 'nodejs';

/** Propose → warp past warmup (evm_increaseTime) → activate with a signed quote. */
export async function POST(req: Request) {
  const { pairId } = await body<{ pairId?: string }>(req);
  return handle(() => (MOCK ? mockResponse(['proposeEdge', 'activateEdge']) : runCleanEdge(pairId)));
}
