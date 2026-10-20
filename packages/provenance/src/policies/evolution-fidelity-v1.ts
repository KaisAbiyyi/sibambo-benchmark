import type { EnginePolicy } from '../index';

/**
 * Explicit verified candidate Evolution runtime identities.
 * Keep this list explicit: modern E1-E3 provenance must never fall back to a
 * historical commit pin when its source-tree identity is unknown.
 *
 * Historical optimized runtime remains readable. The 2026-10-19 installed
 * Evolution lineup was independently inventory/manifest/RBZ/host verified;
 * registration is admission policy, not visual certification.
 */
export const EVOLUTION_FIDELITY_V1_SOURCE_TREES = [
	'70109a21c142a84a80ac7395ccb7e419a28e214ee0baa8acceaa9afa0da0dc48',
	'de4f463f5e2cac478fbcc2c9f815ea0b25abf6bba2dbd459fd0232e5d06e76d9'
] as const;

const modernProfiles = ['visual', 'research', 'exact'] as const;

export const EVOLUTION_FIDELITY_V1_POLICIES = {
	e1: {
		engine: 'e1', format: 'tiered-json', profiles: modernProfiles,
		producer: { sourceTreeSha256: EVOLUTION_FIDELITY_V1_SOURCE_TREES }
	},
	e2: {
		engine: 'e2', format: 'canonical-v3', profiles: modernProfiles,
		producer: { sourceTreeSha256: EVOLUTION_FIDELITY_V1_SOURCE_TREES }
	},
	e3: {
		engine: 'e3', format: 'cleanpkg', profiles: modernProfiles,
		producer: { sourceTreeSha256: EVOLUTION_FIDELITY_V1_SOURCE_TREES }
	}
} satisfies Record<'e1' | 'e2' | 'e3', EnginePolicy>;
