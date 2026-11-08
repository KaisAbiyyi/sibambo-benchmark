import { describe, expect, test, setDefaultTimeout } from 'bun:test';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildEvidence, evidenceCsv, EVIDENCE_CSV_HEADERS } from '../src/evidence';
import { csvCell } from '../src/csv';
import { sha256Hex } from '../src/hash';
import { verifyFiles } from '../src/verify';
import { templateManifest } from '../src/sample';
import { clone, fiveWayManifest } from './builders';

// Tests that spawn the real pinned CLI several times need more than Bun's 5 s default (slower on Windows runners).
// This must run in every file: Bun evaluates a shared module only once, so a call inside builders.ts reaches one file.
setDefaultTimeout(180_000);

describe('machine-readable evidence', () => {
	test('a complete family reaches five-way PASS while uncollected gates stay NOT_RUN', async () => {
		const { manifest } = await fiveWayManifest();
		const evidence = buildEvidence(manifest);
		expect(evidence.provisional).toBe(true);
		expect(evidence.summary).toMatchObject({ families: 1, qualifiedFiveWay: 1, conditionStatus: { PASS: 5, FAIL: 0, NOT_RUN: 0 } });
		expect(evidence.summary.gateStatus.loading).toEqual({ PASS: 0, FAIL: 0, NOT_RUN: 5 });
		const standard = evidence.rows.find((row) => row.condition === 'glb-standard')!;
		const meshopt = evidence.rows.find((row) => row.condition === 'glb-meshopt')!;
		expect(standard.ratioToStandard).toBe(1);
		expect(meshopt.ratioToStandard).toBeCloseTo(meshopt.bytes! / standard.bytes!, 12);
		expect(meshopt.ratioToStandard!).toBeLessThan(1);
		expect(meshopt.ratioToSourceSkp).toBeCloseTo(meshopt.bytes! / manifest.families[0].source.skp!.bytes, 12);
		expect(meshopt.extensionsObserved).toContain('EXT_meshopt_compression');
		expect(evidence.rows.every((row) => row.fileCheck === 'NOT_RUN' && row.loading.cold.fullyReadyMs === null)).toBe(true);
	});

	test('partial five-way sets are never counted as qualified and name what is missing', async () => {
		const { manifest } = await fiveWayManifest();
		const partial = clone(manifest);
		partial.families[0].conditions['bomc-visual'] = { ...partial.families[0].conditions['bomc-visual'], status: 'NOT_RUN', reason: 'Visual export pending.', artifact: null, sourceSha256: null, producer: null };
		const evidence = buildEvidence(partial);
		expect(evidence.summary.qualifiedFiveWay).toBe(0);
		expect(evidence.families[0].fiveWay).toMatchObject({ status: 'NOT_RUN', passConditions: 4, missing: ['bomc-visual'] });
		expect(evidence.families[0].fiveWay.reason).toContain('Partial set');
		const failed = clone(manifest);
		failed.families[0].conditions['glb-draco'] = { ...failed.families[0].conditions['glb-draco'], status: 'FAIL', reason: 'Draco encoder failed.' };
		expect(buildEvidence(failed).families[0].fiveWay.status).toBe('FAIL');
	});

	test('loading statistics come only from recorded trials and flag insufficient repeats', async () => {
		const { manifest } = await fiveWayManifest();
		const next = clone(manifest);
		const trials = [100, 120, 110].map((value, index) => ({ mode: 'cold' as const, order: index + 1, firstMeaningfulFrameMs: value, fullyReadyMs: value + 40 }));
		next.families[0].conditions['glb-standard'].gates.loading = { status: 'FAIL', reason: 'Only three cold trials were collected.', trials };
		const row = buildEvidence(next).rows.find((item) => item.condition === 'glb-standard')!;
		expect(row.loading).toMatchObject({ coldTrials: 3, warmTrials: 0, meetsMinimumTrials: false });
		expect(row.loading.cold.firstMeaningfulFrameMs).toEqual({ n: 3, median: 110, min: 100, max: 120 });
		expect(row.loading.warm.firstMeaningfulFrameMs).toBeNull();
	});

	test('CSV marks every unmeasured cell as NOT_RUN and never as zero', () => {
		const csv = evidenceCsv(buildEvidence(templateManifest()));
		const [header, first] = csv.trim().split('\r\n');
		expect(header.split(',')).toHaveLength(EVIDENCE_CSV_HEADERS.length);
		const cells = first.slice(1, -1).split('","');
		expect(cells).toHaveLength(EVIDENCE_CSV_HEADERS.length);
		const at = (name: string) => cells[EVIDENCE_CSV_HEADERS.indexOf(name as never)];
		// Trial counts are true counts of what was collected (none). Every measurement is the explicit NOT_RUN marker, never 0.
		expect([at('coldTrials'), at('warmTrials')]).toEqual(['0', '0']);
		for (const name of ['bytes', 'sha256', 'ratioToStandard', 'ratioToSourceSkp', 'coldMedianFirstMeaningfulFrameMs', 'coldMedianFullyReadyMs', 'warmMedianFirstMeaningfulFrameMs', 'warmMedianFullyReadyMs', 'size', 'decodedGeometry', 'loading', 'rendering', 'analyticalPreservation', 'architectReview']) {
			expect(at(name)).toBe('NOT_RUN');
		}
	});

	test('CSV neutralizes spreadsheet formula injection from free text while keeping negative numbers numeric', async () => {
		expect(csvCell('=HYPERLINK("http://evil","x")')).toBe(`"'=HYPERLINK(""http://evil"",""x"")"`);
		expect(csvCell('+1+1')).toBe(`"'+1+1"`);
		expect(csvCell('@SUM(A1)')).toBe(`"'@SUM(A1)"`);
		expect(csvCell('-2+3')).toBe(`"'-2+3"`);
		expect(csvCell('\t=1+1')).toBe(`"'\t=1+1"`);
		expect(csvCell(-12.5)).toBe('"-12.5"');
		expect(csvCell(null)).toBe('"NOT_RUN"');
		const { manifest } = await fiveWayManifest();
		const hostile = clone(manifest);
		hostile.families[0].conditions['bomc-exact'] = { ...hostile.families[0].conditions['bomc-exact'], status: 'FAIL', reason: '=cmd|\' /C calc\'!A0' };
		const csv = evidenceCsv(buildEvidence(hostile));
		expect(csv).toContain(`"'=cmd|' /C calc'!A0"`);
		expect(csv).not.toMatch(/(^|,)"=cmd/m);
	});

	test('the evidence JSON is deterministic for a manifest', async () => {
		const { manifest } = await fiveWayManifest();
		expect(JSON.stringify(buildEvidence(manifest))).toBe(JSON.stringify(buildEvidence(clone(manifest))));
	});
});

describe('artifact file verification', () => {
	async function stage() {
		const { manifest, conversion } = await fiveWayManifest();
		const root = mkdtempSync(join(tmpdir(), 'glb-baselines-verify-'));
		copyFileSync(conversion.standardPath, join(root, 'standard.glb'));
		for (const name of ['standard.meshopt.glb', 'standard.draco.glb']) copyFileSync(join(conversion.outDir, name), join(root, name));
		for (const id of ['bomc-exact', 'bomc-visual'] as const) {
			const profile = id === 'bomc-exact' ? 'exact' : 'visual';
			writeFileSync(join(root, `model.${profile}.bomc`), new Uint8Array([0x42, 0x4f, 0x4d, 0x43, ...new TextEncoder().encode(`TEST-ONLY synthetic bytes: bomc-${profile}`)]));
		}
		return { manifest: clone(manifest), root };
	}
	const statusOf = (checks: Awaited<ReturnType<typeof verifyFiles>>, id: string) => checks.find((check) => check.condition === id)!;

	test('matching files PASS, and without a root nothing is claimed', async () => {
		const { manifest, root } = await stage();
		const checks = await verifyFiles(manifest, root);
		expect(checks.map((check) => check.status)).toEqual(['PASS', 'PASS', 'PASS', 'PASS', 'PASS']);
		expect((await verifyFiles(manifest, null)).every((check) => check.status === 'NOT_RUN')).toBe(true);
	});

	test('corrupted, truncated, missing or swapped artifacts FAIL against their recorded identity', async () => {
		const { manifest, root } = await stage();
		const target = join(root, 'standard.meshopt.glb');
		const original = new Uint8Array(readFileSync(target));
		const flipped = original.slice(); flipped[flipped.length - 9] ^= 0xff; writeFileSync(target, flipped);
		expect(statusOf(await verifyFiles(manifest, root), 'glb-meshopt')).toMatchObject({ status: 'FAIL', reason: expect.stringContaining('SHA-256 differs') });
		writeFileSync(target, original.subarray(0, original.length - 4));
		expect(statusOf(await verifyFiles(manifest, root), 'glb-meshopt').reason).toContain('Byte count differs');
		rmSync(target);
		expect(statusOf(await verifyFiles(manifest, root), 'glb-meshopt').reason).toContain('missing');
		copyFileSync(join(root, 'standard.draco.glb'), target);
		expect(statusOf(await verifyFiles(manifest, root), 'glb-meshopt').status).toBe('FAIL');
	});

	test('a corrupted GLB whose manifest hash was recomputed still fails the container check', async () => {
		const { manifest, root } = await stage();
		const target = join(root, 'standard.glb');
		const broken = new Uint8Array(readFileSync(target)); broken[0] = 0;
		writeFileSync(target, broken);
		manifest.families[0].conditions['glb-standard'].artifact!.sha256 = sha256Hex(broken);
		expect(statusOf(await verifyFiles(manifest, root), 'glb-standard').reason).toContain('GLB rejected (bad-magic)');
	});

	test('a derivative that does not declare the recorded extension, or a Standard that is compressed, FAILs', async () => {
		const { manifest, root } = await stage();
		const swapped = new Uint8Array(readFileSync(join(root, 'standard.draco.glb')));
		writeFileSync(join(root, 'standard.meshopt.glb'), swapped);
		manifest.families[0].conditions['glb-meshopt'].artifact = { fileName: 'standard.meshopt.glb', sha256: sha256Hex(swapped), bytes: swapped.byteLength };
		expect(statusOf(await verifyFiles(manifest, root), 'glb-meshopt').reason).toContain('extensionsObserved differ');
		const standard = new Uint8Array(readFileSync(join(root, 'standard.draco.glb')));
		writeFileSync(join(root, 'standard.glb'), standard);
		manifest.families[0].conditions['glb-standard'].artifact = { fileName: 'standard.glb', sha256: sha256Hex(standard), bytes: standard.byteLength };
		expect(statusOf(await verifyFiles(manifest, root), 'glb-standard').reason).toContain('Standard GLB uses');
	});

	test('a BOMC row without the BOMC magic FAILs, and measuring cross-checks the decoded geometry', async () => {
		const { manifest, root } = await stage();
		const bytes = new TextEncoder().encode('not a bomc');
		writeFileSync(join(root, 'model.exact.bomc'), bytes);
		manifest.families[0].conditions['bomc-exact'].artifact = { fileName: 'model.exact.bomc', sha256: sha256Hex(bytes), bytes: bytes.byteLength };
		const checks = await verifyFiles(manifest, root, true);
		expect(statusOf(checks, 'bomc-exact').reason).toContain('BOMC magic');
		expect(statusOf(checks, 'glb-meshopt').measured).toMatchObject({ exactGeometry: 'FAIL', texturesByteIdentical: true, triangleCountEqual: true });
		expect(statusOf(checks, 'glb-draco').measured!.positionDeviationMax!).toBeGreaterThan(0);
	});

	test('artifact paths that escape the root are rejected', async () => {
		const { manifest, root } = await stage();
		mkdirSync(join(root, 'nested'));
		const next = clone(manifest);
		next.families[0].conditions['glb-standard'].artifact!.fileName = '../outside.glb';
		expect(statusOf(await verifyFiles(next, join(root, 'nested')), 'glb-standard').reason).toContain('escapes');
	});
});
