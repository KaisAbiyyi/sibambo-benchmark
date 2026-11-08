import { describe, expect, test } from 'bun:test';
import { admitHistoricalFile } from '../src/lib/research/historical-admission';
import { strToU8 } from 'fflate';
import {
	bytesFor,
	CURRENT_EVOLUTION_SOURCE_TREE_SHA256,
	evolutionCanonicalFixture,
	evolutionE1Fixture,
	provenanceFor,
	RESEARCH_FIXTURE_LABEL
} from './helpers/research-fixtures';

const file = (bytes: Uint8Array, name = 'chosen-input.data') => new File([Uint8Array.from(bytes).buffer], name, { type: 'application/octet-stream' });

describe('Benchmark historical engine admission', () => {
	for (const engine of ['e1', 'e2', 'e3'] as const) {
		test(`${engine.toUpperCase()} admits a valid route-specific artifact without a sidecar`, async () => {
			const admitted = await admitHistoricalFile(file(bytesFor(engine)), engine);
			expect(admitted.provenance).toBeNull();
			expect(admitted.evidenceIssue).toBeNull();
			expect(admitted.artifactSha256).toMatch(/^[a-f0-9]{64}$/);
			expect(admitted.profile).toBe(engine === 'e1' ? undefined : engine === 'e2' ? 'canonical' : 'cleanpkg');
		});
	}

	test('hash binds a sidecar to the selected engine artifact before parsing', async () => {
		const bytes = bytesFor('e1');
		const sidecar = await provenanceFor('e1', bytes);
		const admitted = await admitHistoricalFile(file(bytes), 'e1', sidecar);
		expect(admitted.provenance).toEqual(sidecar);
		expect(admitted.artifactSha256).toBe(sidecar.artifact.sha256);
		expect(admitted.buffer.byteLength).toBe(bytes.byteLength);
	});

	test('keeps the file-only admission when the optional sidecar has another engine, producer, byte count or hash', async () => {
		const bytes = bytesFor('e2');
		const valid = await provenanceFor('e2', bytes);
		const wrongEngine = await admitHistoricalFile(file(bytes), 'e1', valid);
		expect(wrongEngine.provenance).toBeNull();
		expect(wrongEngine.evidenceIssue).toMatch(/Wrong engine/);
		const unknown = await provenanceFor('e2', bytes, { producer: { label: 'unregistered producer', commitSha: 'f'.repeat(40) } });
		expect((await admitHistoricalFile(file(bytes), 'e2', unknown)).evidenceIssue).toMatch(/Unrecognized/);
		const wrongLength = structuredClone(valid); wrongLength.artifact.bytes += 1;
		expect((await admitHistoricalFile(file(bytes), 'e2', wrongLength)).evidenceIssue).toMatch(/byte count/);
		const wrongHash = structuredClone(valid); wrongHash.artifact.sha256 = '0'.repeat(64);
		expect((await admitHistoricalFile(file(bytes), 'e2', wrongHash)).evidenceIssue).toMatch(/SHA-256/);
	});

	test('rejects format spoofing by content even when the filename claims another engine', async () => {
		const bytes = bytesFor('e3');
		const sidecar = await provenanceFor('e2', bytes);
		await expect(admitHistoricalFile(file(bytes, 'historical.json'), 'e2', sidecar)).rejects.toThrow(/JSON/);
	});

	test('matches current E1 Evolution provenance by source-tree identity', async () => {
		const bytes = strToU8(JSON.stringify(evolutionE1Fixture('exact')));
		const sidecar = await provenanceFor('e1', bytes);
		sidecar.artifact.profile = 'exact';
		sidecar.producer = { label: RESEARCH_FIXTURE_LABEL, sourceTreeSha256: CURRENT_EVOLUTION_SOURCE_TREE_SHA256 };
		const admitted = await admitHistoricalFile(file(bytes, 'modern-e1.json'), 'e1', sidecar);
		expect(admitted.provenance).toEqual(sidecar);
		expect(admitted.profile).toBe('exact');
	});

	test('matches current E2 Evolution provenance and rejects another source tree', async () => {
		const bytes = strToU8(JSON.stringify(evolutionCanonicalFixture('research')));
		const sidecar = await provenanceFor('e2', bytes);
		sidecar.artifact.profile = 'research';
		sidecar.producer = { label: RESEARCH_FIXTURE_LABEL, sourceTreeSha256: CURRENT_EVOLUTION_SOURCE_TREE_SHA256 };
		const admitted = await admitHistoricalFile(file(bytes, 'modern-e2.json'), 'e2', sidecar);
		expect(admitted.provenance).toEqual(sidecar);
		expect(admitted.profile).toBe('research');

		const wrongTree = structuredClone(sidecar);
		wrongTree.producer = { label: RESEARCH_FIXTURE_LABEL, sourceTreeSha256: 'f'.repeat(64) };
		const fallback = await admitHistoricalFile(file(bytes, 'modern-e2.json'), 'e2', wrongTree);
		expect(fallback.provenance).toBeNull();
		expect(fallback.evidenceIssue).toMatch(/producer/i);
	});

	for (const engine of ['e1', 'e2', 'e3'] as const) {
		test(`${engine.toUpperCase()} admits the installed corrective runtime identity only with valid profile and artifact evidence`, async () => {
			const bytes = bytesFor(engine);
			const sidecar = await provenanceFor(engine, bytes);
			sidecar.producer = {
				label: 'Evolution corrective candidate 2026-10-19',
				sourceTreeSha256: 'de4f463f5e2cac478fbcc2c9f815ea0b25abf6bba2dbd459fd0232e5d06e76d9'
			};
			sidecar.artifact.profile = 'exact';
			const input = file(bytes, `current-${engine}.data`);
			const accepted = await admitHistoricalFile(input, engine, sidecar);
			expect(accepted.provenance?.producer.sourceTreeSha256).toBe(sidecar.producer.sourceTreeSha256);
			expect(accepted.profile).toBe('exact');

			const wrongTree = structuredClone(sidecar);
			wrongTree.producer.sourceTreeSha256 = 'f'.repeat(64);
			expect((await admitHistoricalFile(input, engine, wrongTree)).provenance).toBeNull();
			const wrongProfile = structuredClone(sidecar);
			wrongProfile.artifact.profile = 'standard';
			expect((await admitHistoricalFile(input, engine, wrongProfile)).provenance).toBeNull();
			const wrongHash = structuredClone(sidecar);
			wrongHash.artifact.sha256 = '0'.repeat(64);
			expect((await admitHistoricalFile(input, engine, wrongHash)).provenance).toBeNull();
		});
	}
});
