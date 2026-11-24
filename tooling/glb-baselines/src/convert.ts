import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { arch, platform, release } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { compareGeometry, summarizeGeometry, type GeometryComparison } from './geometry';
import { DRACO_EXTENSION, GlbError, MESHOPT_EXTENSION, QUANTIZATION_EXTENSION, parseGlb, readGlb, type GlbSummary } from './glb';
import { sha256Hex } from './hash';
import type { Artifact, Condition, ConversionRecipe } from './manifest';
import { GLTFPACK_PIN, RESEARCH_MESHOPT_ID, RESEARCH_MESHOPT_RECIPE } from './meshopt-recipe';
import { validateResearchMeshopt } from './research-meshopt';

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
export type Step = 'copy' | 'meshopt' | 'meshopt-gt' | 'draco';
export const STEP_OUTPUT: Record<Step, string> = { copy: 'roundtrip-control', meshopt: 'meshopt', 'meshopt-gt': 'meshopt-gt', draco: 'draco' };
export const CONVERSION_TIMEOUT_MS = 1_800_000;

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
export const STEP_RECIPE: Record<Step, string> = { copy: 'gltf-transform-copy-control', meshopt: 'gltf-transform-meshopt-default', 'meshopt-gt': 'gltf-transform-meshopt-default', draco: 'gltf-transform-draco-default' };

type ChildResult = { status: number | null; stdout: string; stderr: string; timedOut?: boolean; failure?: string };
type Run = ChildResult & { command: string[]; encoderSha256?: string };
export type Runner = (command: Step, input: string, output: string, args: string[], timeoutMs?: number) => Run;
type ResearchDependencies = { hashFile: (file: string) => string; spawn: (file: string, args: string[], timeoutMs: number) => ChildResult };

const runChild: ResearchDependencies['spawn'] = (file, argv, timeout) => {
	const result = spawnSync(file, argv, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout });
	return {
		status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '',
		timedOut: (result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT',
		failure: result.error?.message ?? (result.signal ? `Tool terminated by ${result.signal}.` : undefined)
	};
};
const researchDependencies: ResearchDependencies = { hashFile: (file) => sha256Hex(new Uint8Array(readFileSync(file))), spawn: runChild };

function runResearchMeshopt(supplied: string | undefined, input: string, output: string, timeout: number, deps: ResearchDependencies): Run {
	const result: Run = { status: null, stdout: '', stderr: '', command: [] };
	if (!supplied?.trim()) return { ...result, failure: 'gltfpack binary not provided' };
	const binary = resolve(supplied);
	const flags = RESEARCH_MESHOPT_RECIPE.args;
	result.command = ['gltfpack', '-i', basename(input), '-o', basename(output), ...flags];
	try {
		result.encoderSha256 = deps.hashFile(binary);
		if (result.encoderSha256 !== GLTFPACK_PIN.sha256) return { ...result, failure: 'Toolchain drift: gltfpack binary SHA-256 does not match the pin.' };
		return { ...result, ...deps.spawn(binary, ['-i', resolve(input), '-o', output, ...flags], timeout) };
	} catch (error) {
		return { ...result, failure: `gltfpack could not run: ${(error as Error).message}` };
	}
}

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

export const defaultRunner: Runner = (command, input, output, args, timeoutMs = CONVERSION_TIMEOUT_MS) => {
	const require = createRequire(import.meta.url);
	const cli = join(dirname(require.resolve('@gltf-transform/cli/package.json')), 'bin', 'cli.js');
	const argv = [cli, command, input, output, ...args];
	return { ...runChild('node', argv, timeoutMs), command: ['node', '@gltf-transform/cli/bin/cli.js', command, basename(input), basename(output), ...args] };
};

type Slim = Omit<GeometryComparison, 'reference' | 'candidate'> & { reference: GeometryComparison['reference']; candidate: GeometryComparison['candidate'] };
export type StepReceipt = {
	step: Step; recipeId: string; command: string[]; status: 'PASS' | 'FAIL' | 'SKIPPED_RESUMED'; reason: string | null;
	durationMs: number | null; exitCode: number | null; stderrTail: string;
	output: Artifact | null; extensionsObserved: string[]; quantizationObserved: boolean;
	ratioToStandard: number | null; comparisonToStandard: Slim | null; comparisonToControl: Slim | null;
	timedOut?: boolean;
	encoderSha256?: string;
	meshoptPayload?: Awaited<ReturnType<typeof validateResearchMeshopt>>['payload'];
	effects: { geometryExactVsStandard: 'PASS' | 'FAIL' | 'NOT_RUN'; texturesByteIdentical: boolean | null; nodeLocalTransformsUnchanged: boolean | null; compressionOnly: false };
};
export type ConversionReceipt = {
	schema: 'sibambo-glb-conversion-receipt-v1'; input: Artifact & { generator: string | null; extensionsUsed: string[] };
	toolchain: Record<string, string>; environment: { node: string; bun: string | null; platform: string; release: string; arch: string };
	startedAt: string; steps: StepReceipt[]; overall: 'PASS' | 'FAIL';
	attemptId?: string;
	manifestFragments?: Record<string, Condition>;
};

export function assertConvertibleStandard(summary: GlbSummary) {
	const forbidden = [MESHOPT_EXTENSION, DRACO_EXTENSION, QUANTIZATION_EXTENSION].filter((name) => summary.extensionsUsed.includes(name));
	if (forbidden.length) throw new Error(`The Standard GLB already uses ${forbidden.join(', ')}; derive variants only from an uncompressed, unquantized Standard export.`);
	if (!summary.counts.meshes) throw new Error('The Standard GLB has no meshes.');
}

export type ConvertOptions = {
	standardPath: string; outDir: string; steps?: Step[]; force?: boolean; runner?: Runner;
	recipes?: Record<string, ConversionRecipe>; researchMeshopt?: boolean; gltfpack?: string; timeoutMs?: number;
	manifestPrefix?: string;
};

function retireResearchEvidence(outDir: string, stem: string, receiptPath: string) {
	const fragmentsPath = join(outDir, `${stem}.manifest-fragments.json`);
	const prior = [fragmentsPath, receiptPath].filter(existsSync);
	if (!prior.length) return;
	const archiveRoot = join(outDir, '.meshopt-history');
	mkdirSync(archiveRoot, { recursive: true });
	const archive = mkdtempSync(join(archiveRoot, `${stem}-`));
	for (const suffix of Object.values(STEP_OUTPUT)) {
		const name = `${stem}.${suffix}.glb`;
		const path = join(outDir, name);
		if (existsSync(path)) copyFileSync(path, join(archive, name));
	}
	// Retire the old standalone fragment before the receipt. Admission follows successful retirement.
	for (const path of prior) renameSync(path, join(archive, basename(path)));
}

function publishResearchEvidence(path: string, evidence: unknown) {
	const pending = join(dirname(path), `.${basename(path)}-${randomUUID()}.tmp`);
	try {
		writeFileSync(pending, JSON.stringify(evidence, null, 2), { flag: 'wx' });
		renameSync(pending, path);
	} catch (error) {
		try { rmSync(pending, { force: true }); } catch { /* Keep the publication error. */ }
		throw error;
	}
}

export async function convertStandard(options: ConvertOptions, deps = researchDependencies): Promise<ConversionReceipt> {
	const { standardPath, outDir } = options;
	const steps = options.steps ?? ['copy', 'meshopt', 'draco'];
	const research = options.researchMeshopt === true && steps.includes('meshopt');
	const stem = basename(standardPath).replace(/\.glb$/i, '');
	const receiptPath = join(outDir, `${stem}.conversion-receipt.json`);
	if (!research) {
		const receipt = await buildConversion(options, deps, steps, stem, receiptPath, false);
		writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
		return receipt;
	}
	if (resolve(outDir) === resolve(dirname(standardPath))) throw new Error('Write derivatives to a different directory than the Standard GLB.');
	mkdirSync(outDir, { recursive: true });
	retireResearchEvidence(outDir, stem, receiptPath);
	const attempt = { attemptId: randomUUID(), startedAt: new Date().toISOString() };
	try {
		const receipt = await buildConversion(options, deps, steps, stem, receiptPath, true);
		const evidence = { ...receipt, ...attempt, manifestFragments: derivativeFragments(receipt, options.manifestPrefix ?? '') };
		publishResearchEvidence(receiptPath, evidence);
		return evidence;
	} catch (error) {
		try {
			publishResearchEvidence(receiptPath, {
				schema: 'sibambo-glb-conversion-failure-v1', ...attempt, overall: 'FAIL',
				reason: (error as Error).message, manifestFragments: {}
			});
		} catch { /* No PASS was committed. Preserve the original failure. */ }
		throw error;
	}
}

async function buildConversion(options: ConvertOptions, deps: ResearchDependencies, steps: Step[], stem: string, receiptPath: string, researchRun: boolean): Promise<ConversionReceipt> {
	const { standardPath, outDir, force = false, runner = defaultRunner } = options;
	const recipes = options.recipes ?? DEFAULT_RECIPES;
	const versions = toolchainVersions();
	assertPinnedToolchain(versions);
	if (steps.some((step) => !Object.hasOwn(STEP_OUTPUT, step))) throw new Error('Only copy, meshopt, meshopt-gt and draco are supported; generic optimize is refused.');
	const timeoutMs = options.timeoutMs ?? CONVERSION_TIMEOUT_MS;
	if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > CONVERSION_TIMEOUT_MS) {
		throw new Error(`Conversion timeout must be between 1 and ${CONVERSION_TIMEOUT_MS} ms.`);
	}
	const bytes = new Uint8Array(readFileSync(standardPath));
	let summary: GlbSummary;
	try { summary = parseGlb(bytes); }
	catch (error) { throw new Error(`Standard GLB rejected (${error instanceof GlbError ? error.code : 'error'}): ${(error as Error).message}`); }
	assertConvertibleStandard(summary);
	mkdirSync(outDir, { recursive: true });
	if (resolve(outDir) === resolve(dirname(standardPath))) throw new Error('Write derivatives to a different directory than the Standard GLB.');
	const previous = !researchRun && existsSync(receiptPath) ? JSON.parse(readFileSync(receiptPath, 'utf8')) as ConversionReceipt : null;
	const standard = await summarizeGeometry(bytes);
	let control: Awaited<ReturnType<typeof summarizeGeometry>> | null = null;
	const receipts: StepReceipt[] = [];

	for (const step of steps) {
		const research = step === 'meshopt' && researchRun;
		const command = step === 'meshopt-gt' ? 'meshopt' : step;
		const recipeId = research ? RESEARCH_MESHOPT_ID : STEP_RECIPE[step];
		const recipe = research ? RESEARCH_MESHOPT_RECIPE : recipes[recipeId];
		if (!recipe || recipe.command !== command) throw new Error(`Recipe ${recipeId} is missing or does not use the ${command} command.`);
		const outName = `${stem}.${STEP_OUTPUT[step]}.glb`;
		const outPath = join(outDir, outName);
		const prior = previous?.input?.sha256 === summary.sha256 ? previous.steps.find((item) => item.step === step) : undefined;
		let receipt: StepReceipt | null = null;
		if (!research && !force && prior?.recipeId === recipeId && prior.status !== 'FAIL' && prior.output && existsSync(outPath) && JSON.stringify(prior.command.slice(5)) === JSON.stringify(recipe.args) && sha256Hex(new Uint8Array(readFileSync(outPath))) === prior.output.sha256) {
			receipt = { ...prior, status: 'SKIPPED_RESUMED' };
		}
		if (!receipt) {
			const stagedDir = research ? mkdtempSync(join(outDir, '.meshopt-')) : null;
			const childOutput = stagedDir ? resolve(stagedDir, outName) : outPath;
			try {
				const started = performance.now();
				const run = research
					? runResearchMeshopt(options.gltfpack ?? process.env.SIB_GLTFPACK, standardPath, childOutput, timeoutMs, deps)
					: runner(command, standardPath, childOutput, recipe.args, timeoutMs);
				const base: StepReceipt = {
					step, recipeId, command: run.command, status: 'FAIL', reason: null, durationMs: performance.now() - started,
					exitCode: run.status, stderrTail: run.stderr.split('\n').slice(-12).join('\n'),
					output: null, extensionsObserved: [], quantizationObserved: false, ratioToStandard: null, comparisonToStandard: null, comparisonToControl: null,
					...(run.encoderSha256 === undefined ? {} : { encoderSha256: run.encoderSha256 }),
					...(run.timedOut ? { timedOut: true } : {}),
					effects: { geometryExactVsStandard: 'NOT_RUN', texturesByteIdentical: null, nodeLocalTransformsUnchanged: null, compressionOnly: false }
				};
				writeFileSync(join(outDir, `${stem}.${STEP_OUTPUT[step]}.log`), `$ ${run.command.join(' ')}\nexit ${String(run.status)}\n--- stdout\n${run.stdout}\n--- stderr\n${run.stderr}\n`);
				if (run.timedOut) receipt = { ...base, reason: `DNF: exceeded ${timeoutMs / 1000} s` };
				else if (run.failure || run.status !== 0) receipt = { ...base, reason: run.failure ?? `Tool exited with ${String(run.status)}.` };
				else if (!existsSync(childOutput)) receipt = { ...base, reason: 'Tool exited successfully without writing an output.' };
				else {
					try {
						const outBytes = new Uint8Array(readFileSync(childOutput));
						const layout = readGlb(outBytes);
						const out = layout.summary;
						const wanted = command === 'meshopt' ? MESHOPT_EXTENSION : command === 'draco' ? DRACO_EXTENSION : null;
						const unwanted = [MESHOPT_EXTENSION, DRACO_EXTENSION].filter((name) => name !== wanted);
						const problems: string[] = [];
						if (wanted && !out.extensionsUsed.includes(wanted)) problems.push(`output does not declare ${wanted}`);
						if (unwanted.some((name) => out.extensionsUsed.includes(name))) problems.push('output declares an unrelated compression extension');
						if (out.sha256 === summary.sha256 && step !== 'copy') problems.push('output is byte-identical to the Standard GLB');
						if (research && problems.length) throw new Error(problems.join('; '));
						const validated = research ? await validateResearchMeshopt(outBytes, layout, summary) : null;
						const summarized = validated?.geometry ?? await summarizeGeometry(outBytes);
						if (step === 'copy') control = summarized;
						const toStandard = compareGeometry(standard, summarized);
						const toControl = step === 'copy' || !control ? null : compareGeometry(control, summarized);
						if (validated) renameSync(childOutput, outPath);
						receipt = {
							...base, status: problems.length ? 'FAIL' : 'PASS', reason: problems.join('; ') || null,
							output: { fileName: outName, sha256: out.sha256, bytes: out.bytes }, extensionsObserved: [...out.extensionsUsed].sort(), quantizationObserved: out.compression.quantization,
							ratioToStandard: out.bytes / summary.bytes, comparisonToStandard: toStandard, comparisonToControl: toControl,
							...(validated ? { meshoptPayload: validated.payload } : {}),
							effects: { geometryExactVsStandard: toStandard.exactGeometry, texturesByteIdentical: validated ? true : toStandard.texturesByteIdentical, nodeLocalTransformsUnchanged: toStandard.localTransformsEqual, compressionOnly: false }
						};
					} catch (error) {
						receipt = { ...base, reason: `Output rejected (${error instanceof GlbError ? error.code : 'error'}): ${(error as Error).message}` };
					}
				}
			} finally {
				if (stagedDir) rmSync(stagedDir, { recursive: true, force: true });
			}
		}
		receipts.push(receipt);
	}
	return {
		schema: 'sibambo-glb-conversion-receipt-v1',
		input: { fileName: basename(standardPath), sha256: summary.sha256, bytes: summary.bytes, generator: summary.generator, extensionsUsed: summary.extensionsUsed },
		toolchain: versions, environment: { node: process.version, bun: typeof Bun === 'undefined' ? null : Bun.version, platform: platform(), release: release(), arch: arch() },
		startedAt: new Date().toISOString(), steps: receipts, overall: receipts.every((item) => item.status !== 'FAIL') ? 'PASS' : 'FAIL'
	};
}

export function derivativeFragments(receipt: ConversionReceipt, prefix: string) {
	return Object.fromEntries((['meshopt', 'draco'] as const)
		.filter((step) => receipt.steps.some((item) => item.step === step && item.status !== 'FAIL'))
		.map((step) => [`glb-${step}`, derivativeCondition(receipt, step, null, prefix)]));
}

/** Manifest condition for a derivative, taken from a PASS step receipt. The parent hash is the Standard GLB's input hash; `fileNamePrefix` makes the recorded file name relative to the artifact root. */
export function derivativeCondition(receipt: ConversionReceipt, step: 'meshopt' | 'draco', environment: Record<string, unknown> | null = null, fileNamePrefix = ''): Condition {
	const item = receipt.steps.find((candidate) => candidate.step === step);
	if (!item || item.status === 'FAIL' || !item.output) throw new Error(`No PASS ${step} step in the receipt.`);
	const research = step === 'meshopt' && item.recipeId === RESEARCH_MESHOPT_ID;
	if (research && (item.encoderSha256 !== GLTFPACK_PIN.sha256 || !item.meshoptPayload?.compressedViews)) {
		throw new Error('Research Meshopt receipt lacks verified encoder or payload evidence.');
	}
	const recipe = research ? RESEARCH_MESHOPT_RECIPE : DEFAULT_RECIPES[STEP_RECIPE[step]];
	return {
		status: 'PASS', reason: null, format: 'glb', profile: 'standard', artifact: { ...item.output, fileName: fileNamePrefix + item.output.fileName }, sourceSha256: null,
		producer: { name: recipe.tool, version: recipe.version, recipeId: item.recipeId, options: research ? { encoderSha256: item.encoderSha256 } : null, environment: environment ?? { ...receipt.environment } },
		lineage: { parentCondition: 'glb-standard', parentSha256: receipt.input.sha256 },
		compression: { recipeId: item.recipeId, tool: recipe.tool, version: recipe.version, command: step, args: recipe.args, effectiveOperations: recipe.effectiveOperations, extensionsObserved: item.extensionsObserved },
		texture: { processing: 'none', note: item.effects.texturesByteIdentical ? 'Image bytes verified identical to the Standard GLB.' : 'Image bytes differ from the Standard GLB; investigate before use.' },
		gates: Object.fromEntries(['size', 'decodedGeometry', 'loading', 'rendering', 'analyticalPreservation', 'architectReview'].map((gate) => [gate, { status: 'NOT_RUN' as const, reason: 'Not yet measured.' }])) as Condition['gates']
	};
}
