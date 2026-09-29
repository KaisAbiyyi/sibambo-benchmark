import { describe, expect, test } from 'bun:test';
import { admitE4File } from '../src/lib/research/e4-admission';
import { bytesFor, provenanceFor } from './helpers/research-fixtures';

const file = (bytes: Uint8Array) => new File([Uint8Array.from(bytes).buffer], 'sample.bomc', { type: 'application/octet-stream' });

describe('Benchmark E4 admission', () => {
	test('requires provenance before accepting a BOMC 1.2 artifact', async () => {
		const bytes = bytesFor('e4');
		await expect(admitE4File(file(bytes), undefined)).rejects.toThrow(/Provenance required/);
		const provenance = await provenanceFor('e4', bytes);
		const admitted = await admitE4File(file(bytes), provenance);
		expect(admitted.provenance).toEqual(provenance);
		expect(admitted.artifactSha256).toMatch(/^[a-f0-9]{64}$/);
	});

	test('rejects malformed or mismatched provenance instead of admitting a file-only run', async () => {
		const bytes = bytesFor('e4');
		const provenance = await provenanceFor('e4', bytes);
		const wrongHash = await provenanceFor('e4', bytes);
		wrongHash.artifact.sha256 = '0'.repeat(64);
		await expect(admitE4File(file(bytes), wrongHash)).rejects.toThrow(/SHA-256 mismatch/);
		await expect(admitE4File(file(bytes), { schema: 'wrong' })).rejects.toThrow(/Provenance required/);
	});

	test('still rejects a legacy BOMC version after provenance matches', async () => {
		const bytes = bytesFor('e4', 'legacyBomc');
		const provenance = await provenanceFor('e4', bytes);
		await expect(admitE4File(file(bytes), provenance)).rejects.toThrow(/BOMC 1\.2 only/);
	});
});
