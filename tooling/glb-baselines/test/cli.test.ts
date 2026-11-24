import { describe, expect, test, setDefaultTimeout } from 'bun:test';
import Ajv2020 from 'ajv/dist/2020';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildJsonSchema } from '../src/json-schema';
import { validateManifest } from '../src/manifest';
import { parseGlb } from '../src/glb';
import { buildFixtureGlb } from '../src/synthetic-fixture';
import { templateManifest } from '../src/sample';
import { clone, fiveWayManifest } from './builders';

// Tests that spawn the real pinned CLI several times need more than Bun's 5 s default (slower on Windows runners).
// This must run in every file: Bun evaluates a shared module only once, so a call inside builders.ts reaches one file.
setDefaultTimeout(180_000);

const cli = join(import.meta.dir, '../src/cli.ts');
const run = (...args: string[]) => {
	const result = Bun.spawnSync([process.execPath, cli, ...args], { stdout: 'pipe', stderr: 'pipe' });
	return { code: result.exitCode, out: result.stdout.toString(), err: result.stderr.toString() };
};
const tmp = () => mkdtempSync(join(tmpdir(), 'glb-baselines-cli-'));

describe('command line', () => {
	test('validate exits 0 for a valid manifest and 1 with precise errors for an invalid one', async () => {
		const dir = tmp();
		const { manifest } = await fiveWayManifest();
		const good = join(dir, 'good.json'); writeFileSync(good, JSON.stringify(manifest));
		expect(run('validate', good)).toMatchObject({ code: 0 });
		const bad = clone(manifest); bad.families[0].conditions['bomc-exact'].sourceSha256 = 'e'.repeat(64);
		const badPath = join(dir, 'bad.json'); writeFileSync(badPath, JSON.stringify(bad));
		const result = run('validate', badPath);
		expect(result.code).toBe(1);
		expect(result.err).toContain('does not match the family source SKP SHA-256');
		writeFileSync(join(dir, 'broken.json'), '{nope');
		expect(run('validate', join(dir, 'broken.json')).code).toBe(1);
	});

	test('usage errors exit 2', () => {
		expect(run().code).toBe(2);
		expect(run('frobnicate').code).toBe(2);
		expect(run('convert').code).toBe(2);
		expect(run('plan', '--families', 'a', '--seed', 'x', '--out', tmp()).code).toBe(2);
	});

	test('evidence writes JSON and CSV and exits 1 when a claimed file is missing', async () => {
		const dir = tmp();
		const { manifest, conversion } = await fiveWayManifest();
		const path = join(dir, 'm.json'); writeFileSync(path, JSON.stringify(manifest));
		const ok = run('evidence', path, '--out', join(dir, 'out'));
		expect(ok.code).toBe(0);
		expect(JSON.parse(readFileSync(join(dir, 'out', 'evidence.json'), 'utf8')).summary.qualifiedFiveWay).toBe(1);
		expect(readFileSync(join(dir, 'out', 'evidence.csv'), 'utf8').startsWith('"familyId"')).toBe(true);
		const missing = run('evidence', path, '--out', join(dir, 'out2'), '--root', conversion.dir + '-nowhere');
		expect(missing.code).toBe(1);
	});

	test('convert on a corrupt Standard fails with exit 1 and a clear message', () => {
		const dir = tmp();
		writeFileSync(join(dir, 'bad.glb'), new Uint8Array(64));
		const result = run('convert', '--standard', join(dir, 'bad.glb'), '--out-dir', join(dir, 'o'));
		expect(result.code).not.toBe(0);
		expect(result.err).toContain('Standard GLB rejected');
	});

	test('convert, validate --root and plan work end to end on the synthetic fixture', async () => {
		const { conversion } = await fiveWayManifest();
		const dir = tmp();
		const result = run('convert', '--standard', conversion.standardPath, '--out-dir', join(dir, 'derived'), '--steps', 'meshopt,draco', '--legacy-meshopt');
		expect(result.code).toBe(0);
		expect(result.out).toContain('overall PASS');
		const fragments = JSON.parse(readFileSync(join(dir, 'derived', 'standard.manifest-fragments.json'), 'utf8'));
		expect(Object.keys(fragments)).toEqual(['glb-meshopt', 'glb-draco']);
		expect(fragments['glb-draco'].lineage.parentSha256).toBe(conversion.receipt.input.sha256);
		const planned = run('plan', '--families', 'a,b', '--seed', '3', '--out', join(dir, 'plan'));
		expect(planned.code).toBe(0);
		expect(JSON.parse(readFileSync(join(dir, 'plan', 'trial-plan.json'), 'utf8')).entries).toHaveLength(100);
		expect(run('plan', '--families', 'a', '--seed', '3', '--trials', '2', '--out', join(dir, 'p2')).code).not.toBe(0);
	});
});

describe('schema and committed samples', () => {
	const schemaPath = join(import.meta.dir, '../schema/corpus-manifest.v1.schema.json');
	const ajv = new Ajv2020({ strict: false, allErrors: true });
	const validate = ajv.compile(buildJsonSchema());

	test('the committed JSON Schema is exactly what the validator constants generate (no drift)', () => {
		expect(readFileSync(schemaPath, 'utf8').replace(/\r\n/g, '\n')).toBe(JSON.stringify(buildJsonSchema(), null, 2) + '\n');
	});

	test('valid manifests satisfy the structural schema and structural violations do not', async () => {
		const { manifest } = await fiveWayManifest();
		expect(validate(manifest)).toBe(true);
		expect(validate(templateManifest())).toBe(true);
		const missingGate = clone(manifest) as unknown as { families: Array<{ conditions: Record<string, { gates: Record<string, unknown> }> }> };
		delete missingGate.families[0].conditions['glb-draco'].gates.loading;
		expect(validate(missingGate)).toBe(false);
		const badHash = clone(manifest); badHash.families[0].conditions['glb-standard'].artifact!.sha256 = 'XYZ';
		expect(validate(badHash)).toBe(false);
		const badStatus = clone(manifest) as unknown as { families: Array<{ conditions: Record<string, { status: string }> }> };
		badStatus.families[0].conditions['bomc-exact'].status = 'MAYBE';
		expect(validate(badStatus)).toBe(false);
	});

	test('committed samples are the generated all-NOT_RUN template, its evidence and CSV', () => {
		const dir = tmp();
		expect(run('sample', '--out', dir).code).toBe(0);
		for (const name of ['family-template.not-run.manifest.json', 'family-template.not-run.evidence.json', 'family-template.not-run.evidence.csv']) {
			const normalize = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
			expect(normalize(join(import.meta.dir, '../samples', name))).toBe(normalize(join(dir, name)));
		}
		const evidence = JSON.parse(readFileSync(join(dir, 'family-template.not-run.evidence.json'), 'utf8'));
		expect(evidence.summary.conditionStatus).toEqual({ PASS: 0, FAIL: 0, NOT_RUN: 5 });
		expect(evidence.summary.qualifiedFiveWay).toBe(0);
	});
});

describe('committed synthetic toolchain sample', () => {
	const samples = join(import.meta.dir, '../samples');
	const committed = JSON.parse(readFileSync(join(samples, 'synthetic-fixture.manifest.json'), 'utf8'));

	test('validates, is public-synthetic, and can never be a five-way row', () => {
		expect(validateManifest(committed).ok).toBe(true);
		const family = committed.families[0];
		expect(family.permission.status).toBe('public-synthetic');
		expect(family.source.skp).toBeNull();
		expect(family.conditions['bomc-exact'].status).toBe('NOT_RUN');
		const evidence = JSON.parse(readFileSync(join(samples, 'synthetic-fixture.evidence.json'), 'utf8'));
		expect(evidence.summary.qualifiedFiveWay).toBe(0);
		expect(evidence.summary.gateStatus.loading).toEqual({ PASS: 0, FAIL: 0, NOT_RUN: 5 });
	});

	test('records the measured lossy result instead of a fidelity claim', () => {
		const { 'glb-meshopt': meshopt, 'glb-draco': draco } = committed.families[0].conditions;
		for (const row of [meshopt, draco]) {
			expect(row.gates.decodedGeometry.status).toBe('FAIL');
			expect(row.gates.decodedGeometry.measurements.positionDeviationMax).toBeGreaterThan(0);
			expect(row.gates.decodedGeometry.measurements.texturesByteIdentical).toBe(true);
			expect(row.compression.effectiveOperations.join(' ')).toContain('quantiz');
		}
		expect(meshopt.lineage.parentSha256).toBe(committed.families[0].conditions['glb-standard'].artifact.sha256);
	});

	test('its Standard GLB hash is reproducible from the public generator on this machine', async () => {
		expect(committed.families[0].conditions['glb-standard'].artifact.sha256).toBe(parseGlb(await buildFixtureGlb()).sha256);
	});

	test('regenerating the sample twice gives the same artifact hashes (derivation is deterministic)', () => {
		const regenerate = () => {
			const dir = tmp();
			expect(run('sample', '--out', dir, '--synthetic', '--work', join(dir, 'w')).code).toBe(0);
			const manifest = JSON.parse(readFileSync(join(dir, 'synthetic-fixture.manifest.json'), 'utf8'));
			return ['glb-standard', 'glb-meshopt', 'glb-draco'].map((id) => manifest.families[0].conditions[id].artifact.sha256);
		};
		expect(regenerate()).toEqual(regenerate());
	});
});
