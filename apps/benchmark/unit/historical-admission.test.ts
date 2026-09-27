import { describe, expect, test } from 'bun:test';
import { admitHistoricalFile } from '../src/lib/research/historical-admission';
import { bytesFor, provenanceFor } from '../../../tests/research-fixtures';

const file = (bytes: Uint8Array, name = 'chosen-input.data') => new File([Uint8Array.from(bytes).buffer], name, { type: 'application/octet-stream' });

describe('Benchmark historical engine admission', () => {
	test('hash binds a sidecar to the selected engine artifact before parsing', async () => {
		const bytes = bytesFor('e1');
		const sidecar = await provenanceFor('e1', bytes);
		const admitted = await admitHistoricalFile(file(bytes), 'e1', sidecar);
		expect(admitted.provenance).toEqual(sidecar);
		expect(admitted.artifactSha256).toBe(sidecar.artifact.sha256);
		expect(admitted.buffer.byteLength).toBe(bytes.byteLength);
	});

	test('rejects another engine, unknown producer, wrong byte count and wrong hash', async () => {
		const bytes = bytesFor('e2');
		const valid = await provenanceFor('e2', bytes);
		await expect(admitHistoricalFile(file(bytes), 'e1', valid)).rejects.toThrow(/Wrong engine/);
		const unknown = await provenanceFor('e2', bytes, { producer: { label: 'unregistered producer', commitSha: 'f'.repeat(40) } });
		await expect(admitHistoricalFile(file(bytes), 'e2', unknown)).rejects.toThrow(/Unrecognized/);
		const wrongLength = structuredClone(valid); wrongLength.artifact.bytes += 1;
		await expect(admitHistoricalFile(file(bytes), 'e2', wrongLength)).rejects.toThrow(/byte count/);
		const wrongHash = structuredClone(valid); wrongHash.artifact.sha256 = '0'.repeat(64);
		await expect(admitHistoricalFile(file(bytes), 'e2', wrongHash)).rejects.toThrow(/SHA-256/);
	});

	test('rejects format spoofing by content even when the filename claims another engine', async () => {
		const bytes = bytesFor('e3');
		const sidecar = await provenanceFor('e2', bytes);
		await expect(admitHistoricalFile(file(bytes, 'historical.json'), 'e2', sidecar)).rejects.toThrow(/JSON/);
	});
});
