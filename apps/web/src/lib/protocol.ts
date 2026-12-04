/**
 * apps/web/src/lib/protocol — the single interface for chain + agent I/O (handoff §4).
 * `protocol` is mockProtocol or forkProtocol depending on NEXT_PUBLIC_MOCK_MODE.
 */
import { MOCK_MODE } from './chain';
import { createForkProtocol } from './protocol/fork';
import { createMockProtocol } from './protocol/mock';
import type { Protocol } from './protocol/types';

export * from './protocol/types';

let instance: Protocol | null = null;
export function getProtocol(): Protocol {
  instance ??= MOCK_MODE ? createMockProtocol() : createForkProtocol();
  return instance;
}
