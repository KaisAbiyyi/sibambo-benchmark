import { expect, setDefaultTimeout, test } from 'bun:test';
import Ajv2020 from 'ajv/dist/2020';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildEvidence, evidenceCsv } from '../src/evidence';
import { convertStandard } from '../src/convert';
import { sha256Hex } from '../src/hash';
import { buildJsonSchema } from '../src/json-schema';
import { CONDITION_IDS, XKT_RECIPE_ID, validateManifest, type Family, type Trial } from '../src/manifest';
import { verifyFiles } from '../src/verify';
import { clone, fiveWayManifest } from './builders';

setDefaultTimeout(180_000);

function addComparators(family: Family) {
	const xkt = new Uint8Array(23);
	const header = new DataView(xkt.buffer);
	header.setUint32(0, 0x8000000c, true);
	header.setUint32(4, 3, true);
	for (let i = 0; i < 3; i += 1) header.setUint32(8 + 4 * i, 1, true);
	const standard = family.conditions['glb-standard'];
	const trials: Trial[] = ['cold', 'warm'].flatMap((mode, group) =>
		Array.from({ length: 5 }, (_, index) => ({ mode: mode as Trial['mode'], order: group * 5 + index + 1, firstMeaningfulFrameMs: 100 + index, fullyReadyMs: 150 + index }))
	);
	family.externalComparators = {
		xkt: {
			...clone(standard), format: 'xkt', profile: 'xkt',
			artifact: { fileName: 'standard.xkt', sha256: sha256Hex(xkt), bytes: xkt.byteLength },
			producer: { name: 'xeokit-convert', version: '1.3.2', recipeId: XKT_RECIPE_ID, options: null, environment: null },
			lineage: { parentCondition: 'glb-standard', parentSha256: standard.artifact!.sha256 },
			compression: null, texture: { processing: 'resized', note: 'tex4 before conversion' }
		},
		sketchupWeb: { status: 'PASS', reason: null, trials }
	};
	return xkt;
}

test('XKT must bind to the exact Standard and the prescribed recipe', async () => {
	const original = await fiveWayManifest();
	const manifest = clone(original.manifest);
	expect(validateManifest(manifest).ok).toBe(true);
	expect(buildEvidence(manifest).summary.qualifiedExtended).toBeUndefined();
	addComparators(manifest.families[0]);
	expect(new Ajv2020({ strict: false }).compile(buildJsonSchema())(manifest)).toBe(true);
	expect(validateManifest(manifest).ok).toBe(true);
	const xkt = manifest.families[0].externalComparators!.xkt!;
	xkt.lineage!.parentSha256 = '0'.repeat(64);
	let result = validateManifest(manifest);
	expect(result.ok).toBe(false);
	expect(result.errors.some((error) => error.path.endsWith('.externalComparators.xkt.lineage.parentSha256'))).toBe(true);
	xkt.lineage!.parentSha256 = manifest.families[0].conditions['glb-standard'].artifact!.sha256;
	xkt.producer!.recipeId = 'other';
	result = validateManifest(manifest);
	expect(result.errors.some((error) => error.path.endsWith('.externalComparators.xkt.producer.recipeId'))).toBe(true);
});

test('external rows follow the five fixed rows and use the existing trial contract', async () => {
	const manifest = clone((await fiveWayManifest()).manifest);
	const family = manifest.families[0];
	addComparators(family);
	let result = buildEvidence(manifest);
	expect(result.rows.map((row) => row.condition)).toEqual([...CONDITION_IDS, 'xkt', 'sketchup-web']);
	expect(result.summary).toMatchObject({ qualifiedFiveWay: 1, qualifiedExtended: 1 });
	const web = result.rows.at(-1)!;
	expect(web.loading).toMatchObject({ coldTrials: 5, warmTrials: 5, meetsMinimumTrials: true });
	expect(web.fileName).toBeNull();
	expect(evidenceCsv(result)).toContain('"sketchup-web"');
	family.externalComparators!.sketchupWeb!.trials.pop();
	expect(validateManifest(manifest).errors.some((error) => error.message.includes('PASS requires at least 5 cold and 5 warm'))).toBe(true);
	family.externalComparators!.xkt!.status = 'FAIL';
	family.externalComparators!.xkt!.reason = 'Invalid test texture.';
	result = buildEvidence(manifest);
	expect(result.summary).toMatchObject({ qualifiedFiveWay: 1, qualifiedExtended: 0 });
});

test('XKT file checks require matching bytes and a verified Standard parent', async () => {
	const { manifest: base, conversion } = await fiveWayManifest();
	const manifest = clone(base);
	const bytes = addComparators(manifest.families[0]);
	const dir = mkdtempSync(join(tmpdir(), 'comparator-binding-'));
	const path = join(dir, 'standard.xkt');
	const parent = join(dir, manifest.families[0].conditions['glb-standard'].artifact!.fileName);
	const check = async () => (await verifyFiles(manifest, dir, true)).find((row) => row.condition === 'xkt');
	writeFileSync(path, bytes);
	expect(await check()).toMatchObject({ status: 'FAIL', reason: expect.stringContaining('verified Standard parent') });
	writeFileSync(parent, conversion.standardBytes);
	expect(await check()).toMatchObject({ status: 'PASS', reason: expect.stringContaining('XKT v12 header') });
	bytes[22] ^= 1;
	writeFileSync(path, bytes);
	expect(await check()).toMatchObject({ status: 'FAIL', reason: expect.stringContaining('SHA-256 differs') });
	new DataView(bytes.buffer).setUint32(8, 99, true);
	writeFileSync(path, bytes);
	manifest.families[0].externalComparators!.xkt!.artifact!.sha256 = sha256Hex(bytes);
	expect(await check()).toMatchObject({ status: 'FAIL', reason: expect.stringContaining('element sizes') });
});

test('timed-out encoder receipt is counted as FAIL with its DNF reason', async () => {
	const { manifest: base, conversion } = await fiveWayManifest();
	const manifest = clone(base);
	const failed = await convertStandard({
		standardPath: conversion.standardPath, outDir: mkdtempSync(join(tmpdir(), 'comparator-dnf-')), steps: ['draco'],
		runner: () => ({ status: null, timedOut: true, command: ['test-draco'], stdout: '', stderr: '' })
	});
	const step = failed.steps[0];
	expect(step).toMatchObject({ status: 'FAIL', timedOut: true, reason: 'DNF: exceeded 1800 s', output: null });
	const derivative = manifest.families[0].conditions['glb-draco'];
	Object.assign(derivative, { status: 'FAIL', reason: step.reason, artifact: null, lineage: null, compression: null, producer: null });
	expect(validateManifest(manifest).ok).toBe(true);
	expect(buildEvidence(manifest).rows.find((row) => row.condition === 'glb-draco')).toMatchObject({
		status: 'FAIL', reason: 'DNF: exceeded 1800 s', bytes: null
	});
});
