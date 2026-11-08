import type { BenchmarkRun } from './types';

export const producerProfiles = ['exact', 'visual', 'research'] as const;
export type KnownProducerProfile = (typeof producerProfiles)[number];
export type ProducerProfile = KnownProducerProfile | 'UNKNOWN';

export function isKnownProducerProfile(value: unknown): value is KnownProducerProfile {
	return typeof value === 'string' && (producerProfiles as readonly string[]).includes(value);
}

/** Read the producer declaration from the decoded canonical document or CleanPKG manifest. */
export function historicalProducerProfile(document: unknown, engine: 'e2' | 'e3'): ProducerProfile | null {
	if (!isRecord(document) || document.evolution === undefined) return 'UNKNOWN';
	const value = document.evolution;
	if (!isRecord(value) || value.contract !== 'sibambo-evolution-fidelity-v1' || value.engine !== engine ||
		!isKnownProducerProfile(value.profile) ||
		typeof value.source_tree_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.source_tree_sha256) ||
		typeof value.historical_baseline_sha !== 'string' || !/^[a-f0-9]{40}$/.test(value.historical_baseline_sha)) {
		return null;
	}
	return value.profile;
}

/** Old historical observations used container labels as profile values. */
export function producerProfileForRun(run: BenchmarkRun): string {
	return run.producerProfile ?? (run.engine === 'e2' || run.engine === 'e3'
		? isKnownProducerProfile(run.profile) ? run.profile : 'UNKNOWN'
		: run.profile);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}
