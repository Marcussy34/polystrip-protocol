import { MOCK, handle, mockResponse } from '@/lib/server/demo';
import { runCarelessProposal } from '@/lib/server/forkActions';

export const runtime = 'nodejs';

/** Discovery agent with --careless (proposes Dec 5 => Dec 4 DATE_MISMATCH pair with a $5 bond). */
export async function POST() {
  return handle(() => (MOCK ? mockResponse(['proposeEdge']) : runCarelessProposal()));
}
