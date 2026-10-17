import type { EnginePolicy } from '../index';

/**
 * Final Evolution package identity for EVOLUTION-PROFILE-PARITY-001.
 * Keep this list explicit: modern E1-E3 provenance must never fall back to a
 * historical commit pin when its source-tree identity is unknown.
 *
 * This value is refreshed from the built package manifest during delivery.
 */
export const EVOLUTION_FIDELITY_V1_SOURCE_TREES = [
	'70109a21c142a84a80ac7395ccb7e419a28e214ee0baa8acceaa9afa0da0dc48'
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
