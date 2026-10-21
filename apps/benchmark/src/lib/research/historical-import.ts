import { Box3, ShapeUtils, Vector2, Vector3 } from 'three';
import type { EngineFormat, EngineId, PartKey, Point3 } from '@sibambo/contracts';
import type { ClipPlaneRecord, SceneProfile } from '@sibambo/contracts';
import type { PreparedRuntimeGeometryGroup, PreparedRuntimeGeometryScene } from '@sibambo/scene-runtime/types';
import { isCanonicalV3, validateCanonicalV3, canonicalV3ToLegacyBom, type CanonicalV3 } from './engines/canonical-v3';
import type { BomEntity, BomModelJson, BomVector } from './engines/legacy-document';
import { CleanPackageLoader } from './engines/cleanpkg/clean-package-loader';
import { isEvolutionE1, isEvolutionE2, loadEvolutionCanonical, loadEvolutionE1, loadEvolutionE3 } from './engines/evolution-document';

export type HistoricalEngine = Extract<EngineId, 'e1' | 'e2' | 'e3'>;
export type HistoricalProfile = 'visual' | 'standard' | 'full' | 'canonical' | 'cleanpkg' | 'research' | 'exact';
export type HistoricalImportedModel = {
	preparedRuntimeScene: PreparedRuntimeGeometryScene;
	appearance: { materials: Array<{ id: string; index: number; name?: string; baseColorRgba?: [number, number, number, number]; opacity: number; colorSpace: string; textureAsset?: string; textureWidthM?: number; textureHeightM?: number }>; assets: Array<{ path: string; bytes: Uint8Array }> };
	counts: { faces: number; entities: number | null; instances: number | null; meshes: number };
	diagnostics: {
		format: EngineFormat;
		sourceTreeSha256?: string;
		sourceProfile: string;
		textureReferences: number;
		limitations: string[];
		cleanpkg?: Record<string, unknown>;
		solidPreparationPasses?: number;
		timings: { totalMs: number; parseDecodeMs: number; adaptationMs: number };
	};
	scenes: SceneProfile[];
	activeSceneId: string | null;
	clipPlanes: ClipPlaneRecord[];
};
type HistoricalImportedModelCore = Omit<HistoricalImportedModel, 'diagnostics'> & {
	diagnostics: Omit<HistoricalImportedModel['diagnostics'], 'timings'>;
};

const MAX_INPUT_BYTES = 256 * 1024 * 1024;
const MAX_INFLATED_BYTES = 512 * 1024 * 1024;
const MAX_ENTITIES = 750_000;
const MAX_VERTICES = 3_000_000;
const MAX_DEPTH = 80;
const MAX_COORDINATE = 100_000;
const IDENTITY_MATRIX = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

type HistoricalFace = { id: string; surface: string; color?: string; textureName?: string; areaM2: number; vertices: Point3[]; holes: Point3[][] };
type HistoricalImportTimingAccumulator = { parseDecodeMs: number; adaptationMs: number };

export async function importHistoricalModel(engine: HistoricalEngine, input: Uint8Array, sourceName: string, profile?: HistoricalProfile): Promise<HistoricalImportedModel> {
	const started = nowMs();
	const timings: HistoricalImportTimingAccumulator = { parseDecodeMs: 0, adaptationMs: 0 };
	const result = await importHistoricalModelCore(engine, input, sourceName, profile, timings);
	return {
		...result,
		diagnostics: {
			...result.diagnostics,
			timings: {
				totalMs: Math.max(0, nowMs() - started),
				parseDecodeMs: Math.max(0, timings.parseDecodeMs),
				adaptationMs: Math.max(0, timings.adaptationMs)
			}
		}
	};
}

async function importHistoricalModelCore(engine: HistoricalEngine, input: Uint8Array, sourceName: string, profile: HistoricalProfile | undefined, timings: HistoricalImportTimingAccumulator): Promise<HistoricalImportedModelCore> {
	if (input.byteLength > MAX_INPUT_BYTES) throw new Error('Historical model exceeds the 256 MiB input limit.');
	if (engine === 'e3') {
		if (!isZip(input)) throw new Error('E3 requires a CleanPKG ZIP container.');
		let modernGraph: Awaited<ReturnType<typeof loadEvolutionE3>> | null = null;
		if (profile === 'visual' || profile === 'research' || profile === 'exact') modernGraph = await measureAsync(timings, 'parseDecodeMs', () => loadEvolutionE3(input));
		else {
			const sniffStarted = nowMs();
			try {
				modernGraph = await loadEvolutionE3(input);
				timings.parseDecodeMs += Math.max(0, nowMs() - sniffStarted);
			}
			catch (cause) {
				if (!(cause instanceof Error) || !cause.message.includes('requires CleanPKG 1.1.0')) throw cause;
			}
		}
		if (modernGraph) {
			const graph = modernGraph;
			const modern = measureSync(timings, 'adaptationMs', () => loadEvolutionCanonical(graph, 'e3'));
			if ((profile === 'visual' || profile === 'research' || profile === 'exact') && modern.profile !== profile) throw new Error('E3 Evolution profile does not match the provenance sidecar.');
			return {
				...modern,
					diagnostics: {
						format: 'cleanpkg', sourceProfile: modern.profile, sourceTreeSha256: modern.diagnostics.sourceTreeSha256, textureReferences: modern.diagnostics.textureReferences,
						limitations: modern.diagnostics.limitations, cleanpkg: { version: modern.diagnostics.version },
						solidPreparationPasses: modern.diagnostics.solidPreparationPasses
					}
			};
		}
		if (profile !== 'cleanpkg') throw new Error('E3 requires cleanpkg for legacy 1.0 or visual/research/exact for Evolution 1.1.');
			const result = await new CleanPackageLoader().load(input, sourceName);
			timings.parseDecodeMs += Math.max(0,
				result.diagnostics.archiveReadMs + result.diagnostics.manifestParseMs + result.diagnostics.binaryDecodeMs
			);
			timings.adaptationMs += Math.max(0, result.diagnostics.scenePrepMs);
		if (!result.preparedRuntimeScene.groups.length) throw new Error('CleanPKG contains no renderable geometry.');
		const definitionSurfaceCount = result.manifest.definitions?.reduce((sum, definition) => sum + (definition.geometry?.binary?.surface_count ?? 0), 0) ?? 0;
		return {
			preparedRuntimeScene: result.preparedRuntimeScene,
			appearance: { materials: result.materials, assets: result.assets },
			counts: { faces: result.faces.length + definitionSurfaceCount, entities: null, instances: result.diagnostics.instanceCount, meshes: result.preparedRuntimeScene.meshes.length },
			diagnostics: {
				format: 'cleanpkg', sourceProfile: 'cleanpkg', textureReferences: result.diagnostics.textureCount,
				cleanpkg: { ...result.diagnostics },
				limitations: ['E3 CleanPKG importer is app-owned and render-only; Rooms analysis is not run.', 'The historical producer capture remains required for fidelity validation.']
			}, scenes: [], activeSceneId: null, clipPlanes: []
		};
	}
	const parseStarted = nowMs();
	const bytes = engine === 'e2' ? await maybeInflate(input) : input;
	let document: unknown;
	try { document = JSON.parse(new TextDecoder().decode(bytes)) as unknown; }
	catch { throw new Error(`${engine.toUpperCase()} requires valid JSON${engine === 'e2' ? ' or bounded gzip JSON' : ''}.`); }
	timings.parseDecodeMs += Math.max(0, nowMs() - parseStarted);
	let parsed: BomModelJson;
	let instanceCount: number | null = null;
	let entityCount: number | null = null;
	if (engine === 'e1') {
		if (isEvolutionE1(document)) {
			const modern = measureSync(timings, 'adaptationMs', () => loadEvolutionE1(document));
			if (profile !== undefined && modern.profile !== profile) throw new Error('E1 Evolution profile does not match the provenance sidecar.');
			return {
				...modern,
					diagnostics: {
						format: 'tiered-json', sourceProfile: modern.profile, sourceTreeSha256: modern.diagnostics.sourceTreeSha256, textureReferences: modern.diagnostics.textureReferences,
						limitations: modern.diagnostics.limitations, solidPreparationPasses: modern.diagnostics.solidPreparationPasses
					}
			};
		}
		if (!isRecord(document) || document.schema_version !== '2.0' || !['visual', 'standard', 'full'].includes(String(document.export_level))) throw new Error('E1 requires its historical tiered JSON schema 2.0.');
		if (profile !== undefined && document.export_level !== profile) throw new Error('E1 export profile does not match the provenance sidecar.');
		if (!Array.isArray(document.entities)) throw new Error('E1 requires an entities array.');
		parsed = document as BomModelJson;
	} else {
		if (isEvolutionE2(document)) {
			const modern = measureSync(timings, 'adaptationMs', () => loadEvolutionCanonical(document, 'e2'));
			if (profile !== undefined && modern.profile !== profile) throw new Error('E2 Evolution profile does not match the provenance sidecar.');
			return {
				...modern,
					diagnostics: {
						format: 'canonical-v3', sourceProfile: modern.profile, sourceTreeSha256: modern.diagnostics.sourceTreeSha256, textureReferences: modern.diagnostics.textureReferences,
						limitations: modern.diagnostics.limitations, solidPreparationPasses: modern.diagnostics.solidPreparationPasses
					}
			};
		}
		if (profile !== 'canonical') throw new Error('E2 requires the canonical profile.');
		if (!isCanonicalV3(document)) throw new Error('E2 requires BOM Engine Canonical v3.');
		const adaptationStarted = nowMs();
		const errors = validateCanonicalV3(document);
		if (errors.length) throw new Error(`E2 canonical v3 rejected: ${errors.slice(0, 3).join('; ')}`);
		instanceCount = (document as CanonicalV3).nodes.filter((node) => node.kind === 'component_instance').length;
		entityCount = (document as CanonicalV3).nodes.length;
		parsed = canonicalV3ToLegacyBom(document);
		timings.adaptationMs += Math.max(0, nowMs() - adaptationStarted);
	}
	const adaptationStarted = nowMs();
	const faces = collectHistoricalFaces(parsed);
	if (!faces.length) throw new Error(`${engine.toUpperCase()} contains no renderable faces.`);
	const scene = prepareHistoricalFaces(faces);
	timings.adaptationMs += Math.max(0, nowMs() - adaptationStarted);
	return {
		preparedRuntimeScene: scene,
		appearance: { materials: [], assets: [] },
		counts: { faces: faces.length, entities: entityCount, instances: instanceCount, meshes: scene.meshes.length },
			diagnostics: {
				format: engine === 'e1' ? 'tiered-json' : 'canonical-v3',
				sourceProfile: engine === 'e2' ? 'canonical' : String(parsed.export_level ?? profile),
			textureReferences: faces.filter((face) => face.textureName).length,
			limitations: [
				...(engine === 'e1' ? ['E1 native entity and component instance counts are unavailable and are exported as N/A.'] : []),
				'Historical E1/E2 importer preserves polygon loops and node transforms as rendered triangles; this does not prove parity with the original historical viewer.',
				'Historical JSON texture references are not embedded; material/texture fidelity is not measured.'
			]
		}, scenes: [], activeSceneId: null, clipPlanes: []
	};
}

function nowMs() {
	return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function measureSync<T>(timings: HistoricalImportTimingAccumulator, key: keyof HistoricalImportTimingAccumulator, run: () => T): T {
	const started = nowMs();
	try { return run(); }
	finally { timings[key] += Math.max(0, nowMs() - started); }
}

async function measureAsync<T>(timings: HistoricalImportTimingAccumulator, key: keyof HistoricalImportTimingAccumulator, run: () => Promise<T>): Promise<T> {
	const started = nowMs();
	try { return await run(); }
	finally { timings[key] += Math.max(0, nowMs() - started); }
}

function collectHistoricalFaces(document: BomModelJson): HistoricalFace[] {
	const faces: HistoricalFace[] = [];
	const faceIdCounts = new Map<string, number>();
	let entityCount = 0;
	let vertexCount = 0;
	const walk = (entity: BomEntity, depth: number) => {
		if (++entityCount > MAX_ENTITIES) throw new Error('Historical JSON exceeds the 750,000 entity limit.');
		if (depth > MAX_DEPTH) throw new Error('Historical JSON entity nesting exceeds 80 levels.');
		if (entity.type === 'Face' && Array.isArray(entity.vertices) && entity.vertices.length >= 3) {
			vertexCount += entity.vertices.length + (entity.holes ?? []).reduce((sum, loop) => sum + loop.length, 0);
			if (vertexCount > MAX_VERTICES) throw new Error('Historical JSON exceeds the 3,000,000 vertex limit.');
			const vertices = entity.vertices.map((vertex) => toWorld(vertex.position));
			const holes = (entity.holes ?? []).map((loop) => loop.map(toWorld));
			const sourceId = entity.id || `face-${faces.length + 1}`;
			const sequence = (faceIdCounts.get(sourceId) ?? 0) + 1;
			faceIdCounts.set(sourceId, sequence);
			faces.push({
				id: sequence === 1 ? sourceId : `${sourceId}#${sequence}`,
				surface: entity.surface_type || 'other',
				color: entity.mat_color || entity.material_front?.color?.hex || undefined,
				textureName: entity.material_front?.texture?.filename || entity.material_front?.texture?.source_path || entity.material_front?.name || undefined,
				areaM2: finite(entity.area_m2 ?? 0, 'face area'), vertices, holes
			});
		}
		for (const child of entity.children ?? []) walk(child, depth + 1);
	};
	for (const entity of document.entities ?? []) walk(entity, 0);
	return faces;
}

function prepareHistoricalFaces(faces: HistoricalFace[]): PreparedRuntimeGeometryScene {
	const positions: number[] = [];
	const grouped = new Map<string, { key: PartKey; color?: string; faceCount: number; indices: number[]; sourceFaces: number[]; areas: number[] }>();
	for (const [faceIndex, face] of faces.entries()) {
		const points = [...face.vertices, ...face.holes.flat()];
		const baseIndex = positions.length / 3;
		for (const point of points) positions.push(point.x, point.y, point.z);
		const normal = polygonNormal(face.vertices);
		const projected = project(face.vertices, face.holes, normal);
		const triangles = ShapeUtils.triangulateShape(projected.contour, projected.holes);
		if (!triangles.length) continue;
		const key = groupKey(face.surface);
		const color = safeColor(face.color);
		const id = `${key}:${color ?? ''}`;
		let bucket = grouped.get(id);
		if (!bucket) { bucket = { key, color, faceCount: 0, indices: [], sourceFaces: [], areas: [] }; grouped.set(id, bucket); }
		bucket.faceCount += 1;
		let triangleArea = 0;
		for (const triangle of triangles) {
			let [a, b, c] = triangle;
			const pa = points[a], pb = points[b], pc = points[c];
			const cross = new Vector3(pb.x - pa.x, pb.y - pa.y, pb.z - pa.z).cross(new Vector3(pc.x - pa.x, pc.y - pa.y, pc.z - pa.z));
			if (cross.dot(new Vector3(normal.x, normal.y, normal.z)) < 0) [b, c] = [c, b];
			bucket.indices.push(baseIndex + a, baseIndex + b, baseIndex + c);
			triangleArea += cross.length() / 2;
			bucket.sourceFaces.push(faceIndex);
			bucket.areas.push(face.areaM2 || cross.length() / 2);
		}
		if (!face.areaM2) face.areaM2 = triangleArea;
	}
	const positionBuffer = new Float32Array(positions);
	const geometryMesh = { sourceMeshIndex: 0, positions: positionBuffer };
	const groups: PreparedRuntimeGeometryGroup[] = [];
	let totalTriangles = 0;
	for (const bucket of grouped.values()) {
		const indices = positionBuffer.length / 3 <= 65_535 ? new Uint16Array(bucket.indices) : new Uint32Array(bucket.indices);
		const box = new Box3();
		for (const index of indices) box.expandByPoint(new Vector3(positionBuffer[index * 3], positionBuffer[index * 3 + 1], positionBuffer[index * 3 + 2]));
		const center = box.getCenter(new Vector3());
		const radius = Array.from(indices).reduce((max: number, index: number) => Math.max(max, center.distanceTo(new Vector3(positionBuffer[index * 3], positionBuffer[index * 3 + 1], positionBuffer[index * 3 + 2]))), 0);
		groups.push({
			key: bucket.key, baseColor: bucket.color, sourceMeshIndex: 0, definitionIndex: -1, faceCount: bucket.faceCount,
			indices, matrices: IDENTITY_MATRIX.slice(), sourceFaceIndicesByTriangle: Uint32Array.from(bucket.sourceFaces),
			sourceFaceAreasByTriangle: Float32Array.from(bucket.areas), occurrenceHierarchyDepths: new Uint16Array([0]),
			localBounds: { min: box.min.toArray() as [number, number, number], max: box.max.toArray() as [number, number, number], sphereCenter: center.toArray() as [number, number, number], sphereRadius: radius },
			worldBounds: { min: box.min.toArray() as [number, number, number], max: box.max.toArray() as [number, number, number] },
			baseY: box.min.y, topY: box.max.y
		});
		totalTriangles += indices.length / 3;
	}
	return { meshes: [geometryMesh], groups, totalUnits: groups.length, totalTriangles, totalVertices: positionBuffer.length / 3 };
}

async function maybeInflate(bytes: Uint8Array) {
	if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
	const reader = new Blob([bytes.slice().buffer as ArrayBuffer]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	try {
		while (true) {
			const { value, done } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > MAX_INFLATED_BYTES) { await reader.cancel(); throw new Error('E2 inflated data exceeds the 512 MiB limit.'); }
			chunks.push(value);
		}
	} catch (cause) {
		if (cause instanceof Error && cause.message.includes('512 MiB')) throw cause;
		throw new Error('E2 gzip stream is invalid.');
	}
	const inflated = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) { inflated.set(chunk, offset); offset += chunk.length; }
	return inflated;
}

function toWorld(point: BomVector): Point3 {
	return { x: finite(point.x, 'coordinate'), y: finite(point.z, 'coordinate'), z: -finite(point.y, 'coordinate') };
}
function finite(value: unknown, label: string) {
	const number = Number(value);
	if (!Number.isFinite(number) || Math.abs(number) > MAX_COORDINATE) throw new Error(`Historical JSON has an invalid ${label}.`);
	return number;
}
function polygonNormal(points: Point3[]): Point3 {
	const normal = { x: 0, y: 0, z: 0 };
	for (let index = 0; index < points.length; index += 1) {
		const current = points[index], next = points[(index + 1) % points.length];
		normal.x += (current.y - next.y) * (current.z + next.z);
		normal.y += (current.z - next.z) * (current.x + next.x);
		normal.z += (current.x - next.x) * (current.y + next.y);
	}
	const magnitude = Math.hypot(normal.x, normal.y, normal.z) || 1;
	return { x: normal.x / magnitude, y: normal.y / magnitude, z: normal.z / magnitude };
}
function project(outer: Point3[], holes: Point3[][], normal: Point3) {
	const axis = Math.abs(normal.x) > Math.abs(normal.y) && Math.abs(normal.x) > Math.abs(normal.z) ? 'x' : Math.abs(normal.y) > Math.abs(normal.z) ? 'y' : 'z';
	const projectPoint = (point: Point3) => axis === 'x' ? new Vector2(point.y, point.z) : axis === 'y' ? new Vector2(point.x, point.z) : new Vector2(point.x, point.y);
	return { contour: outer.map(projectPoint), holes: holes.map((loop) => loop.map(projectPoint)) };
}
function groupKey(surface: string): PartKey {
	if (surface === 'floor') return 'floor';
	if (surface === 'ceiling') return 'ceiling';
	if (surface === 'roof' || surface === 'roof_slope') return 'roof';
	if (surface.includes('wall')) return 'walls';
	if (surface === 'door') return 'doors';
	if (surface === 'window') return 'windows';
	if (surface === 'structure') return 'structure';
	if (surface === 'furniture') return 'furniture';
	return 'other';
}
function safeColor(value?: string) {
	if (typeof value !== 'string' || !/^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) return undefined;
	return value;
}
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function isZip(bytes: Uint8Array) { return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && [0x03, 0x05, 0x07].includes(bytes[2]) && [0x04, 0x06, 0x08].includes(bytes[3]); }
