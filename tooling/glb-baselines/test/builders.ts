import { setDefaultTimeout } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { convertStandard, DEFAULT_RECIPES, derivativeCondition, STEP_RECIPE, type ConversionReceipt } from '../src/convert';
import { sha256Hex } from '../src/hash';
import { MANIFEST_SCHEMA, type Condition, type Family, type Manifest } from '../src/manifest';
import { notRunGates } from '../src/sample';
import { buildFixtureGlb } from './fixtures';

// Tests that spawn the real pinned CLI several times (slower on Windows runners) need more than Bun's 5 s default.
setDefaultTimeout(180_000);

export type Conversion = { dir: string; standardPath: string; outDir: string; standardBytes: Uint8Array; receipt: ConversionReceipt };
let cached: Promise<Conversion> | null = null;

/** One real conversion with the pinned CLI, shared by every test that needs real derivatives. */
export function realConversion(): Promise<Conversion> {
	cached ??= (async () => {
		const dir = mkdtempSync(join(tmpdir(), 'glb-baselines-'));
		const standardPath = join(dir, 'standard.glb');
		const standardBytes = await buildFixtureGlb();
		writeFileSync(standardPath, standardBytes);
		const outDir = join(dir, 'derived');
		return { dir, standardPath, outDir, standardBytes, receipt: await convertStandard({ standardPath, outDir }) };
	})();
	return cached;
}

const TEST_ONLY = (label: string) => new TextEncoder().encode(`TEST-ONLY synthetic bytes: ${label}`);
export const EXPORT_RECIPE = { exporter: 'SketchUp GLB exporter (test recipe)', version: '2026.0.0-test', options: { exportTextures: true, exportCameras: false, yUp: true } };

export function bomcCondition(profile: 'exact' | 'visual', sourceSha256: string): Condition {
	const bytes = new Uint8Array([0x42, 0x4f, 0x4d, 0x43, ...TEST_ONLY(`bomc-${profile}`)]);
	return {
		status: 'PASS', reason: null, format: 'bomc-1.2', profile, artifact: { fileName: `model.${profile}.bomc`, sha256: sha256Hex(bytes), bytes: bytes.byteLength }, sourceSha256,
		producer: { name: 'BOMC', version: '1.2.0-test', recipeId: null, options: { profile }, environment: null }, lineage: null, compression: null, texture: null, gates: notRunGates('Not measured in this test.')
	};
}

/** A complete, valid five-way family built from the real conversion plus test-only SKP/BOMC identities. */
export async function fiveWayManifest(): Promise<{ manifest: Manifest; conversion: Conversion; skpSha: string }> {
	const conversion = await realConversion();
	const skpBytes = TEST_ONLY('source skp');
	const skpSha = sha256Hex(skpBytes);
	const standard: Condition = {
		status: 'PASS', reason: null, format: 'glb', profile: 'standard', artifact: { fileName: 'standard.glb', sha256: conversion.receipt.input.sha256, bytes: conversion.receipt.input.bytes }, sourceSha256: skpSha,
		producer: { name: EXPORT_RECIPE.exporter, version: EXPORT_RECIPE.version, recipeId: 'sketchup-glb-default', options: { ...EXPORT_RECIPE.options }, environment: { os: 'test' } },
		lineage: null, compression: null, texture: { processing: 'none', note: null }, gates: notRunGates('Not measured in this test.')
	};
	const derivative = (step: 'meshopt' | 'draco'): Condition => ({ ...derivativeCondition(conversion.receipt, step), sourceSha256: skpSha });
	const family: Family = {
		familyId: 'model-a', modelLabel: 'Model A (test)', permission: { status: 'owner-permitted', note: 'test' },
		source: { status: 'PASS', reason: null, skp: { fileName: 'model-a.skp', sha256: skpSha, bytes: skpBytes.byteLength, sketchupVersion: '2026.0' } },
		scene: { status: 'PASS', reason: null, sceneId: 'scene-1', camera: { position: [1, 2, 3], target: [0, 0, 0], fovDegrees: 35 }, viewport: { width: 1280, height: 720, devicePixelRatio: 1 }, lighting: 'shared-test-lighting' },
		conditions: { 'glb-standard': standard, 'glb-meshopt': derivative('meshopt'), 'glb-draco': derivative('draco'), 'bomc-exact': bomcCondition('exact', skpSha), 'bomc-visual': bomcCondition('visual', skpSha) }
	};
	return {
		conversion, skpSha,
		manifest: {
			schema: MANIFEST_SCHEMA,
			corpus: { id: 'test-corpus', title: 'Test corpus', createdAt: '2026-11-08T00:00:00Z', provisional: true, note: 'test' },
			exportRecipes: { 'sketchup-glb-default': { ...EXPORT_RECIPE, options: { ...EXPORT_RECIPE.options } } },
			conversionRecipes: { [STEP_RECIPE.meshopt]: DEFAULT_RECIPES[STEP_RECIPE.meshopt], [STEP_RECIPE.draco]: DEFAULT_RECIPES[STEP_RECIPE.draco] },
			families: [family]
		}
	};
}

export const clone = <T>(value: T): T => structuredClone(value);
