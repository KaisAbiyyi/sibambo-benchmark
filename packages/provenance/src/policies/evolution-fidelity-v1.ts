import type { EnginePolicy } from '../index.js';

// E2/E3 identity pins from parity commit 3f9d26ff8ee45d87cb8e9dada2037ea559732e36.
// These identify admitted producer trees. They do not certify native export fidelity.
export const EVOLUTION_FIDELITY_V1_SOURCE_TREES = [
	'70109a21c142a84a80ac7395ccb7e419a28e214ee0baa8acceaa9afa0da0dc48',
	'de4f463f5e2cac478fbcc2c9f815ea0b25abf6bba2dbd459fd0232e5d06e76d9'
] as const;

const profiles = ['visual', 'research', 'exact'] as const;

export const EVOLUTION_FIDELITY_V1_POLICIES = {
	e2: { engine: 'e2', format: 'canonical-v3', profiles, producer: { sourceTreeSha256: EVOLUTION_FIDELITY_V1_SOURCE_TREES } },
	e3: { engine: 'e3', format: 'cleanpkg', profiles, producer: { sourceTreeSha256: EVOLUTION_FIDELITY_V1_SOURCE_TREES } }
} satisfies Record<'e2' | 'e3', EnginePolicy>;
