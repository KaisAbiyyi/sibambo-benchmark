import { sha256, validateProvenance } from '@sibambo/provenance';
import { EVOLUTION_FIDELITY_V1_POLICIES } from '@sibambo/provenance/policies/evolution-fidelity-v1';
import type { EngineFormat, ResearchProvenance } from '@sibambo/contracts';
import type { HistoricalEngine, HistoricalProfile } from './historical-import';

import { validateActiveProvenance, type ActiveAdmission } from './dual-profile';

const MAX_ARTIFACT_BYTES = 256 * 1024 * 1024;
const POLICIES: Record<HistoricalEngine, { format: EngineFormat; legacyProfiles: readonly HistoricalProfile[]; modernProfiles: readonly HistoricalProfile[]; producerSha: string }> = {
	e1: { format: 'tiered-json', legacyProfiles: ['visual', 'standard', 'full'], modernProfiles: ['visual', 'research', 'exact'], producerSha: 'abdc70bbfd176c481be4a6a3e71f4a9944d4faee' },
	e2: { format: 'canonical-v3', legacyProfiles: ['canonical'], modernProfiles: ['visual', 'research', 'exact'], producerSha: '657d8671a66a78d643935d891e5c8b07154b8948' },
	e3: { format: 'cleanpkg', legacyProfiles: ['cleanpkg'], modernProfiles: ['visual', 'research', 'exact'], producerSha: 'd245b6873a992c87f7647c6b816c13e6ab7815e0' }
};

export async function admitHistoricalFile(file: File, engine: HistoricalEngine, sidecar?: unknown, active?: ActiveAdmission) {
	const startedAt = performance.now();
	if (file.size <= 0 || file.size > MAX_ARTIFACT_BYTES) throw new Error('Historical artifact is empty or exceeds the 256 MiB limit.');
	const selected = POLICIES[engine];
	if (active && engine === 'e1') throw new Error('E1 is historical read-only.');
	const readStartedAt = performance.now();
	const buffer = await file.arrayBuffer();
	const fileReadMs = performance.now() - readStartedAt;
	const artifactSha256 = await sha256(buffer);
	const bytes = new Uint8Array(buffer);
	const gzip = isGzip(bytes);
	const zip = isZip(bytes);
	const bomc = hasMagic(bytes, [0x42, 0x4f, 0x4d, 0x43]);
	if (active && engine === 'e2' && !gzip) throw new Error('Active E2 requires gzip canonical JSON DAG.');
	if (engine === 'e1' && (gzip || zip || bomc || !startsWithJson(bytes))) throw new Error('E1 requires a tiered JSON document; container and binary format fallback is disabled.');
	if (engine === 'e2' && (zip || bomc || (!gzip && !startsWithJson(bytes)))) throw new Error('E2 requires canonical JSON v3 or gzip JSON.');
	if (engine === 'e3' && !zip) throw new Error('E3 requires a CleanPKG ZIP container.');
	let provenance: ResearchProvenance | null = null;
	let evidenceIssue: string | null = null;
	if (active || sidecar !== undefined) {
		try {
			const declaredProducer = (sidecar as { producer?: { sourceTreeSha256?: unknown } } | null)?.producer;
				const modern = typeof declaredProducer?.sourceTreeSha256 === 'string';
				const candidate = active ? validateActiveProvenance(sidecar, engine, active) : validateProvenance(sidecar, modern
					? EVOLUTION_FIDELITY_V1_POLICIES[engine]
					: { engine, format: selected.format, profiles: selected.legacyProfiles, producer: { commitSha: [selected.producerSha] } }) as ResearchProvenance;
			if (candidate.artifact.bytes !== file.size) throw new Error('Artifact byte count mismatch: provenance belongs to another file.');
			if (artifactSha256 !== candidate.artifact.sha256.toLowerCase()) throw new Error('Artifact SHA-256 mismatch: provenance belongs to another file.');
			provenance = candidate;
		} catch (cause) {
			if (active) throw cause;
			evidenceIssue = cause instanceof Error ? cause.message : 'The provenance sidecar could not be matched.';
		}
	}
	return {
		engine, profile: (provenance?.artifact.profile as HistoricalProfile | undefined) ?? (engine === 'e1' ? undefined : engine === 'e2' ? 'canonical' : 'cleanpkg'),
		buffer, provenance, evidenceIssue, artifactSha256, gzip,
		fileReadMs, admissionMs: Math.max(0, performance.now() - startedAt - fileReadMs)
	};
}

function hasMagic(bytes: Uint8Array, signature: number[]) { return signature.every((byte, index) => bytes[index] === byte); }
function isGzip(bytes: Uint8Array) { return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b; }
function isZip(bytes: Uint8Array) { return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && [0x03, 0x05, 0x07].includes(bytes[2]) && [0x04, 0x06, 0x08].includes(bytes[3]); }
function startsWithJson(bytes: Uint8Array) {
	const prefix = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.byteLength, 256))).replace(/^\uFEFF/, '').trimStart();
	return prefix.startsWith('{');
}
