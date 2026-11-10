import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { BomcLoader } from '../../../packages/e4-import/src/bomc-loader';
import { admitE4File } from '../src/lib/research/e4-admission';

/**
 * These two files were written by the CURRENT producer code (sibambo-bom-engine-plugin `BOMCWriter.write`, profiles :exact and :visual)
 * from that repository's own `examples/model-eval-json-v1-small.json`; nothing here is hand-built. They prove the web app accepts the producer's
 * wire output. They do NOT prove real SketchUp captures (textures, scenes, large models) — that stays an owner-side gate.
 */
const producerBytes = (profile: 'EXACT' | 'VISUAL') => Buffer.from(readFileSync(new URL(`../tests/fixtures/producer/small__SIBAMBO-BOMC__${profile}.bomc.b64`, import.meta.url), 'utf8'), 'base64');
const load = (profile: 'EXACT' | 'VISUAL') => {
	const bytes = producerBytes(profile);
	return new File([Uint8Array.from(bytes).buffer], `small__SIBAMBO-BOMC__${profile}.bomc`, { type: 'application/octet-stream' });
};

describe('Benchmark accepts output of the current BOMC producer', () => {
	for (const profile of ['EXACT', 'VISUAL'] as const) {
		test(`${profile}: admitted as a valid BOMC 1.2 file and read as ${profile.toLowerCase()}`, async () => {
			const admitted = await admitE4File(load(profile));
			expect(admitted.evidenceIssue).toBeNull();
			expect(admitted.provenance).toBeNull(); // the producer writes no provenance sidecar; the file is honestly file-only
			expect(admitted.artifactSha256).toMatch(/^[a-f0-9]{64}$/);
			const bytes = producerBytes(profile);
			const model = await new BomcLoader().load(Uint8Array.from(bytes).buffer, `small__${profile}.bomc`);
			expect(model.encodingContract?.profile).toBe(profile.toLowerCase()); // the embedded profile, not the file name, drives the selection check
			expect(model.counts.faces).toBeGreaterThan(0);
		});
	}
});
