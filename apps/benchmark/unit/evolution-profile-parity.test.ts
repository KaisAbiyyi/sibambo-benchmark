import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'bun:test';
import { admitHistoricalFile } from '../src/lib/research/historical-admission';
import { importHistoricalModel, type HistoricalEngine, type HistoricalProfile } from '../src/lib/research/historical-import';

type FixtureRow = {
	engine: HistoricalEngine;
	profile: Extract<HistoricalProfile, 'visual' | 'research' | 'exact'>;
	file: string;
	bytes: number;
	sha256: string;
	sourceTreeSha256: string;
	occurrences: number;
	assets: number;
	scenes: number;
	clipPlanes: number;
};

const root = resolve(import.meta.dir, 'fixtures/evolution-profile-parity');
const manifest = JSON.parse(readFileSync(resolve(root, 'manifest.json'), 'utf8')) as {
	schemaVersion: string;
	sourceTreeSha256: string;
	rows: FixtureRow[];
};

describe('Ruby-written Evolution profile parity fixtures', () => {
	test('fixture ledger contains all 9 E1-E3 profile rows from one final producer tree', () => {
		expect(manifest.schemaVersion).toBe('sibambo-evolution-ruby-fixtures-v1');
		expect(manifest.sourceTreeSha256).toMatch(/^[a-f0-9]{64}$/);
		expect(manifest.rows).toHaveLength(9);
		expect(new Set(manifest.rows.map((row) => `${row.engine}:${row.profile}`)).size).toBe(9);
		expect(new Set(manifest.rows.map((row) => row.sourceTreeSha256))).toEqual(new Set([manifest.sourceTreeSha256]));
	});

	for (const row of manifest.rows) {
		test(`${row.engine.toUpperCase()} ${row.profile} imports Ruby writer output with appearance, scenes and final provenance`, async () => {
			const bytes = new Uint8Array(readFileSync(resolve(root, row.file)));
			expect(bytes.byteLength).toBe(row.bytes);
			expect(createHash('sha256').update(bytes).digest('hex')).toBe(row.sha256);

			const imported = await importHistoricalModel(row.engine, bytes, row.file, row.profile);
			expect(imported.diagnostics.sourceProfile).toBe(row.profile);
			expect(imported.appearance.assets).toHaveLength(row.assets);
			expect(imported.scenes).toHaveLength(row.scenes);
			expect(imported.clipPlanes).toHaveLength(row.clipPlanes);
			const textured = imported.appearance.materials.find((material) => Boolean(material.textureAsset));
			expect(textured?.baseColorRgba).toEqual([220, 180, 120, 255]);
			expect(textured?.textureAsset).toMatch(/^assets\/tex-[a-f0-9]{64}\.(?:png|jpg|webp)$/);
			expect(imported.preparedRuntimeScene.groups.reduce((sum, group) => sum + group.matrices.length / 16, 0)).toBeGreaterThanOrEqual(row.occurrences);

			const sidecar = {
				schema: 'sibambo-research-provenance-v1' as const,
				engine: row.engine,
				artifact: { sha256: row.sha256, bytes: row.bytes, format: row.engine === 'e1' ? 'tiered-json' : row.engine === 'e2' ? 'canonical-v3' : 'cleanpkg', profile: row.profile },
				producer: { label: 'Ruby Evolution fixture generator', sourceTreeSha256: row.sourceTreeSha256 },
				model: { id: 'evolution-ruby-fixture' },
				capture: { id: `${row.engine}-${row.profile}`, exportedAt: '2026-10-15T00:00:00Z', evidence: 'synthetic Ruby writer fixture', method: 'exporter-capture' as const }
			};
			const file = new File([bytes], row.file, { type: 'application/octet-stream' });
			const admitted = await admitHistoricalFile(file, row.engine, sidecar);
			expect(admitted.provenance?.producer.sourceTreeSha256).toBe(manifest.sourceTreeSha256);
			expect(admitted.profile).toBe(row.profile);
		});
	}
});
