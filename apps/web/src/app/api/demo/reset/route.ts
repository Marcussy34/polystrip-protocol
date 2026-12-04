import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { MOCK, handle, mockResponse, rpc } from '@/lib/server/demo';

export const runtime = 'nodejs';

/** Reload the pre-warmed Anvil state dump (anvil_loadState). */
export async function POST() {
  return handle(async () => {
    if (MOCK) return mockResponse(['anvil_loadState']);
    const file = path.resolve(process.cwd(), process.env.ANVIL_STATE_DUMP ?? '../../anvil-state.json');
    const dump = (await readFile(file, 'utf8')).trim();
    await rpc('anvil_loadState', [dump.startsWith('0x') ? dump : JSON.parse(dump)]);
    return { mode: 'fork', txs: [] };
  });
}
