import { VISUAL_CRITERIA, type BenchmarkRun, type ResearchDataset, type VisualEvaluation } from './types';
import { isKnownProducerProfile, producerProfileForRun } from './producer-profile';

const STORAGE_KEY = 'sibambo-research-dataset-v1';
const DATASET_SCHEMA = 'sibambo-research-dataset-v1';
const SHA256 = /^[a-f0-9]{64}$/i;
const engines = new Set(['e1', 'e2', 'e3', 'e4']);
const formats = new Set(['tiered-json', 'canonical-v3', 'cleanpkg', 'bomc-1.2']);
const statuses = new Set(['loading', 'ready', 'failed', 'cancelled']);
const formatByEngine: Record<string, string> = { e1: 'tiered-json', e2: 'canonical-v3', e3: 'cleanpkg', e4: 'bomc-1.2' };
const criteria = VISUAL_CRITERIA.map((criterion) => criterion.id);
export const MAX_RESEARCH_DATASET_JSON_BYTES = 16 * 1024 * 1024;
// Portable files may exceed the local browser-persistence budget, which is checked separately.
const MAX_RESEARCH_DATASET_STORAGE_BYTES = 8 * 1024 * 1024;

export class ResearchDatasetError extends Error {
	constructor(message: string, options?: ErrorOptions) {
		super(message, options);
		this.name = 'ResearchDatasetError';
	}
}

function object(value: unknown, label: string): Record<string, unknown> {
	if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ResearchDatasetError(`${label} must be an object.`);
	return value as Record<string, unknown>;
}

function text(value: unknown, label: string, allowEmpty = false): string {
	if (typeof value !== 'string' || (!allowEmpty && !value.trim())) throw new ResearchDatasetError(`${label} must be ${allowEmpty ? 'a string' : 'a non-empty string'}.`);
	return value;
}

function finiteOrNull(value: unknown, label: string): void {
	if (value !== null && (typeof value !== 'number' || !Number.isFinite(value))) throw new ResearchDatasetError(`${label} must be a finite number or null.`);
}

function date(value: unknown, label: string): void {
	const input = text(value, label);
	if (!Number.isFinite(Date.parse(input))) throw new ResearchDatasetError(`${label} must be a valid date.`);
}

function hash(value: unknown, label: string, nullable = false): void {
	if (nullable && value === null) return;
	if (typeof value !== 'string' || !SHA256.test(value)) throw new ResearchDatasetError(`${label} must be a 64-character SHA-256 hash${nullable ? ' or null' : ''}.`);
}

function record(value: unknown, label: string): Record<string, unknown> {
	return object(value, label);
}

function sameRunRecord(left: BenchmarkRun, right: BenchmarkRun): boolean {
	const withoutDerivedEvidence = ({ evidenceLevel: _evidenceLevel, ...run }: BenchmarkRun) => run;
	return JSON.stringify(withoutDerivedEvidence(left)) === JSON.stringify(withoutDerivedEvidence(right));
}

function validateRun(value: unknown): asserts value is BenchmarkRun {
	const run = object(value, 'Run');
	if (run.schemaVersion !== 1) throw new ResearchDatasetError('Run schemaVersion must be 1.');
	text(run.id, 'Run id');
	if (run.loadAttemptId !== undefined) text(run.loadAttemptId, 'Run loadAttemptId');
	if (!engines.has(String(run.engine))) throw new ResearchDatasetError('Run engine must be e1, e2, e3, or e4.');
	text(run.modelId, 'Run modelId'); text(run.profile, 'Run profile'); text(run.fileName, 'Run fileName'); date(run.createdAt, 'Run createdAt');
	if (run.producerProfile !== undefined && run.producerProfile !== 'UNKNOWN' && !isKnownProducerProfile(run.producerProfile)) {
		throw new ResearchDatasetError('Run producerProfile must be exact, visual, research, or UNKNOWN.');
	}
	if (run.artifactSha256 !== null) hash(run.artifactSha256, 'Run artifactSha256');
	const expectedEvidenceLevel = run.provenance === null ? 'file-only' : 'provenance-matched';
	if (run.evidenceLevel !== undefined && run.evidenceLevel !== expectedEvidenceLevel) throw new ResearchDatasetError('Run evidenceLevel must agree with whether provenance is present.');
	if (!statuses.has(String(run.status))) throw new ResearchDatasetError('Run status is invalid.');
	const consumer = record(run.consumer, 'Run consumer');
	text(consumer.commitSha, 'Consumer commitSha', true); text(consumer.sourceTreeSha256, 'Consumer sourceTreeSha256', true);
	if (consumer.sourceTreeSha256 !== '' && !SHA256.test(consumer.sourceTreeSha256 as string)) throw new ResearchDatasetError('Consumer sourceTreeSha256 must be a 64-character SHA-256 hash when present.');
	if (typeof consumer.dirty !== 'boolean') throw new ResearchDatasetError('Consumer dirty must be boolean.');
	text(consumer.version, 'Consumer version', true);
	const environment = record(run.environment, 'Run environment');
	const measurements = record(run.measurements, 'Run measurements');
	for (const [key, value] of Object.entries(measurements)) {
		if (value !== null && !['number', 'string', 'boolean'].includes(typeof value)) throw new ResearchDatasetError(`Measurement ${key} has an unsupported value.`);
		if (typeof value === 'number' && !Number.isFinite(value)) throw new ResearchDatasetError(`Measurement ${key} must be finite.`);
	}
	record(run.diagnostics, 'Run diagnostics');
	if (!Array.isArray(run.warnings) || run.warnings.some((warning) => typeof warning !== 'string')) throw new ResearchDatasetError('Run warnings must be strings.');
	if (run.error !== null && typeof run.error !== 'string') throw new ResearchDatasetError('Run error must be a string or null.');
	if (run.screenshot !== null && (typeof run.screenshot !== 'string' || !/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/]+=*$/i.test(run.screenshot))) throw new ResearchDatasetError('Run screenshot must be a PNG, JPEG, or WebP data image, or null.');
	if (run.provenance !== null) {
		const provenance = record(run.provenance, 'Run provenance');
		if (provenance.schema !== 'sibambo-research-provenance-v1' || provenance.engine !== run.engine) throw new ResearchDatasetError('Run provenance schema or engine does not match.');
		const artifact = record(provenance.artifact, 'Provenance artifact');
		hash(artifact.sha256, 'Provenance artifact sha256');
		if (run.artifactSha256 !== artifact.sha256) throw new ResearchDatasetError('Run artifactSha256 must match provenance artifact sha256.');
		if (typeof artifact.bytes !== 'number' || !Number.isSafeInteger(artifact.bytes) || artifact.bytes < 0) throw new ResearchDatasetError('Provenance artifact bytes must be a non-negative integer.');
		if (!formats.has(String(artifact.format))) throw new ResearchDatasetError('Provenance artifact format is invalid.');
		if (artifact.format !== formatByEngine[String(run.engine)]) throw new ResearchDatasetError('Provenance format does not match the run engine.');
		text(artifact.profile, 'Provenance artifact profile');
		if (artifact.profile !== run.profile) throw new ResearchDatasetError('Provenance profile does not match the run profile.');
		const producer = record(provenance.producer, 'Provenance producer');
		text(producer.label, 'Producer label');
		if (producer.commitSha !== undefined) text(producer.commitSha, 'Producer commitSha');
		if (producer.sourceTreeSha256 !== undefined) hash(producer.sourceTreeSha256, 'Producer sourceTreeSha256');
		const model = record(provenance.model, 'Provenance model');
		text(model.id, 'Provenance model id');
		if (model.id !== run.modelId) throw new ResearchDatasetError('Provenance model id does not match the run modelId.');
		if (model.sourceSha256 !== undefined) hash(model.sourceSha256, 'Model sourceSha256');
		if (model.sourceBytes !== undefined && (typeof model.sourceBytes !== 'number' || !Number.isSafeInteger(model.sourceBytes) || model.sourceBytes < 0)) throw new ResearchDatasetError('Model sourceBytes must be a non-negative integer.');
		const capture = record(provenance.capture, 'Provenance capture');
		text(capture.id, 'Capture id'); date(capture.exportedAt, 'Capture exportedAt'); text(capture.evidence, 'Capture evidence');
		if (!['operator-attested', 'exporter-capture'].includes(String(capture.method))) throw new ResearchDatasetError('Capture method is invalid.');
	}
	let rendererReady = false;
	if (run.renderer !== null) {
		const renderer = record(run.renderer, 'Run renderer');
		date(renderer.capturedAt, 'Renderer capturedAt');
		finiteOrNull(renderer.firstFrameAfterBuildMs, 'firstFrameAfterBuildMs');
		finiteOrNull(renderer.firstFrameAtMs, 'firstFrameAtMs');
		finiteOrNull(renderer.readyAtMs, 'readyAtMs');
		finiteOrNull(renderer.texturesSettledAfterBuildMs, 'texturesSettledAfterBuildMs');
		if (typeof renderer.ready !== 'boolean') throw new ResearchDatasetError('Renderer ready must be boolean.');
		rendererReady = renderer.ready;
		text(renderer.backend, 'Renderer backend', true);
		const viewport = record(renderer.viewport, 'Renderer viewport');
		for (const key of ['width', 'height', 'pixelRatio']) if (typeof viewport[key] !== 'number' || !Number.isFinite(viewport[key] as number) || (viewport[key] as number) < 0) throw new ResearchDatasetError(`Renderer viewport ${key} must be non-negative.`);
		for (const key of ['camera', 'scene', 'renderer', 'resources', 'appearance', 'frame']) if (!(key in renderer)) throw new ResearchDatasetError(`Renderer ${key} evidence is required.`);
	}
	if (run.status === 'ready' && !rendererReady) throw new ResearchDatasetError('A ready run must include ready renderer evidence.');
	// Touch these records explicitly so malformed JSON cannot sneak in arrays or primitives.
	void environment;
}

function validateEvaluation(value: unknown): asserts value is VisualEvaluation {
	const evaluation = object(value, 'Evaluation');
	if (evaluation.schemaVersion !== 1) throw new ResearchDatasetError('Evaluation schemaVersion must be 1.');
	text(evaluation.id, 'Evaluation id'); text(evaluation.runId, 'Evaluation runId'); text(evaluation.evaluatorId, 'Evaluator pseudonym');
	text(evaluation.sessionId, 'Evaluation sessionId'); text(evaluation.referenceId, 'Evaluation referenceId'); text(evaluation.referenceNote, 'Evaluation reference note', true); date(evaluation.createdAt, 'Evaluation createdAt');
	const ratings = object(evaluation.ratings, 'Evaluation ratings');
	for (const criterion of criteria) {
		const rating = ratings[criterion];
		if (rating !== null && (!Number.isInteger(rating) || (rating as number) < 1 || (rating as number) > 5)) throw new ResearchDatasetError(`Rating ${criterion} must be 1–5 or N/A.`);
	}
	if (Object.keys(ratings).length !== criteria.length || Object.keys(ratings).some((key) => !criteria.includes(key as (typeof criteria)[number]))) throw new ResearchDatasetError('Evaluation ratings must contain exactly the seven defined criteria.');
	text(evaluation.notes, 'Evaluation notes', true);
}

function validateDataset(value: unknown): asserts value is ResearchDataset {
	const dataset = object(value, 'Dataset');
	if (dataset.schema !== DATASET_SCHEMA) throw new ResearchDatasetError(`Dataset schema must be ${DATASET_SCHEMA}.`);
	date(dataset.exportedAt, 'Dataset exportedAt');
	if (!Array.isArray(dataset.runs) || !Array.isArray(dataset.evaluations)) throw new ResearchDatasetError('Dataset runs and evaluations must be arrays.');
	const runs = new Map<string, BenchmarkRun>();
	for (const raw of dataset.runs) {
		validateRun(raw);
		if (runs.has(raw.id)) throw new ResearchDatasetError(`Duplicate run id: ${raw.id}.`);
		runs.set(raw.id, raw);
	}
	const evaluationIds = new Set<string>();
	for (const raw of dataset.evaluations) {
		validateEvaluation(raw);
		if (evaluationIds.has(raw.id)) throw new ResearchDatasetError(`Duplicate evaluation id: ${raw.id}.`);
		evaluationIds.add(raw.id);
		const run = runs.get(raw.runId);
		if (!run) throw new ResearchDatasetError(`Evaluation ${raw.id} points to missing run ${raw.runId}.`);
		if (run.status !== 'ready' || !run.renderer?.ready) throw new ResearchDatasetError(`Evaluation ${raw.id} must link to a ready rendered run.`);
	}
}

function storage(): Storage {
	if (typeof window === 'undefined' || !window.localStorage) throw new ResearchDatasetError('Browser storage is unavailable.');
	return window.localStorage;
}

function emptyDataset(): ResearchDataset {
	return { schema: DATASET_SCHEMA, exportedAt: new Date().toISOString(), runs: [], evaluations: [] };
}

function writeDataset(dataset: ResearchDataset): ResearchDataset {
	validateDataset(dataset);
	const serialized = JSON.stringify(dataset);
	if (utf8ByteLength(serialized) > MAX_RESEARCH_DATASET_STORAGE_BYTES) {
		throw new ResearchDatasetError('The local research dataset exceeds the 8 MiB browser-storage limit. Export a copy and remove older runs before adding more evidence.');
	}
	try {
		storage().setItem(STORAGE_KEY, serialized);
	} catch (cause) {
		throw new ResearchDatasetError('Could not save the research dataset in this browser. Check available storage and try again.', { cause });
	}
	return dataset;
}

export function loadDataset(): ResearchDataset {
	let raw: string | null;
	try { raw = storage().getItem(STORAGE_KEY); }
	catch (cause) { throw new ResearchDatasetError('Could not read the research dataset from this browser.', { cause }); }
	if (!raw) return emptyDataset();
	try {
		if (utf8ByteLength(raw) > MAX_RESEARCH_DATASET_STORAGE_BYTES) throw new ResearchDatasetError('The saved research dataset exceeds the 8 MiB browser-storage limit.');
		const parsed: unknown = JSON.parse(raw);
		validateDataset(parsed);
		return parsed;
	} catch (cause) {
		if (cause instanceof ResearchDatasetError) throw cause;
		throw new ResearchDatasetError('The saved research dataset is malformed.', { cause });
	}
}

export function saveRun(run: BenchmarkRun): ResearchDataset {
	validateRun(run);
	const dataset = loadDataset();
	const current = dataset.runs.find((item) => item.id === run.id);
	if (current && !sameRunRecord(current, run)) throw new ResearchDatasetError(`Run id ${run.id} already exists with different data.`);
	if (!current) dataset.runs.push(run);
	dataset.exportedAt = new Date().toISOString();
	return writeDataset(dataset);
}

export function saveEvaluation(evaluation: VisualEvaluation): ResearchDataset {
	validateEvaluation(evaluation);
	const dataset = loadDataset();
	const run = dataset.runs.find((item) => item.id === evaluation.runId);
	if (!run || run.status !== 'ready' || !run.renderer?.ready) throw new ResearchDatasetError(`Cannot save evaluation: run ${evaluation.runId} is not saved with ready renderer evidence.`);
	const current = dataset.evaluations.find((item) => item.id === evaluation.id);
	if (current && JSON.stringify(current) !== JSON.stringify(evaluation)) throw new ResearchDatasetError(`Evaluation id ${evaluation.id} already exists with different data.`);
	if (!current) dataset.evaluations.push(evaluation);
	dataset.exportedAt = new Date().toISOString();
	return writeDataset(dataset);
}

export function exportDatasetJson(dataset: ResearchDataset): string {
	validateDataset(dataset);
	const portable = { ...dataset, runs: dataset.runs.map((run) => ({ ...run, evidenceLevel: run.provenance === null ? 'file-only' as const : 'provenance-matched' as const })) };
	const serialized = JSON.stringify(portable, null, 2);
	if (utf8ByteLength(serialized) > MAX_RESEARCH_DATASET_JSON_BYTES) throw new ResearchDatasetError('The exported research dataset exceeds the 16 MiB portable-file limit. Remove older runs before exporting.');
	return serialized;
}

function csvCell(value: unknown): string {
	let input = value === null || value === undefined || value === '' ? 'N/A' : String(value);
	// Only text can carry a spreadsheet formula. Finite numbers (including negative size deltas) stay machine-readable.
	const numeric = typeof value === 'number' && Number.isFinite(value);
	if (!numeric && /^[\s\u0000-\u001f]*[=+\-@]/.test(input)) input = `'${input}`;
	return `"${input.replaceAll('"', '""')}"`;
}

function toCsv(headers: string[], rows: unknown[][]): string {
	return [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
}

function numericPath(value: unknown, path: string[]): number | null {
	let current = value;
	for (const key of path) {
		if (!current || typeof current !== 'object' || Array.isArray(current)) return null;
		current = (current as Record<string, unknown>)[key];
	}
	return typeof current === 'number' && Number.isFinite(current) ? current : null;
}

export function exportRunsCsv(dataset: ResearchDataset, extraColumns: ReadonlyArray<readonly [string, (run: BenchmarkRun) => unknown]> = []): string {
	validateDataset(dataset);
	const columns = [['producerProfile', producerProfileForRun] as const, ...extraColumns];
	const metricKeys = ['fileBytes', 'sourceBytes', 'sizeRatio', 'admissionMs', 'fileReadMs', 'parseDecodeMs', 'adaptationMs', 'workerTotalMs', 'workerRoundTripMs', 'firstFrameFromLoadMs', 'readyFromLoadMs', 'faces', 'vertices', 'entities', 'geometryBuffers', 'drawGroups', 'instances', 'drawInstances', 'triangles', 'materials', 'textures', 'texturePayloadBytes', 'typedArrayBytes', 'heapBeforeBytes', 'totalGpuMemoryBytes', 'sceneCount', 'clipPlaneCount'];
	const rendererKeys = ['renderCalls', 'submittedTriangles', 'rendererGeometryCount', 'rendererTextureCount', 'sceneMeshCount', 'sceneInstanceCount', 'sceneGeometryCount', 'sceneMaterialCount', 'sceneUniqueTriangleSlots', 'sceneInstancedMeshCount', 'sceneBatchedMeshCount', 'rendererInitializationMs', 'heapAfterBytes', 'rendererGpuMemoryBytes'];
	const rendererPaths: Record<string, string[]> = {
		renderCalls: ['renderer', 'render', 'calls'], submittedTriangles: ['renderer', 'render', 'triangles'],
		rendererGeometryCount: ['renderer', 'memory', 'geometries'], rendererTextureCount: ['renderer', 'memory', 'textures'],
		sceneMeshCount: ['scene', 'meshCount'], sceneInstanceCount: ['scene', 'instanceCount'], sceneGeometryCount: ['scene', 'geometryCount'],
		sceneMaterialCount: ['scene', 'materialCount'], sceneUniqueTriangleSlots: ['scene', 'uniqueTriangles'], sceneInstancedMeshCount: ['scene', 'instancedMeshCount'], sceneBatchedMeshCount: ['scene', 'batchedMeshCount'],
		rendererInitializationMs: ['renderer', 'initializationMs'], heapAfterBytes: ['resources', 'jsHeapBytes'], rendererGpuMemoryBytes: ['resources', 'totalGpuMemoryBytes']
	};
	const headers = ['runId', 'evidenceLevel', 'engine', 'modelId', 'modelSourceSha256', 'profile', 'fileName', 'artifactSha256', 'createdAt', 'status', 'consumerVersion', 'consumerCommitSha', 'consumerSourceTreeSha256', 'dirty', 'environment', ...metricKeys, 'firstFrameAfterBuildMs', 'firstFrameAtMs', 'readyAtMs', 'texturesSettledAfterBuildMs', 'rendererReady', ...rendererKeys, 'warnings', 'error'];
	return toCsv([...headers, ...columns.map(([name]) => name)], dataset.runs.map((run) => [run.id, run.provenance === null ? 'file-only' : 'provenance-matched', run.engine, run.modelId, run.provenance?.model.sourceSha256 ?? null, run.profile, run.fileName, run.artifactSha256, run.createdAt, run.status, run.consumer.version, run.consumer.commitSha, run.consumer.sourceTreeSha256, run.consumer.dirty, JSON.stringify(run.environment), ...metricKeys.map((key) => run.measurements[key] ?? null), run.renderer?.firstFrameAfterBuildMs ?? null, run.renderer?.firstFrameAtMs ?? null, run.renderer?.readyAtMs ?? null, run.renderer?.texturesSettledAfterBuildMs ?? null, run.renderer?.ready ?? null, ...rendererKeys.map((key) => numericPath(run.renderer, rendererPaths[key])), run.warnings.join(' | '), run.error, ...columns.map(([, value]) => value(run))]));
}

export function exportEvaluationsCsv(dataset: ResearchDataset): string {
	validateDataset(dataset);
	const headers = ['evaluationId', 'runId', 'engine', 'evidenceLevel', 'modelId', 'evaluatorId', 'sessionId', 'referenceId', 'referenceNote', 'createdAt', 'ratingScale', ...criteria, 'notes'];
	const byRun = new Map(dataset.runs.map((run) => [run.id, run]));
	return toCsv(headers, dataset.evaluations.map((evaluation) => [evaluation.id, evaluation.runId, byRun.get(evaluation.runId)?.engine, byRun.get(evaluation.runId)?.provenance ? 'provenance-matched' : 'file-only', byRun.get(evaluation.runId)?.modelId, evaluation.evaluatorId, evaluation.sessionId, evaluation.referenceId, evaluation.referenceNote, evaluation.createdAt, '1–5; higher is better; N/A means not applicable', ...criteria.map((criterion) => evaluation.ratings[criterion]), evaluation.notes]));
}

export function importDataset(input: string): ResearchDataset {
	if (utf8ByteLength(input) > MAX_RESEARCH_DATASET_JSON_BYTES) throw new ResearchDatasetError('The research dataset exceeds the 16 MiB import limit.');
	let parsed: unknown;
	try { parsed = JSON.parse(input); }
	catch (cause) { throw new ResearchDatasetError('Import is not valid JSON.', { cause }); }
	validateDataset(parsed);
	const existing = loadDataset();
	const merged: ResearchDataset = { schema: DATASET_SCHEMA, exportedAt: new Date().toISOString(), runs: [...existing.runs], evaluations: [...existing.evaluations] };
	const runs = new Map(merged.runs.map((run) => [run.id, run]));
	for (const run of parsed.runs) {
		const duplicate = runs.get(run.id);
		if (duplicate && !sameRunRecord(duplicate, run)) throw new ResearchDatasetError(`Import conflicts with saved run id ${run.id}.`);
		if (!duplicate) { runs.set(run.id, run); merged.runs.push(run); }
	}
	const evaluations = new Map(merged.evaluations.map((evaluation) => [evaluation.id, evaluation]));
	for (const evaluation of parsed.evaluations) {
		const duplicate = evaluations.get(evaluation.id);
		if (duplicate && JSON.stringify(duplicate) !== JSON.stringify(evaluation)) throw new ResearchDatasetError(`Import conflicts with saved evaluation id ${evaluation.id}.`);
		if (!duplicate) { evaluations.set(evaluation.id, evaluation); merged.evaluations.push(evaluation); }
	}
	validateDataset(merged);
	return writeDataset(merged);
}

function utf8ByteLength(value: string) {
	let bytes = 0;
	for (let index = 0; index < value.length; index += 1) {
		const code = value.charCodeAt(index);
		if (code <= 0x7f) bytes += 1;
		else if (code <= 0x7ff) bytes += 2;
		else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) { bytes += 4; index += 1; }
		else bytes += 3;
	}
	return bytes;
}
