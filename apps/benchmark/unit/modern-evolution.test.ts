import { describe, expect, test } from 'bun:test';
import { EVOLUTION_FIDELITY_V1_SOURCE_TREES } from '@sibambo/provenance/policies/evolution-fidelity-v1';
import { admitHistoricalFile } from '../src/lib/research/historical-admission';
import { importHistoricalModel } from '../src/lib/research/historical-import';
import { embeddedEvolutionTree } from '../src/lib/research/simple-benchmark';
import { modernEvolutionFixture } from './helpers/modern-evolution-fixtures';
import { bytesFor, provenanceFor } from './helpers/research-fixtures';

describe('One-form modern Evolution reader and provenance', () => {
	for (const engine of ['e2', 'e3'] as const) {
		for (const profile of ['exact', 'visual', 'research'] as const) {
			test(engine + ' ' + profile + ' reads the pinned Ruby writer artifact and admits its bound receipt', async () => {
				const { artifact, name, provenance } = modernEvolutionFixture(engine, profile);
				const file = new File([Uint8Array.from(artifact)], name);
				const admitted = await admitHistoricalFile(file, engine, provenance);
				expect(admitted.provenance).toEqual(provenance);
				const imported = await importHistoricalModel(engine, new Uint8Array(admitted.buffer), name, admitted.profile);
				// The parity importer reports the embedded fidelity declaration as sourceProfile.
				expect(imported.diagnostics).toMatchObject({ sourceProfile: profile, format: engine === 'e2' ? 'canonical-v3' : 'cleanpkg' });
				// The one-form layer cross-checks the producer tree embedded in the artifact against the sidecar.
				expect(embeddedEvolutionTree(engine, admitted.buffer)).toBe(provenance.producer.sourceTreeSha256);
				expect(imported.appearance.assets).toHaveLength(1);
				expect(imported.scenes).toHaveLength(2);
				expect(imported.clipPlanes).toHaveLength(1);
				expect(imported.preparedRuntimeScene.groups.length).toBeGreaterThan(0);
			});
		}

		test(engine + ' fails closed on wrong tree or bytes and preserves legacy admission', async () => {
			const { artifact, name, provenance } = modernEvolutionFixture(engine, 'exact');
			const file = new File([Uint8Array.from(artifact)], name);
			const unknown = structuredClone(provenance);
			const legacyBytes = bytesFor(engine);
			const legacy = await provenanceFor(engine, legacyBytes);
			unknown.producer = { ...legacy.producer, sourceTreeSha256: 'f'.repeat(64) };
			const rejected = await admitHistoricalFile(file, engine, unknown, true);
			expect(rejected.provenance).toBeNull();
			expect(rejected.evidenceIssue).toContain('Unrecognized');
			const wrongHash = structuredClone(provenance);
			wrongHash.artifact.sha256 = 'f'.repeat(64);
			expect((await admitHistoricalFile(file, engine, wrongHash)).evidenceIssue).toContain('SHA-256');
			const wrongLength = structuredClone(provenance);
			wrongLength.artifact.bytes += 1;
			expect((await admitHistoricalFile(file, engine, wrongLength)).evidenceIssue).toContain('byte count');
			const legacyFile = new File([Uint8Array.from(legacyBytes)], 'legacy');
			expect((await admitHistoricalFile(legacyFile, engine, legacy)).provenance).toEqual(legacy);
			const forgedFallback = { ...legacy, producer: { ...legacy.producer, sourceTreeSha256: 'f'.repeat(64) } };
			expect((await admitHistoricalFile(legacyFile, engine, forgedFallback)).provenance).toBeNull();
			expect(EVOLUTION_FIDELITY_V1_SOURCE_TREES).toContain(provenance.producer.sourceTreeSha256);
		});
	}

	test('the embedded producer tree is absent or null for legacy and corrupt input, never guessed', async () => {
		const legacy = bytesFor('e2');
		expect(embeddedEvolutionTree('e2', Uint8Array.from(legacy).buffer)).toBeNull();
		expect(embeddedEvolutionTree('e3', Uint8Array.from(bytesFor('e3')).buffer)).toBeNull();
		expect(embeddedEvolutionTree('e2', new Uint8Array([1, 2, 3]).buffer)).toBeNull();
		expect(embeddedEvolutionTree('e3', new Uint8Array([1, 2, 3]).buffer)).toBeNull();
	});
});
