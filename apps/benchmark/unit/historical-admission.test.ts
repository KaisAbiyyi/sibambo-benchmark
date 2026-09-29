import { describe, expect, test } from 'bun:test';
import { admitHistoricalFile } from '../src/lib/research/historical-admission';
import { bytesFor, provenanceFor } from './helpers/research-fixtures';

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
});
