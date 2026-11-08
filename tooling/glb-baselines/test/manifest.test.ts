import { describe, expect, test, setDefaultTimeout } from 'bun:test';
import { validateManifest, type Manifest } from '../src/manifest';
import { buildEvidence } from '../src/evidence';
import { templateManifest, notRunCondition } from '../src/sample';
import { bomcCondition, clone, fiveWayManifest } from './builders';

// Tests that spawn the real pinned CLI several times need more than Bun's 5 s default (slower on Windows runners).
// This must run in every file: Bun evaluates a shared module only once, so a call inside builders.ts reaches one file.
setDefaultTimeout(180_000);

const errors = (manifest: unknown) => { const result = validateManifest(manifest); return result.ok ? [] : result.errors.map((error) => `${error.path}: ${error.message}`); };
const has = (list: string[], text: RegExp) => list.some((line) => text.test(line));
const family = (manifest: Manifest) => manifest.families[0];

describe('five-way corpus manifest validator', () => {
	test('accepts a complete five-way family and the all-NOT_RUN owner template', async () => {
		const { manifest } = await fiveWayManifest();
		expect(errors(manifest)).toEqual([]);
		expect(errors(templateManifest())).toEqual([]);
	});

	test('rejects unknown fields, missing fields and a wrong schema or non-provisional corpus', async () => {
		const { manifest } = await fiveWayManifest();
		const extra = clone(manifest) as unknown as Record<string, unknown>; extra.surprise = 1;
		expect(has(errors(extra), /\$\.surprise: unknown field/)).toBe(true);
		const missing = clone(manifest) as unknown as Record<string, unknown>; delete missing.families;
		expect(has(errors(missing), /\$\.families: is required/)).toBe(true);
		const wrong = clone(manifest); (wrong as { schema: string }).schema = 'other';
		expect(has(errors(wrong), /must be sibambo-glb-baselines-manifest-v1/)).toBe(true);
		const capped = clone(manifest); (capped.corpus as { provisional: boolean }).provisional = false;
		expect(has(errors(capped), /never a cap/)).toBe(true);
		expect(errors('nope')).toEqual(['$: must be an object']);
	});

	test('rejects a wrong or missing source SHA (mismatched provenance)', async () => {
		const { manifest } = await fiveWayManifest();
		const wrong = clone(manifest);
		family(wrong).conditions['bomc-exact'].sourceSha256 = 'f'.repeat(64);
		expect(has(errors(wrong), /bomc-exact\.sourceSha256: does not match the family source SKP/)).toBe(true);
		const missing = clone(manifest);
		family(missing).conditions['glb-standard'].sourceSha256 = null;
		expect(has(errors(missing), /glb-standard\.sourceSha256: is required for PASS/)).toBe(true);
		const noSource = clone(manifest);
		family(noSource).source = { status: 'NOT_RUN', reason: 'not recorded', skp: null };
		expect(has(errors(noSource), /cannot PASS without a PASS source SKP identity/)).toBe(true);
		const bad = clone(manifest);
		family(bad).source.skp!.sha256 = family(bad).source.skp!.sha256.toUpperCase();
		expect(has(errors(bad), /lowercase 64-character SHA-256/)).toBe(true);
	});

	test('rejects a derivative whose parent is not the exact Standard GLB', async () => {
		const { manifest } = await fiveWayManifest();
		const wrongHash = clone(manifest);
		family(wrongHash).conditions['glb-draco'].lineage!.parentSha256 = family(wrongHash).conditions['glb-meshopt'].artifact!.sha256;
		expect(has(errors(wrongHash), /glb-draco\.lineage\.parentSha256: is not the SHA-256 of this family's Standard GLB/)).toBe(true);
		const chained = clone(manifest);
		(family(chained).conditions['glb-draco'].lineage as { parentCondition: string }).parentCondition = 'glb-meshopt';
		expect(has(errors(chained), /parentCondition: must be glb-standard/)).toBe(true);
		const noop = clone(manifest);
		family(noop).conditions['glb-meshopt'].artifact = { ...family(noop).conditions['glb-standard'].artifact! };
		expect(has(errors(noop), /identical to the Standard GLB/)).toBe(true);
		const orphan = clone(manifest);
		family(orphan).conditions['glb-standard'] = notRunCondition('glb-standard', 'Standard export not available yet.');
		expect(has(errors(orphan), /cannot derive from a Standard GLB that is not PASS/)).toBe(true);
	});

	test('rejects a missing derivative lineage, the wrong extension or an unrelated one', async () => {
		const { manifest } = await fiveWayManifest();
		const noLineage = clone(manifest);
		family(noLineage).conditions['glb-meshopt'].lineage = null;
		expect(has(errors(noLineage), /lineage: must be an object/)).toBe(true);
		const wrongExt = clone(manifest);
		family(wrongExt).conditions['glb-draco'].compression!.extensionsObserved = ['EXT_meshopt_compression'];
		const wrongErrors = errors(wrongExt);
		expect(has(wrongErrors, /does not include KHR_draco_mesh_compression/)).toBe(true);
		expect(has(wrongErrors, /must not include EXT_meshopt_compression/)).toBe(true);
	});

	test('rejects mixed exporter options and mixed compression flags across rows', async () => {
		const { manifest } = await fiveWayManifest();
		const mixedExport = clone(manifest);
		family(mixedExport).conditions['glb-standard'].producer!.options = { exportTextures: false, exportCameras: false, yUp: true };
		expect(has(errors(mixedExport), /producer\.options: differ from the export recipe \(mixed exporter options\)/)).toBe(true);
		const mixedVersion = clone(manifest);
		family(mixedVersion).conditions['glb-standard'].producer!.version = '2026.1.0';
		expect(has(errors(mixedVersion), /exporter name\/version differ from its export recipe/)).toBe(true);
		const mixedFlags = clone(manifest);
		family(mixedFlags).conditions['glb-meshopt'].compression!.args = ['--level', 'medium'];
		expect(has(errors(mixedFlags), /compression\.args: differ from the conversion recipe \(mixed compression flags\)/)).toBe(true);
		const wrongCommand = clone(manifest);
		wrongCommand.conversionRecipes['gltf-transform-meshopt-default'] = { ...wrongCommand.conversionRecipes['gltf-transform-meshopt-default'], command: 'optimize' as never };
		expect(has(errors(wrongCommand), /generic optimize is not allowed/)).toBe(true);
		const hidden = clone(manifest);
		hidden.conversionRecipes['gltf-transform-draco-default'].effectiveOperations = [];
		expect(has(errors(hidden), /must list the operations actually applied, including quantization/)).toBe(true);
		const noOptions = clone(manifest);
		noOptions.exportRecipes['sketchup-glb-default'].options = {};
		expect(has(errors(noOptions), /must record every export option/)).toBe(true);
	});

	test('rejects texture processing on compression-only derivatives', async () => {
		const { manifest } = await fiveWayManifest();
		const processed = clone(manifest);
		family(processed).conditions['glb-draco'].texture = { processing: 'resized', note: null };
		expect(has(errors(processed), /compression-only derivatives must not process textures/)).toBe(true);
		const unrecorded = clone(manifest);
		family(unrecorded).conditions['glb-standard'].texture = null;
		expect(has(errors(unrecorded), /texture handling must be recorded/)).toBe(true);
	});

	test('rejects duplicate families, duplicate sources and duplicate artifact hashes', async () => {
		const { manifest } = await fiveWayManifest();
		const duplicate = clone(manifest); duplicate.families.push(clone(family(duplicate)));
		const list = errors(duplicate);
		expect(has(list, /duplicate family id/)).toBe(true);
		expect(has(list, /duplicates the source of family model-a/)).toBe(true);
		expect(has(list, /duplicate artifact hash; already recorded by model-a\/glb-standard/)).toBe(true);
		const sameBomc = clone(manifest);
		family(sameBomc).conditions['bomc-visual'].artifact = { ...family(sameBomc).conditions['bomc-exact'].artifact! };
		expect(has(errors(sameBomc), /bomc-visual\.artifact\.sha256: duplicate artifact hash/)).toBe(true);
	});

	test('rejects status/reason inconsistencies and unsafe or private file paths', async () => {
		const { manifest } = await fiveWayManifest();
		const reason = clone(manifest);
		family(reason).conditions['bomc-exact'].reason = 'because';
		expect(has(errors(reason), /bomc-exact\.reason: must be null for PASS/)).toBe(true);
		const noReason = clone(manifest);
		family(noReason).conditions['bomc-exact'] = { ...family(noReason).conditions['bomc-exact'], status: 'FAIL', reason: null };
		expect(has(errors(noReason), /bomc-exact\.reason: is required for FAIL/)).toBe(true);
		const ghost = clone(manifest);
		family(ghost).conditions['bomc-exact'] = { ...family(ghost).conditions['bomc-exact'], status: 'NOT_RUN', reason: 'skipped' };
		expect(has(errors(ghost), /bomc-exact\.artifact: must be null for NOT_RUN/)).toBe(true);
		for (const bad of ['../secret.glb', 'D:\\projects\\private\\model.glb', '/etc/passwd', 'a/../b.glb', '=cmd|calc.glb', 'C:/model.glb']) {
			const unsafe = clone(manifest);
			family(unsafe).conditions['glb-standard'].artifact!.fileName = bad;
			expect(has(errors(unsafe), /artifact\.fileName: has an invalid format/)).toBe(true);
		}
	});

	test('BOMC rows must match their profile and cannot claim GLB lineage or compression', async () => {
		const { manifest, skpSha } = await fiveWayManifest();
		const swapped = clone(manifest);
		family(swapped).conditions['bomc-exact'] = bomcCondition('visual', skpSha);
		expect(has(errors(swapped), /bomc-exact\.profile: must be exact for bomc-exact/)).toBe(true);
		const lineage = clone(manifest);
		family(lineage).conditions['bomc-visual'].lineage = { parentCondition: 'glb-standard', parentSha256: 'a'.repeat(64) };
		expect(has(errors(lineage), /BOMC rows bind to the source SKP through sourceSha256/)).toBe(true);
		const wrongFormat = clone(manifest);
		family(wrongFormat).conditions['bomc-visual'].format = 'glb';
		expect(has(errors(wrongFormat), /format: must be bomc-1\.2 for bomc-visual/)).toBe(true);
	});

	test('a gate cannot PASS without a PASS artifact, and loading PASS needs five cold and five warm positive trials', async () => {
		const { manifest } = await fiveWayManifest();
		const ghost = clone(manifest);
		family(ghost).conditions['bomc-exact'] = { ...notRunCondition('bomc-exact', 'not produced'), gates: { ...notRunCondition('bomc-exact', 'x').gates, rendering: { status: 'PASS', reason: null } } };
		expect(has(errors(ghost), /rendering\.status: a gate cannot PASS when its condition has no PASS artifact/)).toBe(true);
		const trial = (mode: 'cold' | 'warm', order: number, value = 100 + order) => ({ mode, order, firstMeaningfulFrameMs: value, fullyReadyMs: value + 50 });
		const loadingWith = (trials: ReturnType<typeof trial>[], status: 'PASS' | 'FAIL' = 'PASS') => {
			const next = clone(manifest);
			family(next).conditions['glb-standard'].gates.loading = { status, reason: status === 'PASS' ? null : 'incomplete', trials };
			return errors(next);
		};
		const full = [1, 2, 3, 4, 5].flatMap((i) => [trial('cold', i), trial('warm', i + 5)]);
		expect(loadingWith(full)).toEqual([]);
		expect(has(loadingWith(full.slice(2)), /PASS requires at least 5 cold and 5 warm trials/)).toBe(true);
		expect(has(loadingWith(full.slice(2), 'FAIL'), /trials/)).toBe(false);
		expect(has(loadingWith([...full.slice(0, 9), trial('warm', 1)]), /duplicate trial order/)).toBe(true);
		expect(has(loadingWith([...full.slice(0, 9), { ...trial('warm', 99), firstMeaningfulFrameMs: 0 }]), /never a placeholder zero/)).toBe(true);
		expect(has(loadingWith([...full.slice(0, 9), { ...trial('warm', 99), fullyReadyMs: 1 }]), /cannot precede first meaningful frame/)).toBe(true);
		const noTrials = clone(manifest);
		family(noTrials).conditions['glb-standard'].gates.loading = { status: 'PASS', reason: null };
		expect(has(errors(noTrials), /loading\.status: PASS requires recorded trials/)).toBe(true);
	});

	test('a scene is all-or-nothing and a PASS scene needs camera, viewport and lighting', async () => {
		const { manifest } = await fiveWayManifest();
		const partial = clone(manifest);
		family(partial).scene = { status: 'NOT_RUN', reason: 'not set', sceneId: 'scene-1', camera: null, viewport: null, lighting: null };
		expect(has(errors(partial), /camera, viewport, sceneId and lighting must all be null/)).toBe(true);
		const broken = clone(manifest);
		family(broken).scene.camera = { position: [1, 2], target: [0, 0, 0], fovDegrees: null };
		expect(has(errors(broken), /scene\.camera\.position: must be three finite numbers/)).toBe(true);
	});

	test('a public synthetic family may validate the GLB toolchain but can never be a five-way row', async () => {
		const { manifest } = await fiveWayManifest();
		const synthetic = clone(manifest);
		const f = family(synthetic);
		f.permission = { status: 'public-synthetic', note: 'generated by the test fixture' };
		f.source = { status: 'NOT_RUN', reason: 'Synthetic fixture: there is no SKP.', skp: null };
		f.scene = { status: 'NOT_RUN', reason: 'No controlled scene.', sceneId: null, camera: null, viewport: null, lighting: null };
		for (const id of ['glb-standard', 'glb-meshopt', 'glb-draco'] as const) f.conditions[id].sourceSha256 = null;
		for (const id of ['bomc-exact', 'bomc-visual'] as const) f.conditions[id] = notRunCondition(id, 'No SKP, so no BOMC.');
		expect(errors(synthetic)).toEqual([]);
		const evidence = buildEvidence(synthetic);
		expect(evidence.families[0].fiveWay.status).toBe('NOT_RUN');
		expect(evidence.summary.qualifiedFiveWay).toBe(0);
		const forged = clone(synthetic);
		forged.families[0].conditions['bomc-exact'] = bomcCondition('exact', 'a'.repeat(64));
		expect(has(errors(forged), /cannot PASS without a PASS source SKP identity/)).toBe(true);
	});
});
