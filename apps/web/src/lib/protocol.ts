/**
 * apps/web/src/lib/protocol — the single interface for chain + agent I/O (handoff §4).
 * `protocol` is mockProtocol or the onchain protocol (fork 31337 or mainnet 137, NEXT_PUBLIC_CHAIN_ID)
 * depending on NEXT_PUBLIC_MOCK_MODE.
 */
import { MOCK_MODE } from './chain';
import { createOnchainProtocol } from './protocol/onchain';
import { createMockProtocol } from './protocol/mock';
import type { Protocol } from './protocol/types';

export * from './protocol/types';

let instance: Protocol | null = null;
export function getProtocol(): Protocol {
  instance ??= MOCK_MODE ? createMockProtocol() : createOnchainProtocol();
  return instance;
}
