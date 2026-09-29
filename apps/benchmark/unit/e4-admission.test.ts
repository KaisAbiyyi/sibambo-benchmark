import { describe, expect, test } from 'bun:test';
import { admitE4File } from '../src/lib/research/e4-admission';
import { bytesFor, provenanceFor } from './helpers/research-fixtures';

const file = (bytes: Uint8Array) => new File([Uint8Array.from(bytes).buffer], 'sample.bomc', { type: 'application/octet-stream' });

describe('Benchmark E4 admission', () => {
	test('opens a valid BOMC 1.2 artifact as file-only without provenance JSON', async () => {
		const admitted = await admitE4File(file(bytesFor('e4')));
		expect(admitted.provenance).toBeNull();
		expect(admitted.evidenceIssue).toBeNull();
		expect(admitted.artifactSha256).toMatch(/^[a-f0-9]{64}$/);
	});

	test('upgrades to matched provenance only when the optional record matches the artifact', async () => {
		const bytes = bytesFor('e4');
		const provenance = await provenanceFor('e4', bytes);
		const admitted = await admitE4File(file(bytes), provenance);
		expect(admitted.provenance).toEqual(provenance);
		expect(admitted.evidenceIssue).toBeNull();
	});

	test('keeps a format-valid artifact file-only when the optional sidecar is malformed or mismatched', async () => {
		const bytes = bytesFor('e4');
		const wrongHash = await provenanceFor('e4', bytes);
		wrongHash.artifact.sha256 = '0'.repeat(64);
		const mismatch = await admitE4File(file(bytes), wrongHash);
		expect(mismatch.provenance).toBeNull();
		expect(mismatch.evidenceIssue).toMatch(/SHA-256/);
		const malformed = await admitE4File(file(bytes), { schema: 'wrong' });
		expect(malformed.provenance).toBeNull();
		expect(malformed.evidenceIssue).toBeTruthy();
	});

	test('still rejects a legacy BOMC version without consulting provenance', async () => {
		await expect(admitE4File(file(bytesFor('e4', 'legacyBomc')))).rejects.toThrow(/BOMC 1\.2 only/);
	});
});
