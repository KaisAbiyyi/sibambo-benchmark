import { gunzipSync, strFromU8, unzipSync } from 'fflate';
import type { RendererObservation } from '@sibambo/contracts';
import { readBoundedJsonText, sha256 } from '@sibambo/provenance';
import { admitE4File } from './e4-admission';
import { loadE4InWorker } from './e4-worker-client';
import { admitHistoricalFile } from './historical-admission';
import { loadHistoricalInWorker } from './historical-worker-client';
import { isKnownProducerProfile, producerProfiles, type ProducerProfile } from './producer-profile';
import type { BenchmarkRun, RendererEvidence } from './types';

export const benchmarkFormats = {
	e2: { format: 'canonical-v3', label: 'Canonical JSON v3 / gzip', accept: '.json,.gz', profiles: ['auto', ...producerProfiles], loaderProfile: 'canonical' },
	e3: { format: 'cleanpkg', label: 'CleanPKG ZIP', accept: '.cleanpkg,.zip', profiles: ['auto', ...producerProfiles], loaderProfile: 'cleanpkg' },
	e4: { format: 'bomc-1.2', label: 'BOMC 1.2', accept: '.bomc', profiles: producerProfiles }
} as const;
export type BenchmarkEngine = keyof typeof benchmarkFormats;

const timingDefinitions = {
	fileReadMs: 'File.arrayBuffer duration, excluding SHA-256.',
	admissionMs: 'SHA-256 and format checks, plus optional provenance policy and hash checks, excluding file read.',
	parseDecodeMs: 'Historical importer parse/decode wall time inside the worker. Unavailable for BOMC.',
	adaptationMs: 'Historical importer geometry adaptation wall time inside the worker. Unavailable for BOMC.',
	workerTotalMs: 'BOMC loader internal totalReadyMs. Historical adapters do not report this measurement.',
	workerRoundTripMs: 'Worker request to returned result, including startup and result transfer.',
	firstFrameAfterBuildMs: 'Viewport build start to first observed renderer frame.',
	texturesSettledAfterBuildMs: 'Viewport build start to first frame after requested textures settle, including decode failures.',
	firstFrameFromLoadMs: 'Main-thread load request to first observed renderer frame.',
	readyFromLoadMs: 'Main-thread load request to first frame after requested textures settle.',
	producerWallClockMs: 'Attached producer receipt total_wall_clock_ms, in its own timing origin. See raw receipt and schema.',
	producerStageMs: 'Observed producer receipt stage durations in milliseconds, using the attached schema. Missing stages are unavailable.',
	frame: 'Renderer submission and counters, not GPU frame time or FPS.'
};

export async function loadBenchmark(
	engine: BenchmarkEngine, profile: string, file: File, sidecar: File | null,
	signal: AbortSignal, onProgress: (message: string) => void
) {
	if (!(benchmarkFormats[engine].profiles as readonly string[]).includes(profile)) throw new Error('Select a compatible profile.');
	const loadStart = performance.now();
	const heapBeforeBytes = (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory?.usedJSHeapSize ?? null;
	let manifest: unknown;
	let issue: string | null = null;
	if (sidecar) {
		try { manifest = JSON.parse(await readBoundedJsonText(sidecar, 'Provenance sidecar')); }
		catch { issue = 'Provenance could not be read as bounded JSON.'; }
	}
	signal.throwIfAborted();
	const admitted = await (engine === 'e4' ? admitE4File(file, manifest) : admitHistoricalFile(file, engine, manifest));
	signal.throwIfAborted();
	// The worker transfers (detaches) the buffer, so anything that needs the bytes must read them first.
	const declaredTree = engine !== 'e4' && admitted.provenance ? embeddedEvolutionTree(engine, admitted.buffer) : undefined;
	const workerStart = performance.now();
	const model = await (engine === 'e4'
		? loadE4InWorker(admitted.buffer, file.name, signal, ({ message }) => onProgress(message))
		: loadEvolutionAware(engine, admitted, profile, file.name, signal, onProgress));
	const workerRoundTripMs = performance.now() - workerStart;
	signal.throwIfAborted();
	const e4 = 'bounds' in model ? model : null;
	if (e4 && e4.encodingContract?.profile !== profile) {
		throw new Error(e4.encodingContract
			? 'The embedded BOMC profile does not match the selected profile.'
			: 'This BOMC file has no embedded profile to verify. Use the legacy Capture workspace to inspect it.');
	}
	const historical = 'sourceProfile' in model.diagnostics ? model.diagnostics : null;
	// The importer reports the embedded fidelity declaration as sourceProfile. Legacy labels (canonical, cleanpkg) are not fidelity profiles.
	const embeddedProfile: ProducerProfile = e4?.encodingContract?.profile ?? (isKnownProducerProfile(historical?.sourceProfile) ? historical.sourceProfile : 'UNKNOWN');
	if (engine !== 'e4' && profile !== 'auto' && embeddedProfile !== profile) {
		throw new Error(embeddedProfile === 'UNKNOWN'
			? 'This artifact has no embedded fidelity profile. Select Auto-detect to record UNKNOWN.'
			: 'The embedded Evolution fidelity profile does not match the selected profile.');
	}
	const scene = model.preparedRuntimeScene;
	const typedArrayBytes =
		scene.meshes.reduce((sum, mesh) => sum + mesh.positions.byteLength + (mesh.normals?.byteLength ?? 0) + (mesh.uvs?.byteLength ?? 0), 0) +
		scene.groups.reduce((sum, group) => sum + group.indices.byteLength + group.matrices.byteLength + (group.batchPositions?.byteLength ?? 0) + (group.batchNormals?.byteLength ?? 0) + (group.batchUvs?.byteLength ?? 0), 0) +
		[...(scene.edgeSets ?? []), ...(scene.solidEdgeSets ?? [])].reduce((sum, edge) => sum + edge.positions.byteLength + edge.flags.byteLength + edge.matrices.byteLength, 0);
	const build = __SIBAMBO_APP_BUILD__;
	// Legacy provenance uses the container label. Modern receipts must match the wire profile and the producer source tree embedded in the artifact.
	const modernArtifact = engine !== 'e4' && embeddedProfile !== 'UNKNOWN';
	const embeddedTree = modernArtifact ? declaredTree : undefined;
	const storageProfile = engine === 'e4' || modernArtifact ? embeddedProfile : benchmarkFormats[engine].loaderProfile;
	let provenance = admitted.provenance;
	if (provenance && provenance.artifact.profile !== storageProfile) {
		issue = 'The embedded profile does not match the provenance record.';
		provenance = null;
	} else if (provenance && engine !== 'e4' && (modernArtifact || isKnownProducerProfile(provenance.artifact.profile)) &&
		provenance.producer.sourceTreeSha256 !== embeddedTree) {
		issue = 'The embedded producer source tree does not match the provenance record.';
		provenance = null;
	}
	issue ??= admitted.evidenceIssue;
	const id = crypto.randomUUID();
	const run: BenchmarkRun = {
		schemaVersion: 1, id, loadAttemptId: id, engine, profile: storageProfile, producerProfile: embeddedProfile,
		modelId: provenance?.model.id ?? (e4?.modelName?.trim() || file.name),
		fileName: file.name, artifactSha256: admitted.artifactSha256, provenance,
		evidenceLevel: provenance ? 'provenance-matched' : 'file-only',
		createdAt: new Date().toISOString(), status: 'loading', renderer: null, screenshot: null, error: null,
		consumer: { commitSha: build.commit, sourceTreeSha256: build.sourceSha256, dirty: build.dirty, version: build.version },
		environment: {
			userAgent: navigator.userAgent, language: navigator.language, platform: navigator.platform,
			hardwareConcurrency: navigator.hardwareConcurrency,
			deviceMemoryGiB: (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null,
			timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, devServer: import.meta.env.DEV
		},
		measurements: {
			fileBytes: file.size, sourceBytes: null, sizeRatio: null, sizeReductionPercent: null, sizeReductionBytes: null,
			fileReadMs: admitted.fileReadMs, admissionMs: admitted.admissionMs, workerRoundTripMs,
			workerTotalMs: e4?.diagnostics.timings.totalReadyMs ?? null,
			parseDecodeMs: historical?.timings.parseDecodeMs ?? null, adaptationMs: historical?.timings.adaptationMs ?? null,
			firstFrameFromLoadMs: null, readyFromLoadMs: null, heapBeforeBytes, totalGpuMemoryBytes: null,
			faces: model.counts.faces, instances: model.counts.instances, vertices: scene.totalVertices ?? null,
			entities: 'entities' in model.counts ? model.counts.entities : null,
			geometryBuffers: scene.meshes.length, drawGroups: scene.groups.length,
			drawInstances: scene.groups.reduce((sum, group) => sum + group.matrices.length / 16, 0),
			triangles: e4?.diagnostics.triangles ?? scene.totalTriangles ?? scene.groups.reduce((sum, group) => sum + group.indices.length / 3, 0),
			materials: model.appearance.materials.length, textures: model.appearance.assets.length,
			typedArrayBytes,
			texturePayloadBytes: model.appearance.assets.reduce((sum, asset) => sum + asset.bytes.byteLength, 0),
			sceneCount: model.scenes.length, clipPlaneCount: model.clipPlanes?.length ?? 0
		},
		diagnostics: {
			instrumentManifest: build, timingDefinitions, sourceFormat: model.diagnostics, artifactFormat: benchmarkFormats[engine].format,
			encodingContract: e4?.encodingContract ?? null, fidelity: 'NOT_RUN'
		},
		warnings: issue ? ['Provenance sidecar not matched: ' + issue] : []
	};
	return { model, run, loadStart };
}

export function observeBenchmark(run: BenchmarkRun, observation: RendererObservation, loadStart: number, buildStart: number, sceneId: string | null) {
	const elapsed = (at: number | null, start: number) => at === null ? null : Math.max(0, at - start);
	const renderer: RendererEvidence = {
		capturedAt: new Date().toISOString(), backend: observation.backend, viewport: observation.viewport,
		firstFrameAtMs: observation.firstFrameAtMs, readyAtMs: observation.readyAtMs,
		firstFrameAfterBuildMs: elapsed(observation.firstFrameAtMs, buildStart),
		texturesSettledAfterBuildMs: elapsed(observation.readyAtMs, buildStart),
		ready: observation.readyAtMs !== null, camera: observation.camera ?? null, scene: observation.scene ?? {},
		renderer: observation.renderer ?? {}, resources: observation.resources ?? {}, appearance: observation.appearance ?? {}, frame: {}
	};
	return {
		...run, renderer, status: renderer.ready ? 'ready' : 'loading',
		measurements: { ...run.measurements, firstFrameFromLoadMs: elapsed(observation.firstFrameAtMs, loadStart), readyFromLoadMs: elapsed(observation.readyAtMs, loadStart) },
		diagnostics: { ...run.diagnostics, activeSceneId: sceneId }
	} satisfies BenchmarkRun;
}

const MAX_EMBEDDED_BYTES = 512 * 1024 * 1024;
const treePattern = /^[a-f0-9]{64}$/;

/** E2/E3 loader profile: an explicit Exact/Visual/Research selection forces the Evolution reader; Auto-detect lets the importer choose by content. */
async function loadEvolutionAware(
	engine: 'e2' | 'e3', admitted: Pick<Awaited<ReturnType<typeof admitHistoricalFile>>, 'buffer'>, selected: string, name: string,
	signal: AbortSignal, onProgress: (message: string) => void
) {
	const legacy = benchmarkFormats[engine].loaderProfile;
	const explicit = isKnownProducerProfile(selected) ? selected : null;
	// A sidecar's profile never drives the reader: a disagreeing receipt downgrades to file-only below instead of blocking the load.
	// E3 sniffs modern CleanPKG 1.1 itself; E2 must be tried without a legacy profile first because a legacy label on a modern document is a mismatch.
	const attempts: Array<typeof legacy | ProducerProfile | undefined> = explicit ? [explicit] : engine === 'e3' ? [legacy] : [undefined, legacy];
	let failure: unknown;
	for (const [index, attempt] of attempts.entries()) {
		try {
			// loadHistoricalInWorker transfers its buffer; only the last attempt may consume the original.
			const buffer = index === attempts.length - 1 ? admitted.buffer : admitted.buffer.slice(0);
			return await loadHistoricalInWorker(buffer, engine, attempt as never, name, signal, ({ message }) => onProgress(message));
		} catch (cause) {
			failure = cause;
			const text = cause instanceof Error ? cause.message : '';
			if (attempt === undefined && text === 'E2 requires the canonical profile.') continue;
			break;
		}
	}
	const text = failure instanceof Error ? failure.message : '';
	if (explicit && /Evolution profile does not match/.test(text)) throw new Error('The embedded Evolution fidelity profile does not match the selected profile.');
	if (explicit && (/requires CleanPKG 1\.1\.0/.test(text) || text === 'E2 requires the canonical profile.')) {
		throw new Error('This artifact has no embedded fidelity profile. Select Auto-detect to record UNKNOWN.');
	}
	throw failure;
}

/** Producer source tree declared inside an Evolution artifact, read only to cross-check an attached modern provenance record. */
export function embeddedEvolutionTree(engine: 'e2' | 'e3', buffer: ArrayBuffer): string | null {
	try {
		const bytes = new Uint8Array(buffer);
		let document: unknown;
		if (engine === 'e3') {
			const entries = unzipSync(bytes, { filter: (file) => file.name === 'manifest.json' && file.originalSize <= MAX_EMBEDDED_BYTES });
			document = JSON.parse(strFromU8(entries['manifest.json']));
		} else {
			const text = bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes;
			if (text.byteLength > MAX_EMBEDDED_BYTES) return null;
			document = JSON.parse(strFromU8(text));
		}
		const evolution = record(document)?.evolution;
		const tree = record(evolution)?.source_tree_sha256;
		return typeof tree === 'string' && treePattern.test(tree) ? tree : null;
	} catch { return null; }
}

const hashPattern = /^[0-9a-f]{64}$/i;
const MAX_ORIGINAL_BYTES = 512 * 1024 * 1024;
const MAX_PERFORMANCE_BYTES = 1024 * 1024;
type FileIdentity = { name: string; bytes: number; sha256: string };
type SourceIdentity = Omit<FileIdentity, 'name'>;
type PerformanceReceipt = FileIdentity & {
	raw: string; schema: string | null; status: 'MATCHED' | 'NOT_RUN'; reason: string | null;
	producerWallClockMs: number | null; producerStageMs: Record<string, number> | null; source: SourceIdentity | null;
};
export type ReviewNotes = { notes: string; role: string | null; experience: string | null; consentRecorded: boolean | null };
export type SimpleEvidence = {
	version: 1; review: ReviewNotes; original: FileIdentity | null; sourceBinding: 'provenance' | 'performance-receipt' | 'NOT_RUN';
	performance: PerformanceReceipt | null;
};

function record(value: unknown): Record<string, unknown> | null {
	return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function sourceIdentity(bytes: unknown, hash: unknown): SourceIdentity | null {
	return typeof bytes === 'number' && Number.isSafeInteger(bytes) && bytes > 0 && typeof hash === 'string' && hashPattern.test(hash)
		? { bytes, sha256: hash.toLowerCase() } : null;
}

function milliseconds(value: unknown): number | null {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

export async function readPerformanceReceipt(file: File, run: BenchmarkRun): Promise<PerformanceReceipt> {
	if (file.size <= 0 || file.size > MAX_PERFORMANCE_BYTES) throw new Error('Performance JSON is empty or exceeds 1 MiB.');
	const buffer = await file.arrayBuffer();
	let raw: string;
	try { raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer); }
	catch { throw new Error('Performance evidence must be valid UTF-8 JSON.'); }
	let input: Record<string, unknown> | null;
	try { input = record(JSON.parse(raw.replace(/^\uFEFF/, ''))); }
	catch { throw new Error('Performance evidence must be valid JSON.'); }
	if (!input) throw new Error('Performance evidence must be a JSON object.');
	const schema = typeof input.schema_version === 'string' ? input.schema_version : null;
	const supported = schema === 't8-runtime-capture-v1' || schema === 'adaptive-preview-runtime-v1';
	const artifact = sourceIdentity(input.bomc_bytes, input.bomc_sha256);
	const declaredProfile = schema === 't8-runtime-capture-v1' ? input.actual_bomc_profile : record(input.actual_contract)?.profile;
	const matches = run.engine === 'e4' && artifact?.sha256 === run.artifactSha256 && artifact?.bytes === run.measurements.fileBytes &&
		input.profile === run.profile && declaredProfile === run.profile;
	const validRun = input.export_status === 'success' && input.real_runtime_evidence === true;
	const reason = !supported ? 'Unrecognized receipt schema. Raw JSON retained without extracting measurements.'
		: !matches ? 'Receipt artifact or profile does not match the loaded model.'
			: !validRun ? 'Receipt does not record a successful runtime export.' : null;
	const timings = record(input.timings);
	const stageDurations = record(schema === 't8-runtime-capture-v1' ? timings?.stage_timings : timings?.stage_timings_ms);
	const stages = Object.entries(stageDurations ?? {}).flatMap(([stage, value]) => {
		const duration = milliseconds(schema === 't8-runtime-capture-v1' ? record(value)?.duration_ms : value);
		return duration === null ? [] : [[stage, duration] as const];
	});
	return {
		name: file.name, bytes: buffer.byteLength, sha256: await sha256(buffer), raw, schema, reason,
		status: reason ? 'NOT_RUN' : 'MATCHED',
		producerWallClockMs: reason ? null : milliseconds(timings?.total_wall_clock_ms),
		producerStageMs: reason || stages.length === 0 ? null : Object.fromEntries(stages),
		source: reason ? null : sourceIdentity(input.source_model_bytes, input.source_model_sha256)
	};
}

export async function finishBenchmark(run: BenchmarkRun, skp: File | null, performanceFile: File | null, review: ReviewNotes): Promise<BenchmarkRun> {
	const receipt = performanceFile ? await readPerformanceReceipt(performanceFile, run) : null;
	if (skp && (!/\.skp$/i.test(skp.name) || skp.size <= 0 || skp.size > MAX_ORIGINAL_BYTES)) {
		throw new Error('Original SketchUp evidence must be a nonempty .skp file no larger than 512 MiB.');
	}
	const original = skp ? { name: skp.name, bytes: skp.size, sha256: await sha256(await skp.arrayBuffer()) } : null;
	const sidecarSource = sourceIdentity(run.provenance?.model.sourceBytes, run.provenance?.model.sourceSha256);
	const receiptSource = receipt?.source ?? null;
	const matches = (source: SourceIdentity | null) => Boolean(original && source && original.bytes === source.bytes && original.sha256 === source.sha256);
	const conflicts = sidecarSource && receiptSource && (sidecarSource.bytes !== receiptSource.bytes || sidecarSource.sha256 !== receiptSource.sha256);
	const sourceBinding = conflicts ? 'NOT_RUN' : matches(sidecarSource) ? 'provenance' : matches(receiptSource) ? 'performance-receipt' : 'NOT_RUN';
	const artifactBytes = run.measurements.fileBytes;
	const comparable = original && sourceBinding !== 'NOT_RUN' && typeof artifactBytes === 'number';
	const evidence: SimpleEvidence = { version: 1, review, original, sourceBinding, performance: receipt };
	return {
		...run,
		measurements: {
			...run.measurements, sourceBytes: original?.bytes ?? null,
			sizeRatio: comparable ? artifactBytes / original.bytes : null,
			sizeReductionPercent: comparable ? 100 * (original.bytes - artifactBytes) / original.bytes : null,
			sizeReductionBytes: comparable ? original.bytes - artifactBytes : null,
			producerWallClockMs: receipt?.producerWallClockMs ?? null
		},
		diagnostics: { ...run.diagnostics, simpleBenchmark: evidence },
		warnings: [...run.warnings, ...(receipt?.reason ? [receipt.reason] : []),
			...(original && sourceBinding === 'NOT_RUN' ? ['Original source binding could not be verified. Size reduction was not calculated.'] : [])]
	};
}

export function simpleEvidence(run: BenchmarkRun): SimpleEvidence | null {
	const value = record(run.diagnostics.simpleBenchmark);
	const review = record(value?.review);
	return value?.version === 1 && typeof review?.notes === 'string' ? value as SimpleEvidence : null;
}

export function relatedSource(run: BenchmarkRun) {
	const evidence = simpleEvidence(run);
	if (evidence?.sourceBinding !== 'NOT_RUN' && evidence?.original) return evidence.original.sha256;
	return sourceIdentity(run.provenance?.model.sourceBytes, run.provenance?.model.sourceSha256)?.sha256 ?? null;
}
