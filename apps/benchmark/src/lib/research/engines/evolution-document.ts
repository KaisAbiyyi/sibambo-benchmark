import { Box3, Matrix4, Vector3 } from 'three';
import type { CleanMaterialRuntime, ClipPlaneRecord, PartKey, SceneProfile } from '@sibambo/contracts';
import type { PreparedRuntimeGeometryGroup, PreparedRuntimeGeometryMesh, PreparedRuntimeGeometryScene } from '@sibambo/scene-runtime/types';
import { prepareSolidCoplanarScene } from '@sibambo/scene-runtime';
import { unzipCleanPackageEntries } from './cleanpkg/clean-package-loader';

const CONTRACT = 'sibambo-evolution-fidelity-v1';
const MAX_NODES = 750_000;
const MAX_DEPTH = 80;
const MAX_TRIANGLES = 8_000_000;
const MAX_COORDINATE = 100_000;
const MISSING_U32 = 0xffff_ffff;
const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const AXIS_TO_THREE = new Matrix4().set(
	1, 0, 0, 0,
	0, 0, 1, 0,
	0, -1, 0, 0,
	0, 0, 0, 1
);
const AXIS_FROM_THREE = AXIS_TO_THREE.clone().invert();

type Json = Record<string, unknown>;
type Vec3 = [number, number, number];
type ModernEvolutionEngine = 'e1' | 'e2' | 'e3';

export type EvolutionDocumentLoadResult = {
	preparedRuntimeScene: PreparedRuntimeGeometryScene;
	appearance: { materials: CleanMaterialRuntime[]; assets: Array<{ path: string; bytes: Uint8Array }> };
	counts: { faces: number; entities: number | null; instances: number | null; meshes: number };
	profile: 'visual' | 'research' | 'exact';
	scenes: SceneProfile[];
	activeSceneId: string | null;
	clipPlanes: ClipPlaneRecord[];
	diagnostics: { textureReferences: number; limitations: string[]; version: string };
};

type CanonicalGraph = Json & {
	evolution: Json;
	tags?: Json[];
	materials?: Json[];
	transforms?: unknown[][];
	meshes?: Json[];
	definitions?: Json[];
	nodes?: Json[];
	scenes?: Json[];
	clip_planes?: Json[];
	assets?: Json[];
};

type RuntimeOccurrence = {
	worldSketch: Matrix4;
	worldThree: Matrix4;
	handle: string;
	definitionId: string;
	instanceId: string;
	instanceIndex: number;
	tagIndex: number;
	hierarchyIndex: number;
	hierarchyDepth: number;
	materialOverrideId?: string;
};

export function isEvolutionE1(value: unknown): value is Json {
	return isRecord(value) && value.schema_version === '2.2' && value.format === 'sibambo-evolution-e1' && isEvolutionMetadata(value.evolution, 'e1');
}

export function isEvolutionE2(value: unknown): value is CanonicalGraph {
	if (!isRecord(value) || !isRecord(value.format)) return false;
	return value.format.name === 'BOM Engine Canonical' && value.format.version === '3.1.0' && isEvolutionMetadata(value.evolution, 'e2');
}

export async function loadEvolutionE3(input: Uint8Array): Promise<CanonicalGraph> {
	const entries = await unzipCleanPackageEntries(input);
	const manifestBytes = entries['manifest.json'];
	const buffer = entries['buffers.bin'];
	if (!manifestBytes || !buffer) throw new Error('Evolution E3 1.1 requires manifest.json and buffers.bin.');
	let manifest: Json;
	try { manifest = JSON.parse(new TextDecoder().decode(manifestBytes)) as Json; }
	catch { throw new Error('Evolution E3 1.1 manifest.json is invalid JSON.'); }
	if (!isRecord(manifest.format) || manifest.format.identifier !== 'bom_engine_clean_package' || manifest.format.version !== '1.1.0') {
		throw new Error(`Evolution E3 requires CleanPKG 1.1.0; received ${String(isRecord(manifest.format) ? manifest.format.version : 'unknown')}.`);
	}
	if (!isEvolutionMetadata(manifest.evolution, 'e3')) throw new Error('Evolution E3 fidelity metadata is missing or invalid.');
	const declaredBytes = integer(isRecord(manifest.buffers) ? manifest.buffers.byte_length : undefined, 'buffers.byte_length');
	if (declaredBytes !== buffer.byteLength) throw new Error('Evolution E3 buffers.bin byte length does not match the manifest.');
	return decodeE3Graph(manifest, buffer, entries);
}

export function loadEvolutionE1(document: Json): EvolutionDocumentLoadResult {
	if (!isEvolutionE1(document)) throw new Error('Evolution E1 requires world-expanded schema 2.2.');
	const profile = evolutionProfile(document.evolution);
	const materials = decodeMaterials(asArray(document.materials));
	const assets = decodeJsonAssets(asArray(document.assets));
	const tagIds = stringIds(asArray(document.tags));
	const nodeIds: string[] = [];
	collectE1NodeIds(asArray(document.entities), nodeIds, 0);
	const nodeIndex = new Map(nodeIds.map((id, index) => [id, index]));
	const tagIndex = new Map(tagIds.map((id, index) => [id, index]));
	const built = buildE1PreparedScene(document, materials, nodeIndex, tagIndex);
	const clipPlanes = decodeClipPlanes(asArray(document.clip_planes));
	const scenes = decodeScenes(asArray(document.scenes), tagIndex, nodeIndex, clipPlanes);
	return {
		preparedRuntimeScene: built.scene,
		appearance: { materials: materials.runtime, assets },
		counts: { faces: built.faceCount, entities: built.entityCount, instances: built.instanceCount, meshes: built.scene.meshes.length },
		profile,
		scenes,
		activeSceneId: scenes.find((scene) => scene.isActiveAtExport)?.id ?? scenes[0]?.id ?? null,
		clipPlanes,
		diagnostics: {
			textureReferences: materials.runtime.filter((material) => material.textureAsset).length,
			limitations: built.fallbackCount ? [`${built.fallbackCount} image/text fallback nodes are retained as metadata but are not drawn by the historical Benchmark viewport.`] : [],
			version: '2.2'
		}
	};
}

export function loadEvolutionCanonical(graph: CanonicalGraph, engine: Extract<ModernEvolutionEngine, 'e2' | 'e3'>): EvolutionDocumentLoadResult {
	if (!isRecord(graph.evolution) || graph.evolution.engine !== engine) throw new Error(`Evolution ${engine.toUpperCase()} engine metadata does not match the selected route.`);
	const profile = evolutionProfile(graph.evolution);
	const materials = decodeMaterials(asArray(graph.materials));
	const assets = engine === 'e2' ? decodeJsonAssets(asArray(graph.assets)) : decodeRawAssets(asArray(graph.assets));
	const tagIds = stringIds(asArray(graph.tags));
	const nodeIds = stringIds(asArray(graph.nodes));
	const tagIndex = new Map(tagIds.map((id, index) => [id, index]));
	const nodeIndex = new Map(nodeIds.map((id, index) => [id, index]));
	const built = buildCanonicalPreparedScene(graph, materials, tagIndex);
	const clipPlanes = decodeClipPlanes(asArray(graph.clip_planes));
	const scenes = decodeScenes(asArray(graph.scenes), tagIndex, nodeIndex, clipPlanes);
	return {
		preparedRuntimeScene: built.scene,
		appearance: { materials: materials.runtime, assets },
		counts: { faces: built.faceCount, entities: asArray(graph.nodes).length, instances: built.instanceCount, meshes: built.scene.meshes.length },
		profile,
		scenes,
		activeSceneId: scenes.find((scene) => scene.isActiveAtExport)?.id ?? scenes[0]?.id ?? null,
		clipPlanes,
		diagnostics: {
			textureReferences: materials.runtime.filter((material) => material.textureAsset).length,
			limitations: built.fallbackCount ? [`${built.fallbackCount} image/text fallback nodes are retained as metadata but are not drawn by the historical Benchmark viewport.`] : [],
			version: engine === 'e2' ? '3.1.0' : '1.1.0'
		}
	};
}

function isEvolutionMetadata(value: unknown, engine: ModernEvolutionEngine) {
	return isRecord(value)
		&& value.contract === CONTRACT
		&& value.engine === engine
		&& ['visual', 'research', 'exact'].includes(String(value.profile))
		&& /^[a-f0-9]{64}$/.test(String(value.source_tree_sha256 ?? ''))
		&& /^[a-f0-9]{40}$/.test(String(value.historical_baseline_sha ?? ''));
}

function evolutionProfile(value: unknown): 'visual' | 'research' | 'exact' {
	if (!isRecord(value) || !['visual', 'research', 'exact'].includes(String(value.profile))) throw new Error('Evolution profile metadata is invalid.');
	return value.profile as 'visual' | 'research' | 'exact';
}

function decodeMaterials(rows: Json[]) {
	const runtime: CleanMaterialRuntime[] = [];
	const indexById = new Map<string, number>();
	for (const [index, row] of rows.entries()) {
		const id = nonemptyString(row.id, `material ${index} id`);
		if (indexById.has(id)) throw new Error(`Evolution material ID '${id}' is duplicated.`);
		const texture = isRecord(row.texture) ? row.texture : null;
		const color = isRecord(row.color) ? row.color : null;
			const baseColor = Array.isArray(row.base_color_rgba)
				? rgba(row.base_color_rgba, `material ${id} base color`)
				: color
					? [byte(color.r ?? color.red), byte(color.g ?? color.green), byte(color.b ?? color.blue), byte(color.a ?? color.alpha ?? 255)] as [number, number, number, number]
					: undefined;
		const opacity = finiteNumber(row.opacity ?? (baseColor ? baseColor[3] / 255 : 1), `material ${id} opacity`);
		runtime.push({
			index,
			id,
			name: optionalString(row.display_name) ?? optionalString(row.name),
			baseColorRgba: baseColor,
			opacity,
			colorSpace: optionalString(row.color_space) ?? 'srgb',
			textureAsset: texture ? optionalString(texture.asset_id) ?? optionalString(texture.asset) : undefined,
			textureWidthM: texture?.width_m === undefined ? undefined : finiteNumber(texture.width_m, `material ${id} texture width`),
			textureHeightM: texture?.height_m === undefined ? undefined : finiteNumber(texture.height_m, `material ${id} texture height`)
		});
		indexById.set(id, index);
	}
	return { runtime, indexById };
}

function decodeJsonAssets(rows: Json[]) {
	return rows.map((row, index) => {
		const path = nonemptyString(row.path ?? row.id, `asset ${index} path`);
		const encoded = nonemptyString(row.data_base64, `asset ${path} data_base64`);
		const bytes = base64Bytes(encoded);
		const expected = integer(row.byte_length, `asset ${path} byte_length`);
		if (bytes.byteLength !== expected) throw new Error(`Evolution asset '${path}' byte length mismatch.`);
		return { path, bytes };
	});
}

function decodeRawAssets(rows: Json[]) {
	return rows.map((row, index) => {
		const path = nonemptyString(row.path ?? row.id, `asset ${index} path`);
		const raw = row.bytes;
		if (!(raw instanceof Uint8Array)) throw new Error(`Evolution asset '${path}' bytes were not decoded from CleanPKG.`);
		return { path, bytes: raw };
	});
}

function decodeClipPlanes(rows: Json[]): ClipPlaneRecord[] {
	return rows.map((row, index) => {
		const origin = axisPoint(vec3(row.origin_m, `clip plane ${index} origin`));
		const normal = axisVector(vec3(row.normal, `clip plane ${index} normal`));
		return {
			index: integer(row.index ?? index, `clip plane ${index} index`),
			stableId: nonemptyString(row.stable_id ?? `section:${index}`, `clip plane ${index} stable id`),
			sourcePersistentId: String(row.source_persistent_id ?? index),
			originM: origin,
			normal,
			planeConstant: finiteNumber(row.plane_constant ?? 0, `clip plane ${index} constant`),
			keepSide: integer(row.keep_side ?? 1, `clip plane ${index} keep side`),
			ownerDefinitionId: optionalString(row.owner_definition_id) ?? null,
			ownerInstanceId: optionalString(row.owner_instance_id) ?? null,
			flags: integer(row.flags ?? 0, `clip plane ${index} flags`)
		};
	});
}

function decodeScenes(rows: Json[], tagIndex: Map<string, number>, nodeIndex: Map<string, number>, clipPlanes: ClipPlaneRecord[]): SceneProfile[] {
	const seen = new Set<string>();
	return rows.map((row, index) => {
		const id = nonemptyString(row.id ?? `scene:${index}`, `scene ${index} id`);
		if (seen.has(id)) throw new Error(`Evolution scene ID '${id}' is duplicated.`);
		seen.add(id);
		const camera = isRecord(row.camera) ? row.camera : {};
		const visibility = isRecord(row.visibility) ? row.visibility : {};
		const section = isRecord(row.section_state) ? row.section_state : {};
		const visibleTagIds = stringArray(visibility.visible_tag_ids);
		const hiddenTagIds = stringArray(visibility.hidden_tag_ids);
		const visibleNodeOverrides = stringArray(visibility.visible_node_overrides);
		const hiddenNodeOverrides = stringArray(visibility.hidden_node_overrides);
		const visibleNodeIndices = resolveIndices(visibleNodeOverrides, nodeIndex);
		const hiddenNodeIndices = resolveIndices(hiddenNodeOverrides, nodeIndex);
		const activeClipPlaneIndices = numberArray(section.active_clip_plane_indices, 'scene active clip planes');
		const activeSectionPlaneIds = stringArray(section.active_section_plane_ids);
		const sectionCutsDisplayed = section.section_cuts_displayed === true;
		const storesSections = row.stores_section_planes !== false;
		const hasUnsupportedScope = activeClipPlaneIndices.some((clipIndex) => {
			const plane = clipPlanes[clipIndex];
			return Boolean(plane?.ownerDefinitionId || plane?.ownerInstanceId);
		});
		return {
			id,
			name: optionalString(row.name) ?? `Scene ${index + 1}`,
			description: optionalString(row.description) ?? '',
			isActiveAtExport: row.is_active_at_export === true,
			source: 'sketchup-page',
			sourceBinding: { provider: 'sketchup', persistentId: id.replace(/^scene:doc:/, '') },
			camera: {
				projection: camera.projection === 'orthographic' ? 'orthographic' : 'perspective',
				eyeM: axisPoint(vec3(camera.eye_m ?? [0, -5, 3], `scene ${id} camera eye`)),
				targetM: axisPoint(vec3(camera.target_m ?? [0, 0, 0], `scene ${id} camera target`)),
				up: axisVector(vec3(camera.up ?? [0, 0, 1], `scene ${id} camera up`)),
				fieldOfViewDegrees: nullableFinite(camera.field_of_view_degrees),
				fovIsHeight: camera.fov_is_height === true,
				orthographicHeightM: nullableFinite(camera.orthographic_height_m),
				aspectRatio: camera.aspect_ratio === undefined ? undefined : finiteNumber(camera.aspect_ratio, `scene ${id} camera aspect ratio`),
				is2d: camera.is_2d === true
			},
			useCamera: row.use_camera !== false,
			transitionTimeSeconds: finiteNumber(row.transition_time_seconds ?? 0, `scene ${id} transition time`),
			visibility: {
				visibleTagIds,
				hiddenTagIds,
				visibleNodeOverrides,
				hiddenNodeOverrides,
				visibleTagIndices: resolveIndices(visibleTagIds, tagIndex),
				hiddenTagIndices: resolveIndices(hiddenTagIds, tagIndex),
				visibleNodeIndices,
				hiddenNodeIndices,
				sourceVisibleNodeOverrideCount: visibleNodeOverrides.length,
				sourceHiddenNodeOverrideCount: hiddenNodeOverrides.length,
				resolvedVisibleNodeOverrideCount: visibleNodeIndices.length,
				resolvedHiddenNodeOverrideCount: hiddenNodeIndices.length,
				unresolvedVisibleNodeOverrides: visibleNodeOverrides.filter((id) => !nodeIndex.has(id)),
				unresolvedHiddenNodeOverrides: hiddenNodeOverrides.filter((id) => !nodeIndex.has(id)),
				visibleFaceOverrides: stringArray(visibility.visible_face_overrides),
				hiddenFaceOverrides: stringArray(visibility.hidden_face_overrides),
				visibleEdgeOverrides: stringArray(visibility.visible_edge_overrides),
				hiddenEdgeOverrides: stringArray(visibility.hidden_edge_overrides),
				visibleFaceIndices: numberArray(visibility.visible_face_indices, 'scene visible face indices'),
				hiddenFaceIndices: numberArray(visibility.hidden_face_indices, 'scene hidden face indices'),
				visibleEdgeIndices: numberArray(visibility.visible_edge_indices, 'scene visible edge indices'),
				hiddenEdgeIndices: numberArray(visibility.hidden_edge_indices, 'scene hidden edge indices')
			},
			storesTagVisibility: row.stores_tag_visibility !== false,
			storesHiddenObjects: row.stores_hidden_objects !== false,
			storesHiddenGeometry: row.stores_hidden_geometry !== false,
			storesSectionPlanes: storesSections,
			sectionState: {
				activeSectionPlaneIds,
				activeClipPlaneIndices,
				sectionCutsDisplayed,
				sectionPlanesDisplayed: section.section_planes_displayed === true,
				renderingSupport: sectionCutsDisplayed && storesSections && !hasUnsupportedScope && (activeClipPlaneIndices.length > 0 || activeSectionPlaneIds.length > 0) ? 'full' : 'metadata-only'
			},
			visibilitySignature: optionalString(row.visibility_signature) ?? `${id}:${index}`
		};
	});
}

function buildCanonicalPreparedScene(graph: CanonicalGraph, materials: ReturnType<typeof decodeMaterials>, tagIndex: Map<string, number>) {
	const definitions = new Map<string, Json>();
	for (const [index, definition] of asArray(graph.definitions).entries()) {
		definitions.set(nonemptyString(definition.id, `definition ${index} id`), definition);
	}
	const nodes = asArray(graph.nodes);
	const nodesById = new Map<string, Json>();
	nodes.forEach((node, index) => nodesById.set(nonemptyString(node.id, `node ${index} id`), node));
	const transforms = Array.isArray(graph.transforms) ? graph.transforms : [];
	const occurrencesByDefinition = new Map<string, RuntimeOccurrence[]>();
	const parentIndices: number[] = [];
	const instanceIndices: number[] = [];
	const occurrenceTagIndices: number[] = [];
	let instanceCount = 0;
	let fallbackCount = 0;
	let visitedNodes = 0;

	const visitNode = (node: Json, parentWorld: Matrix4, parentHierarchy: number, depth: number, path: string, definitionStack: Set<string>) => {
		if (depth > MAX_DEPTH) throw new Error(`Evolution canonical hierarchy exceeds ${MAX_DEPTH} levels.`);
		if (++visitedNodes > MAX_NODES) throw new Error(`Evolution canonical hierarchy exceeds ${MAX_NODES.toLocaleString('en-US')} occurrences.`);
		const nodeId = nonemptyString(node.id, 'node id');
		const nodeIndex = nodes.indexOf(node);
		const local = canonicalTransform(transforms, node.transform_id);
		const worldSketch = parentWorld.clone().multiply(local);
		const hierarchyIndex = parentIndices.length;
		const tagId = optionalString(node.tag_id);
		parentIndices.push(parentHierarchy);
		instanceIndices.push(nodeIndex < 0 ? 0 : nodeIndex);
		occurrenceTagIndices.push(tagId && tagIndex.has(tagId) ? tagIndex.get(tagId)! : -1);
		const definitionId = optionalString(node.definition_id);
		if (!definitionId) {
			if (node.kind === 'image' || node.kind === 'text') fallbackCount += 1;
			return;
		}
		if (definitionStack.has(definitionId)) throw new Error(`Evolution canonical definition cycle detected at '${definitionId}'.`);
		const definition = definitions.get(definitionId);
		if (!definition) throw new Error(`Evolution canonical node '${nodeId}' references missing definition '${definitionId}'.`);
		const handle = path ? `${path}/${nodeId}` : nodeId;
		const occurrence: RuntimeOccurrence = {
			worldSketch,
			worldThree: sketchMatrixToThree(worldSketch),
			handle,
			definitionId,
			instanceId: nodeId,
			instanceIndex: nodeIndex,
			tagIndex: tagId && tagIndex.has(tagId) ? tagIndex.get(tagId)! : -1,
			hierarchyIndex,
			hierarchyDepth: depth,
			materialOverrideId: optionalString(node.material_override_id)
		};
		const bucket = occurrencesByDefinition.get(definitionId) ?? [];
		bucket.push(occurrence);
		occurrencesByDefinition.set(definitionId, bucket);
		if (node.kind === 'component_instance' || node.kind === 'group_instance') instanceCount += 1;
		const nextStack = new Set(definitionStack);
		nextStack.add(definitionId);
		for (const childId of stringArray(definition.node_ids)) {
			const child = nodesById.get(childId);
			if (!child) throw new Error(`Evolution canonical definition '${definitionId}' references missing node '${childId}'.`);
			visitNode(child, worldSketch, hierarchyIndex, depth + 1, handle, nextStack);
		}
	};

	const roots = nodes.filter((node) => node.kind === 'root');
	if (roots.length !== 1) throw new Error('Evolution canonical document requires exactly one root node.');
	visitNode(roots[0], new Matrix4().identity(), -1, 0, '', new Set());

	const meshes: PreparedRuntimeGeometryMesh[] = [];
	const groups: PreparedRuntimeGeometryGroup[] = [];
	let faceCount = 0;
	let totalTriangles = 0;
	let totalVertices = 0;
	for (const [meshIndex, mesh] of asArray(graph.meshes).entries()) {
		const definitionId = nonemptyString(mesh.definition_id, `mesh ${meshIndex} definition id`);
		const occurrences = occurrencesByDefinition.get(definitionId) ?? [];
		const flatPositions = numberArray(mesh.positions_m, `mesh ${meshIndex} positions`);
		if (flatPositions.length % 3 !== 0) throw new Error(`Evolution mesh ${meshIndex} positions are not XYZ triples.`);
		const sourcePositions = new Float32Array(flatPositions.length);
		for (let offset = 0; offset < flatPositions.length; offset += 3) {
			const converted = axisPoint([flatPositions[offset], flatPositions[offset + 1], flatPositions[offset + 2]]);
			sourcePositions[offset] = converted[0]; sourcePositions[offset + 1] = converted[1]; sourcePositions[offset + 2] = converted[2];
		}
		meshes.push({ sourceMeshIndex: meshIndex, positions: sourcePositions });
		totalVertices += sourcePositions.length / 3;
		for (const [sourceFaceIndex, face] of asArray(mesh.faces).entries()) {
			faceCount += 1;
			const frontRequired = face.front_appearance_required !== false;
			const backRequired = face.back_appearance_required === true;
			if (frontRequired) {
				const byMaterial = partitionOccurrences(occurrences, optionalString(face.front_material_id), materials.indexById);
				for (const [materialIndex, materialOccurrences] of byMaterial) {
					const built = buildCanonicalFaceGroup(meshIndex, sourceFaceIndex, face, flatPositions, false, materialIndex, materialOccurrences, materials.runtime, tagIndex);
					groups.push(built.group); totalTriangles += built.triangles;
				}
			}
			if (backRequired) {
				const byMaterial = partitionOccurrences(occurrences, optionalString(face.back_material_id), materials.indexById);
				for (const [materialIndex, materialOccurrences] of byMaterial) {
					const built = buildCanonicalFaceGroup(meshIndex, sourceFaceIndex, face, flatPositions, true, materialIndex, materialOccurrences, materials.runtime, tagIndex);
					groups.push(built.group); totalTriangles += built.triangles;
				}
			}
		}
	}
	if (!groups.length) throw new Error('Evolution canonical document contains no renderable geometry.');
	const scene: PreparedRuntimeGeometryScene = {
		meshes,
		groups,
		occurrenceHierarchy: {
			parentIndices: Int32Array.from(parentIndices),
			instanceIndices: Uint32Array.from(instanceIndices.map((value) => Math.max(0, value))),
			tagIndices: Int32Array.from(occurrenceTagIndices)
		},
		totalUnits: groups.length,
		totalTriangles,
		totalVertices
	};
	prepareSolidCoplanarScene(scene);
	return { scene, faceCount, instanceCount, fallbackCount };
}

function partitionOccurrences(occurrences: RuntimeOccurrence[], explicitMaterialId: string | undefined, materialIndex: Map<string, number>) {
	const buckets = new Map<number, RuntimeOccurrence[]>();
	for (const occurrence of occurrences) {
		const effectiveId = explicitMaterialId ?? occurrence.materialOverrideId;
		const index = effectiveId && materialIndex.has(effectiveId) ? materialIndex.get(effectiveId)! : -1;
		const bucket = buckets.get(index) ?? [];
		bucket.push(occurrence);
		buckets.set(index, bucket);
	}
	return buckets;
}

function buildCanonicalFaceGroup(
	meshIndex: number,
	sourceFaceIndex: number,
	face: Json,
	positions: number[],
	back: boolean,
	materialIndex: number,
	occurrences: RuntimeOccurrence[],
	materials: CleanMaterialRuntime[],
	tagIndex: Map<string, number>
) {
	const triangles = numberArray(face.triangles, `mesh ${meshIndex} face ${sourceFaceIndex} triangles`).map((value) => integer(value, 'triangle vertex index'));
	if (triangles.length % 3 !== 0) throw new Error(`Evolution face ${sourceFaceIndex} triangle indices are not triples.`);
	if (triangles.length / 3 > MAX_TRIANGLES) throw new Error('Evolution face exceeds the triangle budget.');
	const uvMap = faceUvMap(face, back);
	const batchPositions = new Float32Array(triangles.length * 3);
	const batchUvs = uvMap ? new Float32Array(triangles.length * 2) : undefined;
	const indices = triangles.length <= 65_535 ? new Uint16Array(triangles.length) : new Uint32Array(triangles.length);
	for (let triangleOffset = 0; triangleOffset < triangles.length; triangleOffset += 3) {
		const order = back ? [0, 2, 1] : [0, 1, 2];
		for (let corner = 0; corner < 3; corner += 1) {
			const sourceVertex = triangles[triangleOffset + order[corner]];
			const sourceOffset = sourceVertex * 3;
			if (sourceOffset < 0 || sourceOffset + 2 >= positions.length) throw new Error(`Evolution face ${sourceFaceIndex} references vertex ${sourceVertex} outside mesh ${meshIndex}.`);
			const point = axisPoint([positions[sourceOffset], positions[sourceOffset + 1], positions[sourceOffset + 2]]);
			const target = triangleOffset + corner;
			batchPositions[target * 3] = point[0]; batchPositions[target * 3 + 1] = point[1]; batchPositions[target * 3 + 2] = point[2];
			indices[target] = target;
			if (batchUvs) {
				const uv = uvMap?.get(sourceVertex) ?? [0, 0];
				batchUvs[target * 2] = uv[0]; batchUvs[target * 2 + 1] = uv[1];
			}
		}
	}
	const localBox = boundsFromPositions(batchPositions);
	const worldBox = new Box3();
	const matrices = new Float32Array(occurrences.length * 16);
	occurrences.forEach((occurrence, occurrenceIndex) => {
		occurrence.worldThree.toArray(matrices, occurrenceIndex * 16);
		worldBox.union(localBox.clone().applyMatrix4(occurrence.worldThree));
	});
	const material = materialIndex >= 0 ? materials[materialIndex] : undefined;
	const center = localBox.getCenter(new Vector3());
	const localRadius = maxCornerRadius(localBox, center);
	const faceTagId = optionalString(face.tag_id);
	const triangleCount = triangles.length / 3;
	const faceArea = finiteNumber(face.area_m2 ?? 0, `face ${sourceFaceIndex} area`);
	const group: PreparedRuntimeGeometryGroup = {
		key: partKey(face),
		sourceMeshIndex: meshIndex,
		definitionIndex: meshIndex,
		faceCount: 1,
		indices,
		batchPositions,
		...(batchUvs ? { batchUvs } : {}),
		matrices,
		occurrenceHandles: occurrences.map((occurrence) => occurrence.handle),
		occurrenceDefinitionIds: occurrences.map((occurrence) => occurrence.definitionId),
		occurrenceInstanceIds: occurrences.map((occurrence) => occurrence.instanceId),
		occurrenceHierarchyDepths: Uint16Array.from(occurrences.map((occurrence) => occurrence.hierarchyDepth)),
		occurrenceInstanceIndices: Uint32Array.from(occurrences.map((occurrence) => Math.max(0, occurrence.instanceIndex))),
		occurrenceTagIndices: Int32Array.from(occurrences.map((occurrence) => occurrence.tagIndex)),
		occurrenceHierarchyIndices: Uint32Array.from(occurrences.map((occurrence) => occurrence.hierarchyIndex)),
		sourceFaceIndicesByTriangle: Uint32Array.from({ length: triangleCount }, () => sourceFaceIndex),
		sourceTagIndicesByTriangle: Uint32Array.from({ length: triangleCount }, () => faceTagId && tagIndex.has(faceTagId) ? tagIndex.get(faceTagId)! : MISSING_U32),
		sourceFaceAreasByTriangle: Float32Array.from({ length: triangleCount }, () => triangleCount ? faceArea / triangleCount : faceArea),
		materialIndex: material?.index,
		materialId: material?.id,
		materialName: material?.name,
		baseColorRgba: material?.baseColorRgba,
		opacity: material?.opacity,
		colorSpace: material?.colorSpace,
		textureAsset: material?.textureAsset,
		textureWidthM: material?.textureWidthM,
		textureHeightM: material?.textureHeightM,
		isBackFace: back,
		renderSide: 'front',
		localBounds: {
			min: localBox.min.toArray() as [number, number, number],
			max: localBox.max.toArray() as [number, number, number],
			sphereCenter: center.toArray() as [number, number, number],
			sphereRadius: localRadius
		},
		worldBounds: {
			min: worldBox.min.toArray() as [number, number, number],
			max: worldBox.max.toArray() as [number, number, number]
		},
		baseY: worldBox.min.y,
		topY: worldBox.max.y
	};
	return { group, triangles: triangleCount * occurrences.length };
}

function buildE1PreparedScene(document: Json, materials: ReturnType<typeof decodeMaterials>, nodeIndex: Map<string, number>, tagIndex: Map<string, number>) {
	const meshes: PreparedRuntimeGeometryMesh[] = [];
	const groups: PreparedRuntimeGeometryGroup[] = [];
	const parentIndices: number[] = [];
	const instanceIndices: number[] = [];
	const occurrenceTagIndices: number[] = [];
	let entityCount = 0;
	let instanceCount = 0;
	let fallbackCount = 0;
	let faceCount = 0;
	let totalTriangles = 0;
	let totalVertices = 0;

	const walk = (entities: Json[], depth: number, parentHierarchy: number, inheritedMaterialId?: string, inheritedTagId?: string) => {
		if (depth > MAX_DEPTH) throw new Error(`Evolution E1 hierarchy exceeds ${MAX_DEPTH} levels.`);
		for (const entity of entities) {
			if (++entityCount > MAX_NODES) throw new Error(`Evolution E1 exceeds ${MAX_NODES.toLocaleString('en-US')} entities.`);
			const type = String(entity.type ?? '');
			if (type === 'Face') {
				const meshIndex = meshes.length;
				const faceTagId = optionalString(entity.tag_id) ?? inheritedTagId;
				const occurrenceMaterialId = optionalString(entity.inherited_material_id) ?? inheritedMaterialId;
				const frontMaterial = resolveMaterialIndex(optionalString(entity.front_material_id) ?? occurrenceMaterialId, materials.indexById);
				const backMaterial = resolveMaterialIndex(optionalString(entity.back_material_id) ?? occurrenceMaterialId, materials.indexById);
				const frontBuilt = buildE1FaceGroup(meshIndex, faceCount, entity, false, frontMaterial, materials.runtime, parentHierarchy, nodeIndex, tagIndex, faceTagId);
				meshes.push({ sourceMeshIndex: meshIndex, positions: frontBuilt.positions });
				groups.push(frontBuilt.group);
				totalTriangles += frontBuilt.triangles;
				totalVertices += frontBuilt.positions.length / 3;
				if (entity.back_appearance_required === true) {
					const backBuilt = buildE1FaceGroup(meshIndex, faceCount, entity, true, backMaterial, materials.runtime, parentHierarchy, nodeIndex, tagIndex, faceTagId);
					groups.push(backBuilt.group);
					totalTriangles += backBuilt.triangles;
				}
				faceCount += 1;
				continue;
			}
			if (type === 'Edge') continue;
			if (type === 'Image' || type === 'Text') { fallbackCount += 1; continue; }
			const sourceNodeId = optionalString(entity.source_node_id) ?? optionalString(entity.id);
			const hierarchyIndex = parentIndices.length;
			const entityTagId = optionalString(entity.tag_id) ?? inheritedTagId;
			parentIndices.push(parentHierarchy);
			instanceIndices.push(sourceNodeId && nodeIndex.has(sourceNodeId) ? nodeIndex.get(sourceNodeId)! : 0);
			occurrenceTagIndices.push(entityTagId && tagIndex.has(entityTagId) ? tagIndex.get(entityTagId)! : -1);
			if (type === 'ComponentInstance' || type === 'Group') instanceCount += 1;
			walk(
				asArray(entity.children),
				depth + 1,
				hierarchyIndex,
				optionalString(entity.material_override_id) ?? inheritedMaterialId,
				entityTagId
			);
		}
	};
	walk(asArray(document.entities), 0, -1);
	if (!groups.length) throw new Error('Evolution E1 document contains no renderable geometry.');
	const scene: PreparedRuntimeGeometryScene = {
		meshes,
		groups,
		occurrenceHierarchy: {
			parentIndices: Int32Array.from(parentIndices),
			instanceIndices: Uint32Array.from(instanceIndices),
			tagIndices: Int32Array.from(occurrenceTagIndices)
		},
		totalUnits: groups.length,
		totalTriangles,
		totalVertices
	};
	prepareSolidCoplanarScene(scene);
	return { scene, faceCount, entityCount, instanceCount, fallbackCount };
}

function buildE1FaceGroup(
	meshIndex: number,
	sourceFaceIndex: number,
	face: Json,
	back: boolean,
	materialIndex: number,
	materials: CleanMaterialRuntime[],
	hierarchyIndex: number,
	nodeIndex: Map<string, number>,
	tagIndex: Map<string, number>,
	faceTagId?: string
) {
	const rawTriangles = Array.isArray(face.triangles) ? face.triangles : [];
	if (!rawTriangles.length) throw new Error(`Evolution E1 face ${sourceFaceIndex} contains no triangulation.`);
	if (rawTriangles.length > MAX_TRIANGLES) throw new Error('Evolution E1 face exceeds the triangle budget.');
	const pointUvs = e1UvByPoint(face, back);
	const positions = new Float32Array(rawTriangles.length * 9);
	const uvs = pointUvs ? new Float32Array(rawTriangles.length * 6) : undefined;
	const indices = rawTriangles.length * 3 <= 65_535 ? new Uint16Array(rawTriangles.length * 3) : new Uint32Array(rawTriangles.length * 3);
	for (let triangleIndex = 0; triangleIndex < rawTriangles.length; triangleIndex += 1) {
		const triangle = Array.isArray(rawTriangles[triangleIndex]) ? rawTriangles[triangleIndex] : [];
		if (triangle.length !== 3) throw new Error(`Evolution E1 face ${sourceFaceIndex} triangle ${triangleIndex} is not a point triple.`);
		const order = back ? [0, 2, 1] : [0, 1, 2];
		for (let corner = 0; corner < 3; corner += 1) {
			const sketchPoint = vec3(triangle[order[corner]], `E1 face ${sourceFaceIndex} triangle point`);
			const point = axisPoint(sketchPoint);
			const target = triangleIndex * 3 + corner;
			positions[target * 3] = point[0]; positions[target * 3 + 1] = point[1]; positions[target * 3 + 2] = point[2];
			indices[target] = target;
			if (uvs) {
				const uv = pointUvs?.get(pointKey(sketchPoint)) ?? [0, 0];
				uvs[target * 2] = uv[0]; uvs[target * 2 + 1] = uv[1];
			}
		}
	}
	const bounds = boundsFromPositions(positions);
	const center = bounds.getCenter(new Vector3());
	const material = materialIndex >= 0 ? materials[materialIndex] : undefined;
	const sourceNodeId = e1FaceNodeId(face);
	const triangleCount = rawTriangles.length;
	const area = finiteNumber(face.area_m2 ?? 0, `E1 face ${sourceFaceIndex} area`);
	const group: PreparedRuntimeGeometryGroup = {
		key: partKey(face),
		sourceMeshIndex: meshIndex,
		definitionIndex: meshIndex,
		faceCount: 1,
		indices,
		batchPositions: positions,
		...(uvs ? { batchUvs: uvs } : {}),
		matrices: IDENTITY.slice(),
		occurrenceHandles: [optionalString(face.instance_path) ?? sourceNodeId ?? `e1:face:${sourceFaceIndex}`],
		occurrenceInstanceIds: sourceNodeId ? [sourceNodeId] : undefined,
		occurrenceInstanceIndices: Uint32Array.from([sourceNodeId && nodeIndex.has(sourceNodeId) ? nodeIndex.get(sourceNodeId)! : 0]),
		occurrenceTagIndices: Int32Array.from([faceTagId && tagIndex.has(faceTagId) ? tagIndex.get(faceTagId)! : -1]),
		occurrenceHierarchyIndices: hierarchyIndex >= 0 ? Uint32Array.from([hierarchyIndex]) : undefined,
		sourceFaceIndicesByTriangle: Uint32Array.from({ length: triangleCount }, () => sourceFaceIndex),
		sourceTagIndicesByTriangle: Uint32Array.from({ length: triangleCount }, () => faceTagId && tagIndex.has(faceTagId) ? tagIndex.get(faceTagId)! : MISSING_U32),
		sourceFaceAreasByTriangle: Float32Array.from({ length: triangleCount }, () => triangleCount ? area / triangleCount : area),
		materialIndex: material?.index,
		materialId: material?.id,
		materialName: material?.name,
		baseColorRgba: material?.baseColorRgba,
		opacity: material?.opacity,
		colorSpace: material?.colorSpace,
		textureAsset: material?.textureAsset,
		textureWidthM: material?.textureWidthM,
		textureHeightM: material?.textureHeightM,
		isBackFace: back,
		renderSide: 'front',
		localBounds: {
			min: bounds.min.toArray() as Vec3,
			max: bounds.max.toArray() as Vec3,
			sphereCenter: center.toArray() as Vec3,
			sphereRadius: maxCornerRadius(bounds, center)
		},
		worldBounds: { min: bounds.min.toArray() as Vec3, max: bounds.max.toArray() as Vec3 },
		baseY: bounds.min.y,
		topY: bounds.max.y
	};
	return { group, positions, triangles: triangleCount };
}

function decodeE3Graph(manifest: Json, buffer: Uint8Array, entries: Record<string, Uint8Array>): CanonicalGraph {
	const materials = asArray(manifest.materials).map((material) => {
		const copy = structuredCloneJson(material);
		const texture = isRecord(copy.texture) ? copy.texture : null;
		if (texture && typeof texture.asset === 'string') {
			copy.texture = { ...texture, asset_id: texture.asset };
			delete (copy.texture as Json).asset;
		}
		return copy;
	});
	const materialIds = materials.map((material, index) => nonemptyString(material.id, `material ${index} id`));
	const definitions = asArray(manifest.definitions).map((definition) => {
		const copy = structuredCloneJson(definition);
		delete copy.mesh_index;
		return copy;
	});
	const meshRows = asArray(manifest.meshes);
	const meshes = meshRows.map((mesh, meshIndex) => {
		const binary = record(mesh.binary, `mesh ${meshIndex} binary`);
		const positions = sectionNumbers(manifest, buffer, record(binary.positions, 'positions'));
		const outerIndices = sectionNumbers(manifest, buffer, record(binary.outer_indices, 'outer_indices')).map((value) => integer(value, 'outer index'));
		const outerOffsets = sectionNumbers(manifest, buffer, record(binary.outer_offsets, 'outer_offsets')).map((value) => integer(value, 'outer offset'));
		const holeIndices = sectionNumbers(manifest, buffer, record(binary.hole_indices, 'hole_indices')).map((value) => integer(value, 'hole index'));
		const holeOffsets = sectionNumbers(manifest, buffer, record(binary.hole_offsets, 'hole_offsets')).map((value) => integer(value, 'hole offset'));
		const faceHoleOffsets = sectionNumbers(manifest, buffer, record(binary.face_hole_offsets, 'face_hole_offsets')).map((value) => integer(value, 'face hole offset'));
		const triangles = sectionNumbers(manifest, buffer, record(binary.triangles, 'triangles')).map((value) => integer(value, 'triangle index'));
		const triangleOffsets = sectionNumbers(manifest, buffer, record(binary.triangle_offsets, 'triangle_offsets')).map((value) => integer(value, 'triangle offset'));
		const normals = sectionNumbers(manifest, buffer, record(binary.normals, 'normals'));
		const areas = sectionNumbers(manifest, buffer, record(binary.areas, 'areas'));
		const frontMaterials = sectionNumbers(manifest, buffer, record(binary.front_material_indices, 'front materials')).map((value) => integer(value, 'front material index'));
		const backMaterials = sectionNumbers(manifest, buffer, record(binary.back_material_indices, 'back materials')).map((value) => integer(value, 'back material index'));
		const frontUvValues = sectionNumbers(manifest, buffer, record(binary.front_uv_values, 'front UV values'));
		const frontUvOffsets = sectionNumbers(manifest, buffer, record(binary.front_uv_offsets, 'front UV offsets')).map((value) => integer(value, 'front UV offset'));
		const backUvValues = sectionNumbers(manifest, buffer, record(binary.back_uv_values, 'back UV values'));
		const backUvOffsets = sectionNumbers(manifest, buffer, record(binary.back_uv_offsets, 'back UV offsets')).map((value) => integer(value, 'back UV offset'));
		const edgeVertices = sectionNumbers(manifest, buffer, record(binary.edge_vertices, 'edge vertices')).map((value) => integer(value, 'edge vertex'));
		const faceMetadata = asArray(mesh.face_metadata);
		const faces = faceMetadata.map((metadata, faceIndex) => {
			const holeStart = faceHoleOffsets[faceIndex];
			const holeEnd = faceHoleOffsets[faceIndex + 1];
			if (holeStart === undefined || holeEnd === undefined || holeEnd < holeStart) throw new Error(`Evolution E3 mesh ${meshIndex} has invalid face-hole offsets.`);
			const holes: number[][] = [];
			for (let holeIndex = holeStart; holeIndex < holeEnd; holeIndex += 1) {
				const start = holeOffsets[holeIndex];
				const end = holeOffsets[holeIndex + 1];
				if (start === undefined || end === undefined || end < start) throw new Error(`Evolution E3 mesh ${meshIndex} has invalid hole offsets.`);
				holes.push(holeIndices.slice(start, end));
			}
			const frontLoops = decodePackedUv(frontUvValues, frontUvOffsets[faceIndex + 1], numberArray(metadata.front_uv_loop_lengths, 'front UV loop lengths'));
			const backLoops = decodePackedUv(backUvValues, backUvOffsets[faceIndex + 1], numberArray(metadata.back_uv_loop_lengths, 'back UV loop lengths'));
			const triangleStart = triangleOffsets[faceIndex];
			const triangleEnd = triangleOffsets[faceIndex + 1];
			if (triangleStart === undefined || triangleEnd === undefined || triangleEnd < triangleStart) throw new Error(`Evolution E3 mesh ${meshIndex} has invalid triangle offsets.`);
			const metadataCopy = structuredCloneJson(metadata);
			delete metadataCopy.front_uv_loop_lengths;
			delete metadataCopy.back_uv_loop_lengths;
			const face: Record<string, unknown> = {
				...metadataCopy,
				outer: outerIndices.slice(outerOffsets[faceIndex], outerOffsets[faceIndex + 1]),
				holes,
				triangles: triangles.slice(triangleStart, triangleEnd),
				normal: normals.slice(faceIndex * 3, faceIndex * 3 + 3),
				area_m2: areas[faceIndex],
				front_material_id: materialIdAt(materialIds, frontMaterials[faceIndex]),
				back_material_id: materialIdAt(materialIds, backMaterials[faceIndex])
			};
			const uv: Record<string, unknown> = {};
			if (numberArray(metadata.front_uv_loop_lengths, 'front UV loop lengths').length > 0) {
				uv.front_outer = frontLoops[0];
				uv.front_holes = frontLoops.slice(1);
			}
			if (numberArray(metadata.back_uv_loop_lengths, 'back UV loop lengths').length > 0) {
				uv.back_outer = backLoops[0];
				uv.back_holes = backLoops.slice(1);
			}
			if (Object.keys(uv).length > 0) face.uv = uv;
			return face;
		});
		const edges = asArray(mesh.edge_metadata).map((metadata, edgeIndex) => ({
			...structuredCloneJson(metadata),
			vertices: edgeVertices.slice(edgeIndex * 2, edgeIndex * 2 + 2)
		}));
		return {
			id: nonemptyString(mesh.id, `mesh ${meshIndex} id`),
			definition_id: optionalString(mesh.definition_id),
			positions_m: positions,
			faces,
			edges
		};
	});

	const instances = record(manifest.instances_v1_1, 'instances_v1_1');
	const instanceMetadata = asArray(instances.metadata);
	const transformValues = sectionNumbers(manifest, buffer, record(instances.transforms, 'instance transforms'));
	if (transformValues.length % 16 !== 0) throw new Error('Evolution E3 instance transforms are not full 4x4 matrices.');
	const transforms: number[][] = [];
	for (let offset = 0; offset < transformValues.length; offset += 16) transforms.push(transformValues.slice(offset, offset + 16));
	const definitionIndices = sectionNumbers(manifest, buffer, record(instances.definition_indices, 'instance definitions')).map((value) => integer(value, 'definition index'));
	const materialIndices = sectionNumbers(manifest, buffer, record(instances.material_indices, 'instance materials')).map((value) => integer(value, 'material index'));
	if (instanceMetadata.length !== transforms.length || instanceMetadata.length !== definitionIndices.length || instanceMetadata.length !== materialIndices.length) {
		throw new Error('Evolution E3 instance columns have inconsistent lengths.');
	}
	const nodes = instanceMetadata.map((metadata, index) => ({
		...structuredCloneJson(metadata),
		transform_id: index,
		definition_id: definitionIndices[index] === MISSING_U32 ? null : nonemptyString(definitions[definitionIndices[index]]?.id, `instance ${index} definition`),
		material_override_id: materialIndices[index] === MISSING_U32 ? null : materialIdAt(materialIds, materialIndices[index])
	}));
	const assets = asArray(manifest.assets).map((asset, index) => {
		const path = nonemptyString(asset.path ?? asset.id, `asset ${index} path`);
		const bytes = entries[path];
		if (!bytes) throw new Error(`Evolution E3 asset '${path}' is missing from the package.`);
		const expected = integer(asset.byte_length, `asset ${path} byte length`);
		if (bytes.byteLength !== expected) throw new Error(`Evolution E3 asset '${path}' byte length mismatch.`);
		return { ...structuredCloneJson(asset), bytes };
	});
	return {
		format: { name: 'BOM Engine Canonical', version: '3.1.0' },
		evolution: structuredCloneJson(record(manifest.evolution, 'evolution')),
		units: structuredCloneJson(recordOrEmpty(manifest.units)),
		coordinate_system: structuredCloneJson(recordOrEmpty(manifest.coordinate_system)),
		source: structuredCloneJson(recordOrEmpty(manifest.source)),
		metadata: structuredCloneJson(recordOrEmpty(manifest.metadata)),
		tags: asArray(manifest.tags).map((row) => structuredCloneJson(row)),
		materials,
		transforms,
		meshes,
		definitions,
		nodes,
		scenes: asArray(manifest.scenes).map((row) => structuredCloneJson(row)),
		clip_planes: asArray(manifest.clip_planes).map((row) => structuredCloneJson(row)),
		scene_fidelity_manifest: structuredCloneJson(recordOrEmpty(manifest.scene_fidelity_manifest)),
		assets
	};
}

function sectionNumbers(manifest: Json, buffer: Uint8Array, reference: Json): number[] {
	const buffers = record(manifest.buffers, 'buffers');
	const fields = stringArray(buffers.section_descriptor_fields);
	if (fields.join('|') !== 'byte_offset|byte_length|count|component_count|component_type') throw new Error('Evolution E3 section descriptor fields are unsupported.');
	const sections = asArrayOfArrays(buffers.sections, 'buffers.sections');
	const sectionIndex = integer(reference.section, 'section index');
	const descriptor = sections[sectionIndex];
	if (!descriptor || descriptor.length !== 5) throw new Error(`Evolution E3 section ${sectionIndex} descriptor is missing or malformed.`);
	const offset = integer(descriptor[0], `section ${sectionIndex} offset`);
	const byteLength = integer(descriptor[1], `section ${sectionIndex} byte length`);
	const count = integer(descriptor[2], `section ${sectionIndex} count`);
	const components = integer(descriptor[3], `section ${sectionIndex} component count`);
	const type = String(descriptor[4]);
	const width = type === 'float64' ? 8 : type === 'uint32' || type === 'int32' ? 4 : 0;
	if (!width || components <= 0 || count < 0 || offset < 0 || byteLength < 0 || offset + byteLength > buffer.byteLength) throw new Error(`Evolution E3 section ${sectionIndex} is invalid or out of bounds.`);
	if (byteLength !== count * components * width) throw new Error(`Evolution E3 section ${sectionIndex} byte length does not match its descriptor.`);
	const view = new DataView(buffer.buffer, buffer.byteOffset + offset, byteLength);
	const values = new Array<number>(count * components);
	for (let index = 0; index < values.length; index += 1) {
		values[index] = type === 'float64'
			? view.getFloat64(index * 8, true)
			: type === 'uint32'
				? view.getUint32(index * 4, true)
				: view.getInt32(index * 4, true);
		if (!Number.isFinite(values[index])) throw new Error(`Evolution E3 section ${sectionIndex} contains a non-finite number.`);
	}
	return values;
}

function decodePackedUv(values: number[], offset: unknown, rawLengths: number[]) {
	if (offset === undefined || offset === MISSING_U32 || rawLengths.length === 0) return [] as Array<Array<[number, number]>>;
	const start = integer(offset, 'UV offset');
	const lengths = rawLengths.map((length) => integer(length, 'UV loop length'));
	const total = lengths.reduce((sum, length) => sum + length, 0);
	if (start < 0 || (start + total) * 2 > values.length) throw new Error('Evolution E3 UV loop metadata exceeds its section.');
	let cursor = start * 2;
	return lengths.map((length) => {
		const loop: Array<[number, number]> = [];
		for (let index = 0; index < length; index += 1) {
			loop.push([values[cursor], values[cursor + 1]]);
			cursor += 2;
		}
		return loop;
	});
}

function faceUvMap(face: Json, back: boolean) {
	const uv = isRecord(face.uv) ? face.uv : null;
	if (!uv) return null;
	const outerIndices = numberArray(face.outer, 'face outer').map((value) => integer(value, 'face outer index'));
	const holeIndices = asArrayOfArrays(face.holes, 'face holes').map((loop) => loop.map((value) => integer(value, 'face hole index')));
	const outerUv = arrayValue(back ? uv.back_outer : uv.front_outer, 'face outer UV');
	const holeUv = arrayValue(back ? uv.back_holes : uv.front_holes, 'face hole UV');
	if (!outerUv.length && !holeUv.length) return null;
	const map = new Map<number, [number, number]>();
	if (outerUv.length && outerUv.length !== outerIndices.length) throw new Error('Evolution face outer UV count does not match the outer loop.');
	outerUv.forEach((value, index) => map.set(outerIndices[index], vec2(value, 'outer UV')));
	holeIndices.forEach((loop, holeIndex) => {
		const values = arrayValue(holeUv[holeIndex], `face hole ${holeIndex} UV`);
		if (values.length && values.length !== loop.length) throw new Error(`Evolution face hole ${holeIndex} UV count does not match its loop.`);
		values.forEach((value, index) => map.set(loop[index], vec2(value, 'hole UV')));
	});
	return map;
}

function e1UvByPoint(face: Json, back: boolean) {
	const uv = isRecord(face.uv) ? face.uv : null;
	if (!uv) return null;
	const vertices = arrayValue(face.vertices, 'E1 world vertices');
	const holes = arrayValue(face.holes, 'E1 holes');
	const outerUv = arrayValue(back ? uv.back_outer : uv.front_outer, 'E1 outer UV');
	const holeUv = arrayValue(back ? uv.back_holes : uv.front_holes, 'E1 hole UV');
	if (!outerUv.length && !holeUv.length) return null;
	const map = new Map<string, [number, number]>();
	if (outerUv.length && outerUv.length !== vertices.length) throw new Error('Evolution E1 outer UV count does not match world vertices.');
	vertices.forEach((point, index) => {
		if (outerUv[index] !== undefined) map.set(pointKey(vec3(point, 'E1 outer vertex')), vec2(outerUv[index], 'E1 outer UV'));
	});
	holes.forEach((loopValue, holeIndex) => {
		const loop = arrayValue(loopValue, `E1 hole ${holeIndex}`);
		const values = arrayValue(holeUv[holeIndex], `E1 hole ${holeIndex} UV`);
		if (values.length && values.length !== loop.length) throw new Error(`Evolution E1 hole ${holeIndex} UV count does not match world vertices.`);
		loop.forEach((point, index) => {
			if (values[index] !== undefined) map.set(pointKey(vec3(point, 'E1 hole vertex')), vec2(values[index], 'E1 hole UV'));
		});
	});
	return map;
}

function canonicalTransform(transforms: unknown[][], rawIndex: unknown) {
	const index = integer(rawIndex ?? 0, 'transform index');
	const raw = transforms[index];
	if (!Array.isArray(raw) || raw.length !== 16) throw new Error(`Evolution transform ${index} must contain 16 values.`);
	const values = raw.map((value, component) => finiteNumber(value, `transform ${index} component ${component}`));
	return new Matrix4().fromArray(values);
}

function sketchMatrixToThree(matrix: Matrix4) {
	return AXIS_TO_THREE.clone().multiply(matrix).multiply(AXIS_FROM_THREE);
}

function axisPoint(point: Vec3): Vec3 {
	const converted: Vec3 = [point[0], point[2], -point[1]];
	for (const value of converted) if (!Number.isFinite(value) || Math.abs(value) > MAX_COORDINATE) throw new Error(`Evolution coordinate ${value} is outside the supported range.`);
	return converted;
}

function axisVector(vector: Vec3): Vec3 {
	return [vector[0], vector[2], -vector[1]];
}

function boundsFromPositions(positions: Float32Array) {
	if (positions.length === 0 || positions.length % 3 !== 0) throw new Error('Evolution prepared positions are empty or malformed.');
	const box = new Box3();
	for (let offset = 0; offset < positions.length; offset += 3) box.expandByPoint(new Vector3(positions[offset], positions[offset + 1], positions[offset + 2]));
	if (box.isEmpty()) throw new Error('Evolution prepared geometry has empty bounds.');
	return box;
}

function maxCornerRadius(box: Box3, center: Vector3) {
	let radius = 0;
	for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
		radius = Math.max(radius, center.distanceTo(new Vector3(x, y, z)));
	}
	return radius;
}

function partKey(face: Json): PartKey {
	const semantic = isRecord(face.semantic) ? face.semantic : null;
	const role = optionalString(semantic?.role);
	if (role === 'floor') return 'floor';
	if (role === 'wall') return 'walls';
	if (role === 'ceiling') return 'ceiling';
	if (role === 'opening' || role === 'door' || role === 'window') return 'openings';
	const hint = optionalString(face.surface_hint);
	if (hint === 'horizontal') return 'floor';
	if (hint === 'vertical') return 'walls';
	return 'other';
}

function resolveMaterialIndex(id: string | undefined, indexById: Map<string, number>) {
	return id && indexById.has(id) ? indexById.get(id)! : -1;
}

function e1FaceNodeId(face: Json) {
	const path = optionalString(face.instance_path);
	if (!path) return undefined;
	const pieces = path.split('/').filter(Boolean);
	return pieces.at(-1);
}

function collectE1NodeIds(entities: Json[], result: string[], depth: number) {
	if (depth > MAX_DEPTH) throw new Error(`Evolution E1 hierarchy exceeds ${MAX_DEPTH} levels.`);
	for (const entity of entities) {
		const type = String(entity.type ?? '');
		if (type === 'ComponentInstance' || type === 'Group') {
			const id = optionalString(entity.source_node_id) ?? optionalString(entity.id);
			if (id && !result.includes(id)) result.push(id);
			collectE1NodeIds(asArray(entity.children), result, depth + 1);
		}
	}
}

function materialIdAt(ids: string[], index: unknown) {
	const parsed = integer(index, 'material index');
	if (parsed === MISSING_U32) return null;
	if (parsed < 0 || parsed >= ids.length) throw new Error(`Evolution material index ${parsed} is outside the table.`);
	return ids[parsed];
}

function stringIds(rows: Json[]) {
	return rows.map((row, index) => nonemptyString(row.id, `row ${index} id`));
}

function resolveIndices(ids: string[], index: Map<string, number>) {
	return ids.flatMap((id) => index.has(id) ? [index.get(id)!] : []);
}

function pointKey(point: Vec3) {
	return point.map((value) => Number(value).toPrecision(17)).join('|');
}

function base64Bytes(value: string) {
	try {
		const binary = atob(value);
		const bytes = new Uint8Array(binary.length);
		for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
		return bytes;
	} catch {
		throw new Error('Evolution asset contains invalid base64.');
	}
}

function structuredCloneJson<T extends Json>(value: T): T;
function structuredCloneJson<T>(value: T): T;
function structuredCloneJson<T>(value: T): T {
	if (Array.isArray(value)) return value.map((child) => structuredCloneJson(child)) as T;
	if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, structuredCloneJson(child)])) as T;
	return value;
}

function record(value: unknown, label: string): Json {
	if (!isRecord(value)) throw new Error(`Evolution ${label} must be an object.`);
	return value;
}

function recordOrEmpty(value: unknown): Json {
	return isRecord(value) ? value : {};
}

function asArray(value: unknown): Json[] {
	if (value == null) return [];
	if (!Array.isArray(value)) throw new Error('Evolution collection must be an array.');
	return value.map((item) => record(item, 'array item'));
}

function arrayValue(value: unknown, label: string): unknown[] {
	if (value == null) return [];
	if (!Array.isArray(value)) throw new Error(`Evolution ${label} must be an array.`);
	return value;
}

function asArrayOfArrays(value: unknown, label: string): unknown[][] {
	if (!Array.isArray(value) || value.some((row) => !Array.isArray(row))) throw new Error(`Evolution ${label} must be an array of arrays.`);
	return value as unknown[][];
}

function isRecord(value: unknown): value is Json {
	return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array);
}

function nonemptyString(value: unknown, label: string) {
	if (typeof value !== 'string' || value.trim() === '') throw new Error(`Evolution ${label} must be a non-empty string.`);
	return value;
}

function optionalString(value: unknown) {
	return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function finiteNumber(value: unknown, label: string) {
	const number = typeof value === 'number' ? value : Number(value);
	if (!Number.isFinite(number)) throw new Error(`Evolution ${label} must be finite.`);
	return number;
}

function nullableFinite(value: unknown) {
	return value == null ? null : finiteNumber(value, 'numeric value');
}

function integer(value: unknown, label: string) {
	const number = finiteNumber(value, label);
	if (!Number.isInteger(number)) throw new Error(`Evolution ${label} must be an integer.`);
	return number;
}

function byte(value: unknown) {
	const number = integer(value ?? 255, 'color byte');
	if (number < 0 || number > 255) throw new Error('Evolution color byte is outside 0..255.');
	return number;
}

function vec2(value: unknown, label: string): [number, number] {
	if (!Array.isArray(value) || value.length !== 2) throw new Error(`Evolution ${label} must contain two numbers.`);
	return [finiteNumber(value[0], label), finiteNumber(value[1], label)];
}

function vec3(value: unknown, label: string): Vec3 {
	if (!Array.isArray(value) || value.length !== 3) throw new Error(`Evolution ${label} must contain three numbers.`);
	return [finiteNumber(value[0], label), finiteNumber(value[1], label), finiteNumber(value[2], label)];
}

function rgba(value: unknown[], label: string): [number, number, number, number] {
	if (value.length !== 4) throw new Error(`Evolution ${label} must contain four channels.`);
	return [byte(value[0]), byte(value[1]), byte(value[2]), byte(value[3])];
}

function stringArray(value: unknown): string[] {
	if (value == null) return [];
	if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) throw new Error('Evolution string list is invalid.');
	return value as string[];
}

function numberArray(value: unknown, label: string): number[] {
	if (value == null) return [];
	if (!Array.isArray(value)) throw new Error(`Evolution ${label} must be an array.`);
	return value.map((item) => finiteNumber(item, label));
}
