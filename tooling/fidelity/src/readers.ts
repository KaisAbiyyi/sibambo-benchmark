import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { readDocument } from '../../glb-baselines/src/geometry';
import { SceneVisibilityIndex } from '../../../packages/viewport/src/scene-visibility';
import { importGeometryLoader } from './geometry-loader';
import type { Instance } from './soup';

export type ReadResult = { instances: Instance[]; nonTrianglePrimitives: number; notes: string[]; /** Sorted SHA-256 of each embedded image, GLB only. */ imageHashes?: string[] };

const floatPositions = (accessor: { getCount(): number; getElement(index: number, target: number[]): number[] }) => {
	const out = new Float32Array(accessor.getCount() * 3);
	const v = [0, 0, 0];
	for (let i = 0; i < accessor.getCount(); i += 1) { accessor.getElement(i, v); out.set(v, i * 3); }
	return out;
};

const multiply = (a: ArrayLike<number>, b: ArrayLike<number>) => {
	const out = new Array<number>(16);
	for (let c = 0; c < 4; c += 1) for (let r = 0; r < 4; r += 1) out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
	return out;
};

/** True when the axes of a column-major matrix are not perpendicular, so translation, rotation and scale cannot represent it. */
export function isSheared(m: ArrayLike<number>) {
	const axes = [0, 4, 8].map((c) => [m[c], m[c + 1], m[c + 2]]), lengths = axes.map((v) => Math.hypot(v[0], v[1], v[2]));
	if (Math.min(...lengths) < 1e-12) return false;
	return [[0, 1], [0, 2], [1, 2]].some(([i, j]) => Math.abs(axes[i][0] * axes[j][0] + axes[i][1] * axes[j][1] + axes[i][2] * axes[j][2]) / (lengths[i] * lengths[j]) > 1e-3);
}

function readGlbJson(bytes: Uint8Array): { nodes?: Array<{ name?: string; mesh?: number; matrix?: number[] }> } {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + view.getUint32(12, true))));
}

/**
 * Every node that carries a mesh, as in fidelity.mjs. Meshopt, Draco and quantized positions are decoded by glTF-Transform.
 * Node matrices come from the file itself: glTF-Transform splits them into translation, rotation and scale, which drops shear.
 */
export async function readGlbInstances(bytes: Uint8Array): Promise<ReadResult> {
	const document = await readDocument(bytes);
	const nodes = document.getRoot().listNodes(), source = readGlbJson(bytes).nodes ?? [];
	if (nodes.length !== source.length || nodes.some((node, i) => node.getName() !== (source[i].name ?? '') || (node.getMesh() !== null) !== (source[i].mesh !== undefined))) throw new Error('GLB nodes do not match the file order.');
	const local = new Map(nodes.map((node, i) => [node, source[i].matrix ?? Array.from(node.getMatrix())]));
	const world = new Map<(typeof nodes)[number], number[]>();
	const worldOf = (node: (typeof nodes)[number]): number[] => {
		let matrix = world.get(node);
		if (!matrix) {
			const parent = node.getParentNode();
			world.set(node, matrix = parent ? multiply(worldOf(parent), local.get(node)!) : local.get(node)!);
		}
		return matrix;
	};
	const sheared = source.filter((node) => node.matrix && isSheared(node.matrix)).length;
	const cache = new Map<object, { positions: Float32Array; indices: ArrayLike<number> | null }>();
	const instances: Instance[] = [];
	let nonTrianglePrimitives = 0;
	for (const node of nodes) {
		const mesh = node.getMesh();
		if (!mesh) continue;
		const matrix = worldOf(node);
		for (const primitive of mesh.listPrimitives()) {
			const position = primitive.getAttribute('POSITION');
			if (!position) continue;
			if (primitive.getMode() !== 4) { nonTrianglePrimitives += 1; continue; }
			let geometry = cache.get(primitive);
			if (!geometry) cache.set(primitive, geometry = { positions: floatPositions(position), indices: primitive.getIndices()?.getArray() ?? null });
			instances.push({ ...geometry, matrix, material: primitive.getMaterial()?.getName() ?? '' });
		}
	}
	const imageHashes = document.getRoot().listTextures().map((texture) => createHash('sha256').update(texture.getImage() ?? new Uint8Array(0)).digest('hex')).sort();
	return { instances, nonTrianglePrimitives, notes: [`nodes with a sheared matrix: ${sheared}`], imageHashes };
}

/** XKT v12 positions, following SDK 2.6.114 ParserV12: tile-quantized geometry, or reused geometry with a mesh matrix around the tile centre. */
export function readXktInstances(bytes: Uint8Array): ReadResult {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const version = view.getUint32(0, true);
	if ((version & 0x7fffffff) !== 12) throw new Error(`Expected XKT v12, found ${version & 0x7fffffff}.`);
	const elements = view.getUint32(4, true);
	if (elements !== 29) throw new Error(`Expected 29 XKT elements, found ${elements}.`);
	const offsets: Array<[number, number]> = [];
	let offset = (elements + 2) * 4;
	for (let i = 0; i < elements; i += 1) { const length = view.getUint32((i + 2) * 4, true); offsets.push([offset, length]); offset += length; }
	if (offset !== bytes.length) throw new Error('XKT element table does not cover the file.');
	const raw = (index: number) => { const out = inflateSync(bytes.subarray(offsets[index][0], offsets[index][0] + offsets[index][1])); return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer; };
	const u32 = (index: number) => new Uint32Array(raw(index));
	const positions = new Uint16Array(raw(4)), indices = u32(8), matrices = new Float32Array(raw(11)), reusedDecode = new Float32Array(raw(12));
	const primitiveType = new Uint8Array(raw(13)), positionStart = u32(15), indexStart = u32(19), meshGeometry = u32(21), meshMatrix = u32(22);
	const entityMeshes = u32(26), tileAabb = new Float64Array(raw(27)), tileEntities = u32(28);
	const reuse = new Uint32Array(positionStart.length);
	for (const geometry of meshGeometry) reuse[geometry] += 1;
	const instances: Instance[] = [];
	const reusedPositions = new Map<number, Float32Array>();
	let nonTrianglePrimitives = 0;
	for (let tile = 0; tile < tileEntities.length; tile += 1) {
		const box = tileAabb.subarray(tile * 6, tile * 6 + 6);
		const centre = [0, 1, 2].map((a) => (box[a] + box[a + 3]) / 2);
		const scale = [0, 1, 2].map((a) => ((box[a + 3] - box[a]) || 1) / 65535);
		const lastEntity = tile + 1 < tileEntities.length ? tileEntities[tile + 1] : entityMeshes.length;
		const firstMesh = tileEntities[tile] < entityMeshes.length ? entityMeshes[tileEntities[tile]] : meshGeometry.length;
		const lastMesh = lastEntity < entityMeshes.length ? entityMeshes[lastEntity] : meshGeometry.length;
		for (let mesh = firstMesh; mesh < lastMesh; mesh += 1) {
			const geometry = meshGeometry[mesh];
			if (primitiveType[geometry] > 1) { nonTrianglePrimitives += 1; continue; }
			const quantized = positions.subarray(positionStart[geometry], geometry + 1 < positionStart.length ? positionStart[geometry + 1] : positions.length);
			const index = indices.subarray(indexStart[geometry], geometry + 1 < indexStart.length ? indexStart[geometry + 1] : indices.length);
			if (reuse[geometry] > 1) {
				let local = reusedPositions.get(geometry);
				if (!local) {
					local = new Float32Array(quantized.length);
					for (let i = 0; i < local.length; i += 1) local[i] = quantized[i] * reusedDecode[(i % 3) * 5] + reusedDecode[12 + (i % 3)];
					reusedPositions.set(geometry, local);
				}
				const matrix = Array.from(matrices.subarray(meshMatrix[mesh], meshMatrix[mesh] + 16));
				for (let a = 0; a < 3; a += 1) matrix[12 + a] += centre[a];
				instances.push({ positions: local, indices: index, matrix, material: '' });
			} else {
				const matrix = [scale[0], 0, 0, 0, 0, scale[1], 0, 0, 0, 0, scale[2], 0, box[0], box[1], box[2], 1];
				instances.push({ positions: quantized, indices: index, matrix, material: '' });
			}
		}
	}
	return { instances, nonTrianglePrimitives, notes: [] };
}

/**
 * The geometry the BOMC viewer draws: the render groups of the prepared runtime scene, filtered by the scene that was active at export.
 * A BOMC file also stores hidden objects and the objects of other scenes; the same rules as PreparedSceneViewport.refreshVisibility apply.
 */
export async function readBomcInstances(bytes: Uint8Array): Promise<ReadResult> {
	const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
	const { BomcLoader } = await importGeometryLoader();
	const loaded = await new BomcLoader().load(buffer, 'model.bomc', { prepareSolid: false });
	const scene = loaded.preparedRuntimeScene;
	const active = loaded.scenes?.find((item) => item.isActiveAtExport) ?? null;
	const visibility = active ? new SceneVisibilityIndex(active) : null;
	const compiled = visibility && scene.occurrenceHierarchy ? visibility.compileOccurrenceVisibility(scene.occurrenceHierarchy) : null;
	const meshes = new Map(scene.meshes.map((mesh) => [mesh.sourceMeshIndex, mesh]));
	const instances: Instance[] = [];
	const sides: Record<string, number> = {};
	let hiddenTriangles = 0, placeholderTriangles = 0;
	for (const group of scene.groups) {
		const positions = group.batchPositions ?? meshes.get(group.sourceMeshIndex)?.positions;
		if (!positions) throw new Error(`BOMC group refers to missing mesh ${group.sourceMeshIndex}.`);
		const copies = group.matrices.length / 16, triangles = group.indices.length / 3;
		const inScene = !active || !group.visibleSceneSignatures?.length || group.visibleSceneSignatures.includes(active.visibilitySignature);
		for (let copy = 0; copy < copies; copy += 1) {
			if (!inScene || (visibility && !visibility.isOccurrenceVisible(group.occurrenceInstanceIndices?.[copy], group.occurrenceTagIndices?.[copy], group.occurrenceHierarchyIndices?.[copy], compiled))) { hiddenTriangles += triangles; continue; }
			sides[group.renderSide ?? 'unset'] = (sides[group.renderSide ?? 'unset'] ?? 0) + triangles;
			if (group.definitionIndex === -1) placeholderTriangles += triangles;
			instances.push({ positions, indices: group.indices, matrix: group.matrices.subarray(copy * 16, copy * 16 + 16), material: group.materialName ?? '' });
		}
	}
	return { instances, nonTrianglePrimitives: 0, notes: [
		`render-side triangles: ${JSON.stringify(sides)}`,
		`scenes: ${loaded.scenes?.length ?? 0}, marked active: ${active ? 'yes' : 'no'}; triangles hidden in the active scene: ${hiddenTriangles}`,
		`image/text placeholder triangles: ${placeholderTriangles}`,
		`active section planes (not applied): ${active?.sectionState?.sectionCutsDisplayed ? active.sectionState.activeSectionPlaneIds.length : 0}`
	] };
}
