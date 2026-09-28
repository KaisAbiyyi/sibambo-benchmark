import { isBomcBuffer } from '@sibambo/e4-import/container';
import { sha256, validateProvenance } from '@sibambo/provenance';
import { E4_PROVENANCE_POLICY_V1 } from '@sibambo/provenance/policies/e4-v1';
import type { ResearchProvenance } from '@sibambo/contracts';

const MAX_ARTIFACT_BYTES = 256 * 1024 * 1024;

export async function admitE4File(file: File, sidecar?: unknown) {
	const startedAt = performance.now();
	if (file.size <= 0 || file.size > MAX_ARTIFACT_BYTES) throw new Error('E4 artifact is empty or exceeds the 256 MiB limit.');
	const readStartedAt = performance.now();
	const buffer = await file.arrayBuffer();
	const fileReadMs = performance.now() - readStartedAt;
	const artifactSha256 = await sha256(buffer);
	if (!isBomcBuffer(buffer)) throw new Error('Benchmark E4 accepts BOMC 1.2 only. No compatibility fallback is available.');
	const header = new DataView(buffer);
	if (header.getUint16(8, true) !== 1 || header.getUint16(10, true) !== 2) throw new Error('Benchmark E4 accepts BOMC 1.2 only; legacy versions are rejected.');
	let provenance: ResearchProvenance | null = null;
	let evidenceIssue: string | null = null;
	if (sidecar !== undefined) {
		try {
			const candidate = validateProvenance(sidecar, E4_PROVENANCE_POLICY_V1) as ResearchProvenance;
			if (candidate.artifact.bytes !== file.size) throw new Error('Artifact byte count mismatch: provenance belongs to another file.');
			if (artifactSha256 !== candidate.artifact.sha256.toLowerCase()) throw new Error('Artifact SHA-256 mismatch: provenance belongs to another file.');
			provenance = candidate;
		} catch (cause) {
			evidenceIssue = cause instanceof Error ? cause.message : 'The provenance sidecar could not be matched.';
		}
	}
	return { buffer, provenance, evidenceIssue, artifactSha256, fileReadMs, admissionMs: Math.max(0, performance.now() - startedAt - fileReadMs) };
}
