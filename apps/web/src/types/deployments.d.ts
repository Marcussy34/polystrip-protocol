/**
 * `@deployments` is resolved only by the webpack alias in next.config.ts, chosen by NEXT_PUBLIC_CHAIN_ID:
 * packages/shared/src/deployments.json (31337) or deployments.mainnet.json (137).
 * (A tsconfig `paths` entry would take precedence over the alias and pin the fork file.)
 */
declare module '@deployments' {
  import type { PolyStripDeployments } from '@polystrip/shared';
  const deployments: PolyStripDeployments;
  export default deployments;
}
