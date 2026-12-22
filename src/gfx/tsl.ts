import * as TSL from 'three/tsl';

/**
 * Shader-node functions, deliberately untyped. The published node types reject many valid
 * operator chains, so shader code goes through this one opening and everything else stays strict.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const T = TSL as any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type N = any;
