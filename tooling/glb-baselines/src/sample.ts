import { CONDITION_IDS, GATE_IDS, MANIFEST_SCHEMA, type Condition, type ConditionId, type Family, type Gate, type Manifest } from './manifest';
import { DEFAULT_RECIPES, STEP_RECIPE, derivativeCondition, type ConversionReceipt } from './convert';

const notRunGate = (reason: string): Gate => ({ status: 'NOT_RUN', reason });
export const notRunGates = (reason: string): Condition['gates'] => Object.fromEntries(GATE_IDS.map((id) => [id, notRunGate(reason)])) as Condition['gates'];

const FORMAT: Record<ConditionId, Pick<Condition, 'format' | 'profile'>> = {
	'glb-standard': { format: 'glb', profile: 'standard' }, 'glb-meshopt': { format: 'glb', profile: 'standard' }, 'glb-draco': { format: 'glb', profile: 'standard' },
	'bomc-exact': { format: 'bomc-1.2', profile: 'exact' }, 'bomc-visual': { format: 'bomc-1.2', profile: 'visual' }
};

export function notRunCondition(id: ConditionId, reason: string): Condition {
	return { status: 'NOT_RUN', reason, ...FORMAT[id], artifact: null, sourceSha256: null, producer: null, lineage: null, compression: null, texture: null, gates: notRunGates(reason) };
}

/** Owner template: every uncollected row is an explicit NOT_RUN with its owner gate, never an invented value. */
export function templateFamily(familyId: string): Family {
	const reason = {
		'glb-standard': 'Owner gate: export this exact SKP to GLB from SketchUp on Windows and record the exporter version and every option.',
		'glb-meshopt': 'Derived only after the Standard GLB exists (run the pinned convert command on that exact file).',
		'glb-draco': 'Derived only after the Standard GLB exists (run the pinned convert command on that exact file).',
		'bomc-exact': 'Owner gate: produce the BOMC 1.2 Exact artifact from the same SKP with the native producer.',
		'bomc-visual': 'Owner gate: produce the BOMC 1.2 Visual artifact from the same SKP with the native producer.'
	} satisfies Record<ConditionId, string>;
	return {
		familyId, modelLabel: 'TEMPLATE: replace with a model label that contains no private client information',
		permission: { status: 'NOT_RUN', note: 'Owner must record sharing permission before any artifact leaves the owner machine.' },
		source: { status: 'NOT_RUN', reason: 'Owner gate: record the source SKP file name, SHA-256, byte count and SketchUp version.', skp: null },
		scene: { status: 'NOT_RUN', reason: 'Owner gate: fix one scene, camera, viewport, device pixel ratio and lighting shared by all five conditions.', sceneId: null, camera: null, viewport: null, lighting: null },
		conditions: Object.fromEntries(CONDITION_IDS.map((id) => [id, notRunCondition(id, reason[id])])) as Family['conditions']
	};
}

export function templateManifest(): Manifest {
	return {
		schema: MANIFEST_SCHEMA,
		corpus: {
			id: 'sibambo-research-01-five-way', title: 'Sibambo Research 01 five-way GLB / BOMC baseline corpus', createdAt: '2026-11-08T00:00:00Z', provisional: true,
			note: 'The initial 17 paired SKP models are a provisional subset and never a cap. Add representative models with provenance, diversity and permission. Unpaired exports do not qualify.'
		},
		exportRecipes: {},
		conversionRecipes: { [STEP_RECIPE.meshopt]: DEFAULT_RECIPES[STEP_RECIPE.meshopt], [STEP_RECIPE.draco]: DEFAULT_RECIPES[STEP_RECIPE.draco] },
		families: [templateFamily('family-template')]
	};
}

/**
 * Public synthetic family: validates the GLB toolchain end to end with real pinned-CLI output. It has no SKP, so its BOMC rows are
 * NOT_RUN, its source and scene are NOT_RUN, and it can never qualify as a five-way corpus row.
 */
export function syntheticFamily(receipt: ConversionReceipt, standardFileName = 'synthetic-standard.glb'): { manifest: Manifest; family: Family } {
	const reason = 'Synthetic fixture has no SKP, so there is no BOMC artifact.';
	const gates = (extra: Partial<Condition['gates']> = {}): Condition['gates'] => ({ ...notRunGates('Not measured: owner/Windows experiment.'), size: { status: 'PASS', reason: null }, ...extra });
	const standard: Condition = {
		status: 'PASS', reason: null, format: 'glb', profile: 'standard', artifact: { fileName: standardFileName, sha256: receipt.input.sha256, bytes: receipt.input.bytes }, sourceSha256: null,
		producer: { name: 'glTF-Transform NodeIO (synthetic fixture generator)', version: receipt.toolchain['@gltf-transform/core'], recipeId: 'synthetic-fixture', options: { generator: 'sibambo-synthetic-fixture', grid: 12, texture: '4x4 stored PNG' }, environment: { ...receipt.environment } },
		lineage: null, compression: null, texture: { processing: 'none', note: 'Embedded 4x4 PNG, unmodified.' },
		gates: { ...gates(), decodedGeometry: { status: 'NOT_RUN', reason: 'Reference file for the derivatives.' } }
	};
	const derivative = (step: 'meshopt' | 'draco'): Condition => {
		const base = derivativeCondition(receipt, step, null, 'derived/');
		const item = receipt.steps.find((candidate) => candidate.step === step)!;
		const c = item.comparisonToStandard!;
		return {
			...base, gates: gates({
				decodedGeometry: {
					status: item.effects.geometryExactVsStandard, reason: item.effects.geometryExactVsStandard === 'PASS' ? null : 'Measured: decoded geometry is not identical to the Standard GLB (quantization). This is not an Exact-fidelity result.',
					measurements: { positionDeviationMax: c.positionDeviationMax, positionDeviationRelative: c.positionDeviationRelative, uvDeviationMax: c.uvDeviationMax, normalDeviationDegreesMax: c.normalDeviationDegreesMax, vertexCountEqual: c.vertexCountEqual, triangleCountEqual: c.triangleCountEqual, texturesByteIdentical: c.texturesByteIdentical, nodeLocalTransformsEqual: c.localTransformsEqual }
				}
			})
		};
	};
	const family: Family = {
		familyId: 'synthetic-fixture', modelLabel: 'Public synthetic wavy surface (no SketchUp content)',
		permission: { status: 'public-synthetic', note: 'Generated by tooling/glb-baselines/src/synthetic-fixture.ts; safe to share.' },
		source: { status: 'NOT_RUN', reason: 'Synthetic fixture: there is no source SKP.', skp: null },
		scene: { status: 'NOT_RUN', reason: 'No controlled scene was captured for the synthetic fixture.', sceneId: null, camera: null, viewport: null, lighting: null },
		conditions: { 'glb-standard': standard, 'glb-meshopt': derivative('meshopt'), 'glb-draco': derivative('draco'), 'bomc-exact': notRunCondition('bomc-exact', reason), 'bomc-visual': notRunCondition('bomc-visual', reason) }
	};
	const template = templateManifest();
	return {
		family,
		manifest: {
			...template, corpus: { ...template.corpus, id: 'synthetic-fixture-toolchain-demo', title: 'Synthetic toolchain demonstration (not a research row)' },
			exportRecipes: { 'synthetic-fixture': { exporter: standard.producer!.name, version: standard.producer!.version, options: standard.producer!.options! } }, families: [family]
		}
	};
}
