import type { EnginePolicy } from '../index.js';

/** Recorded consumer admission policy; it does not authenticate a producer signature. */
export const E4_PROVENANCE_POLICY_V1: EnginePolicy = {
	engine: 'e4',
	format: 'bomc-1.2',
	profiles: ['exact', 'research', 'visual'],
	producer: {
		sourceTreeSha256: [
			'70109a21c142a84a80ac7395ccb7e419a28e214ee0baa8acceaa9afa0da0dc48'
		]
	}
};
