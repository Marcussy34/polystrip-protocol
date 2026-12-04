import { keccak256, toHex } from 'viem';

/** Every fake hash is prefixed `mock:` (handoff §4.1). */
export const mockHash = (seed: string): string =>
  `mock:${keccak256(toHex(`${seed}:${Date.now()}:${Math.random()}`))}`;
