import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { arch, platform, release } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { compareGeometry, summarizeGeometry, type GeometryComparison } from './geometry';
import { DRACO_EXTENSION, GlbError, MESHOPT_EXTENSION, QUANTIZATION_EXTENSION, parseGlb, type GlbSummary } from './glb';
import { sha256Hex } from './hash';
import type { Artifact, Condition, ConversionRecipe } from './manifest';

/**
 * Pinned glTF-Transform conversion. Only the dedicated `copy`, `meshopt` and `draco` commands are allowed; the generic
 * `optimize` command is refused because it also welds, simplifies, resizes and recompresses textures.
 *
 * The effective operations below were read from the pinned @gltf-transform/functions 4.5.1 source (see docs). They are NOT
 * "compression only": Meshopt applies reorder + quantize, and Draco applies encoder quantization. Fidelity is therefore
 * measured per file (see geometry.ts) and never inferred from the file name or the extension.
 */
export const PINNED = {
	'@gltf-transform/cli': '4.5.1', '@gltf-transform/core': '4.5.1', '@gltf-transform/extensions': '4.5.1', '@gltf-transform/functions': '4.5.1',
	draco3dgltf: '1.5.7', meshoptimizer: '1.2.0'
} as const;
export type Step = 'copy' | 'meshopt' | 'draco';
export const STEP_OUTPUT: Record<Step, string> = { copy: 'roundtrip-control', meshopt: 'meshopt', draco: 'draco' };

const QUANTIZE_FLAGS = ['--quantize-position', '14', '--quantize-normal', '10', '--quantize-texcoord', '12', '--quantize-color', '8'];
export const DEFAULT_RECIPES: Record<string, ConversionRecipe> = {
	'gltf-transform-copy-control': {
		tool: 'gltf-transform', version: PINNED['@gltf-transform/cli'], command: 'copy', args: [],
		effectiveOperations: ['parse-and-reserialize with no intentional change (isolates the IO effect from compression)']
	},
	'gltf-transform-meshopt-default': {
		tool: 'gltf-transform', version: PINNED['@gltf-transform/cli'], command: 'meshopt',
		args: ['--level', 'high', ...QUANTIZE_FLAGS, '--quantize-weight', '8', '--quantize-generic', '12', '--quantization-volume', 'mesh'],
		effectiveOperations: [
			'reorder(target=size): vertex and index order change',
			'quantize(KHR_mesh_quantization): lossy; node transforms are rewritten to compensate',
			'EXT_meshopt_compression(method=FILTER, level=high): lossy normal filter, otherwise lossless encoding of the quantized data'
		]
	},
	'gltf-transform-draco-default': {
		tool: 'gltf-transform', version: PINNED['@gltf-transform/cli'], command: 'draco',
		args: ['--method', 'edgebreaker', '--encode-speed', '5', '--decode-speed', '5', ...QUANTIZE_FLAGS, '--quantize-generic', '12', '--quantization-volume', 'mesh'],
		effectiveOperations: [
			'KHR_draco_mesh_compression(method=edgebreaker): triangle and vertex order may change',
			'draco-encoder-quantization(position=14,normal=10,texcoord=12,color=8,generic=12): lossy'
		]
	}
};
export const STEP_RECIPE: Record<Step, string> = { copy: 'gltf-transform-copy-control', meshopt: 'gltf-transform-meshopt-default', draco: 'gltf-transform-draco-default' };

export type Runner = (command: Step, input: string, output: string, args: string[]) => { status: number | null; stdout: string; stderr: string; command: string[] };

export function toolchainVersions(): Record<string, string> {
	const require = createRequire(import.meta.url);
	const result: Record<string, string> = {};
	for (const name of Object.keys(PINNED)) result[name] = (JSON.parse(readFileSync(require.resolve(`${name}/package.json`), 'utf8')) as { version: string }).version;
	return result;
}

export function assertPinnedToolchain(versions = toolchainVersions()) {
	const drift = Object.entries(PINNED).filter(([name, version]) => versions[name] !== version).map(([name, version]) => `${name}: expected ${version}, found ${versions[name] ?? 'missing'}`);
	if (drift.length) throw new Error('Toolchain drift; refusing to convert:\n  ' + drift.join('\n  '));
}

export const defaultRunner: Runner = (command, input, output, args) => {
	const require = createRequire(import.meta.url);
	const cli = join(dirname(require.resolve('@gltf-transform/cli/package.json')), 'bin', 'cli.js');
	const argv = [cli, command, input, output, ...args];
	const result = spawnSync('node', argv, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
	return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? result.error?.message ?? '', command: ['node', '@gltf-transform/cli/bin/cli.js', command, basename(input), basename(output), ...args] };
};

type Slim = Omit<GeometryComparison, 'reference' | 'candidate'> & { reference: GeometryComparison['reference']; candidate: GeometryComparison['candidate'] };
export type StepReceipt = {
	step: Step; recipeId: string; command: string[]; status: 'PASS' | 'FAIL' | 'SKIPPED_RESUMED'; reason: string | null;
	durationMs: number | null; exitCode: number | null; stderrTail: string;
	output: Artifact | null; extensionsObserved: string[]; quantizationObserved: boolean;
	ratioToStandard: number | null; comparisonToStandard: Slim | null; comparisonToControl: Slim | null;
	effects: { geometryExactVsStandard: 'PASS' | 'FAIL' | 'NOT_RUN'; texturesByteIdentical: boolean | null; nodeLocalTransformsUnchanged: boolean | null; compressionOnly: false };
};
export type ConversionReceipt = {
	schema: 'sibambo-glb-conversion-receipt-v1'; input: Artifact & { generator: string | null; extensionsUsed: string[] };
	toolchain: Record<string, string>; environment: { node: string; bun: string | null; platform: string; release: string; arch: string };
	startedAt: string; steps: StepReceipt[]; overall: 'PASS' | 'FAIL';
};

export function assertConvertibleStandard(summary: GlbSummary) {
	const forbidden = [MESHOPT_EXTENSION, DRACO_EXTENSION, QUANTIZATION_EXTENSION].filter((name) => summary.extensionsUsed.includes(name));
	if (forbidden.length) throw new Error(`The Standard GLB already uses ${forbidden.join(', ')}; derive variants only from an uncompressed, unquantized Standard export.`);
	if (!summary.counts.meshes) throw new Error('The Standard GLB has no meshes.');
}

export type ConvertOptions = { standardPath: string; outDir: string; steps?: Step[]; force?: boolean; runner?: Runner; recipes?: Record<string, ConversionRecipe> };

export async function convertStandard(options: ConvertOptions): Promise<ConversionReceipt> {
	const { standardPath, outDir, force = false, runner = defaultRunner } = options;
	const steps = options.steps ?? ['copy', 'meshopt', 'draco'];
	const recipes = options.recipes ?? DEFAULT_RECIPES;
	const versions = toolchainVersions();
	assertPinnedToolchain(versions);
	if (steps.some((step) => !(step in STEP_OUTPUT))) throw new Error('Only the copy, meshopt and draco commands are supported; generic optimize is refused.');
	const bytes = new Uint8Array(readFileSync(standardPath));
	let summary: GlbSummary;
	try { summary = parseGlb(bytes); }
	catch (error) { throw new Error(`Standard GLB rejected (${error instanceof GlbError ? error.code : 'error'}): ${(error as Error).message}`); }
	assertConvertibleStandard(summary);
	mkdirSync(outDir, { recursive: true });
	const stem = basename(standardPath).replace(/\.glb$/i, '');
	const receiptPath = join(outDir, `${stem}.conversion-receipt.json`);
	if (resolve(outDir) === resolve(dirname(standardPath))) throw new Error('Write derivatives to a different directory than the Standard GLB.');
	const previous = existsSync(receiptPath) ? JSON.parse(readFileSync(receiptPath, 'utf8')) as ConversionReceipt : null;
	const standard = await summarizeGeometry(bytes);
	let control: Awaited<ReturnType<typeof summarizeGeometry>> | null = null;
	const receipts: StepReceipt[] = [];

	for (const step of steps) {
		const recipeId = STEP_RECIPE[step];
		const recipe = recipes[recipeId];
		if (!recipe || recipe.command !== step) throw new Error(`Recipe ${recipeId} is missing or does not use the ${step} command.`);
		const outName = `${stem}.${STEP_OUTPUT[step]}.glb`;
		const outPath = join(outDir, outName);
		const prior = previous?.input.sha256 === summary.sha256 ? previous.steps.find((item) => item.step === step) : undefined;
		let receipt: StepReceipt | null = null;
		if (!force && prior && prior.status !== 'FAIL' && prior.output && existsSync(outPath) && JSON.stringify(prior.command.slice(5)) === JSON.stringify(recipe.args) && sha256Hex(new Uint8Array(readFileSync(outPath))) === prior.output.sha256) {
			receipt = { ...prior, status: 'SKIPPED_RESUMED' };
		}
		if (!receipt) {
			const started = performance.now();
			const run = runner(step, standardPath, outPath, recipe.args);
			const durationMs = performance.now() - started;
			const base: StepReceipt = {
				step, recipeId, command: run.command, status: 'FAIL', reason: null, durationMs, exitCode: run.status, stderrTail: run.stderr.split('\n').slice(-12).join('\n'),
				output: null, extensionsObserved: [], quantizationObserved: false, ratioToStandard: null, comparisonToStandard: null, comparisonToControl: null,
				effects: { geometryExactVsStandard: 'NOT_RUN', texturesByteIdentical: null, nodeLocalTransformsUnchanged: null, compressionOnly: false }
			};
			writeFileSync(join(outDir, `${stem}.${STEP_OUTPUT[step]}.log`), `$ ${run.command.join(' ')}\nexit ${String(run.status)}\n--- stdout\n${run.stdout}\n--- stderr\n${run.stderr}\n`);
			if (run.status !== 0 || !existsSync(outPath)) receipt = { ...base, reason: `Tool exited with ${String(run.status)}.` };
			else {
				const outBytes = new Uint8Array(readFileSync(outPath));
				try {
					const out = parseGlb(outBytes);
					const wanted = step === 'meshopt' ? MESHOPT_EXTENSION : step === 'draco' ? DRACO_EXTENSION : null;
					const unwanted = [MESHOPT_EXTENSION, DRACO_EXTENSION].filter((name) => name !== wanted);
					const problems: string[] = [];
					if (wanted && !out.extensionsUsed.includes(wanted)) problems.push(`output does not declare ${wanted}`);
					if (unwanted.some((name) => out.extensionsUsed.includes(name))) problems.push('output declares an unrelated compression extension');
					if (out.sha256 === summary.sha256 && step !== 'copy') problems.push('output is byte-identical to the Standard GLB');
					const summarized = await summarizeGeometry(outBytes);
					if (step === 'copy') control = summarized;
					const toStandard = compareGeometry(standard, summarized);
					receipt = {
						...base, status: problems.length ? 'FAIL' : 'PASS', reason: problems.join('; ') || null,
						output: { fileName: outName, sha256: out.sha256, bytes: out.bytes }, extensionsObserved: [...out.extensionsUsed].sort(), quantizationObserved: out.compression.quantization,
						ratioToStandard: out.bytes / summary.bytes, comparisonToStandard: toStandard, comparisonToControl: step === 'copy' || !control ? null : compareGeometry(control, summarized),
						effects: { geometryExactVsStandard: toStandard.exactGeometry, texturesByteIdentical: toStandard.texturesByteIdentical, nodeLocalTransformsUnchanged: toStandard.localTransformsEqual, compressionOnly: false }
					};
				} catch (error) {
					receipt = { ...base, reason: `Output rejected (${error instanceof GlbError ? error.code : 'error'}): ${(error as Error).message}` };
				}
			}
		}
		receipts.push(receipt);
	}
	const result: ConversionReceipt = {
		schema: 'sibambo-glb-conversion-receipt-v1',
		input: { fileName: basename(standardPath), sha256: summary.sha256, bytes: summary.bytes, generator: summary.generator, extensionsUsed: summary.extensionsUsed },
		toolchain: versions, environment: { node: process.version, bun: typeof Bun === 'undefined' ? null : Bun.version, platform: platform(), release: release(), arch: arch() },
		startedAt: new Date().toISOString(), steps: receipts, overall: receipts.every((item) => item.status !== 'FAIL') ? 'PASS' : 'FAIL'
	};
	writeFileSync(receiptPath, JSON.stringify(result, null, 2));
	return result;
}

/** Manifest condition for a derivative, taken from a PASS step receipt. The parent hash is the Standard GLB's input hash; `fileNamePrefix` makes the recorded file name relative to the artifact root. */
export function derivativeCondition(receipt: ConversionReceipt, step: 'meshopt' | 'draco', environment: Record<string, unknown> | null = null, fileNamePrefix = ''): Condition {
	const item = receipt.steps.find((candidate) => candidate.step === step);
	const recipe = DEFAULT_RECIPES[STEP_RECIPE[step]];
	if (!item || item.status === 'FAIL' || !item.output) throw new Error(`No PASS ${step} step in the receipt.`);
	return {
		status: 'PASS', reason: null, format: 'glb', profile: 'standard', artifact: { ...item.output, fileName: fileNamePrefix + item.output.fileName }, sourceSha256: null,
		producer: { name: 'gltf-transform', version: receipt.toolchain['@gltf-transform/cli'], recipeId: STEP_RECIPE[step], options: null, environment: environment ?? { ...receipt.environment } },
		lineage: { parentCondition: 'glb-standard', parentSha256: receipt.input.sha256 },
		compression: { recipeId: STEP_RECIPE[step], tool: recipe.tool, version: recipe.version, command: step, args: recipe.args, effectiveOperations: recipe.effectiveOperations, extensionsObserved: item.extensionsObserved },
		texture: { processing: 'none', note: item.effects.texturesByteIdentical ? 'Image bytes verified identical to the Standard GLB.' : 'Image bytes differ from the Standard GLB; investigate before use.' },
		gates: Object.fromEntries(['size', 'decodedGeometry', 'loading', 'rendering', 'analyticalPreservation', 'architectReview'].map((gate) => [gate, { status: 'NOT_RUN' as const, reason: 'Not yet measured.' }])) as Condition['gates']
	};
}
