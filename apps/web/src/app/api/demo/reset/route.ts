import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { MOCK, handle, mockResponse, rpc, mainnetForbidden } from '@/lib/server/demo';
import { IS_LIVE_MARKETS } from '@/lib/marketSet';

export const runtime = 'nodejs';

/**
 * Instant fork reset via evm_revert to the post-deploy snapshot saved by scripts/deploy-fork.sh
 * (live-market fork: scripts/deploy-live-fork.sh -> .live-fork-snapshot-id),
 * immediately re-taking a fresh evm_snapshot so Reset can be clicked repeatedly.
 */
export async function POST() {
  const forbidden = mainnetForbidden('reset');
  if (forbidden) return forbidden;
  return handle(async () => {
    if (MOCK) return mockResponse(['evm_revert']);
    const root = path.resolve(process.cwd(), process.env.REPO_ROOT ?? '../..');
    const snapFile = path.join(root, IS_LIVE_MARKETS ? '.live-fork-snapshot-id' : '.fork-snapshot-id');
    const snapId = (await readFile(snapFile, 'utf8')).trim();
    const ok = await rpc<boolean>('evm_revert', [snapId]);
    if (!ok) throw new Error(`evm_revert(${snapId}) returned false — re-run ./scripts/${IS_LIVE_MARKETS ? 'deploy-live-fork' : 'deploy-fork'}.sh`);
    const nextSnap = await rpc<string>('evm_snapshot', []);
    await writeFile(snapFile, `${nextSnap}\n`, 'utf8');
    return { mode: 'fork', txs: [], data: { revertedTo: snapId, nextSnapshot: nextSnap } };
  });
}
