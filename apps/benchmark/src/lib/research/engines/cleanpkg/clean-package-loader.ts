import { Box3, Matrix4, ShapeUtils, Vector2, Vector3 } from 'three';
import { strFromU8, Unzip, UnzipPassThrough } from 'fflate';
import type { Bounds3, PartKey, Point3, RenderFaceRecord } from '@sibambo/contracts';
import type { PreparedRuntimeGeometryGroup, PreparedRuntimeGeometryMesh, PreparedRuntimeGeometryScene } from '@sibambo/scene-runtime/types';
import { resolveFaceRenderPasses, prepareSolidCoplanarScene, triangleIndexArray } from '@sibambo/scene-runtime';
import { CleanPackageAssetResolver } from './clean-package-asset-resolver';
import type {
	CleanPackageBinaryGeometry,
	CleanPackageBufferMetadata,
	CleanPackageComponentType,
	CleanPackageDefinition,
	CleanPackageManifest,
	CleanMaterialRuntime,
	CleanPackageSectionDescriptor
} from './clean-package-types';

export function decodeCleanPackageTransform(raw12: ArrayLike<number>, offset = 0): Matrix4 {
	const r00 = raw12[offset + 0]; const r10 = raw12[offset + 1]; const r20 = raw12[offset + 2];
	const r01 = raw12[offset + 3]; const r11 = raw12[offset + 4]; const r21 = raw12[offset + 5];
	const r02 = raw12[offset + 6]; const r12 = raw12[offset + 7]; const r22 = raw12[offset + 8];
	const tx  = raw12[offset + 9]; const ty  = raw12[offset + 10]; const tz = raw12[offset + 11];

	return new Matrix4().set(
		r00, r01, r02, tx,
		r10, r11, r12, ty,
		r20, r21, r22, tz,
		0,   0,   0,   1
	);
}

export type CleanPackageDiagnostics = {
	sourceFileBytes: number;
	archiveReadMs: number;
	manifestParseMs: number;
	binaryDecodeMs: number;
	scenePrepMs: number;
	firstVisibleFrameMs?: number;
	allTexturesReadyMs?: number;
	manifestBytes: number;
	buffersBinBytes: number;
	textureAssetBytes: number;
	typedArrayBytes: number;
	uniqueGeometryBuffersCount: number;
	definitionCount: number;
	instanceCount: number;
	analyticalSurfaceCount: number;
	textureCount: number;
	materialCount: number;
	unavoidableBinaryCopiesCount: number;
};

type BenchmarkCleanFace = RenderFaceRecord & { category?: string };

type CleanPackageLimits = { maxEntryCount: number; maxEntryUncompressedBytes: number; maxTotalUncompressedBytes: number };
type CleanPackageLoadOptions = { researchOnly?: boolean; limits?: Partial<CleanPackageLimits> };
const CLEANPKG_DEFLATE_INPUT_CHUNK_BYTES = 64;
const DEFAULT_CLEAN_PACKAGE_LIMITS: CleanPackageLimits = {
	maxEntryCount: 4096,
	maxEntryUncompressedBytes: 256 * 1024 * 1024,
	maxTotalUncompressedBytes: 512 * 1024 * 1024
};

export type AdaptedCleanPackageResult = {
	faces: BenchmarkCleanFace[];
	vertexCount: number;
	bounds: Bounds3;
	preparedRuntimeScene: PreparedRuntimeGeometryScene;
	diagnostics: CleanPackageDiagnostics;
	assetResolver: CleanPackageAssetResolver;
	manifest: CleanPackageManifest;
	materials: CleanMaterialRuntime[];
	assets: Array<{ path: string; bytes: Uint8Array }>;
};

const AXIS_TO_THREE = new Matrix4().set(
	1, 0, 0, 0,
	0, 0, 1, 0,
	0, -1, 0, 0,
	0, 0, 0, 1
);
const AXIS_FROM_THREE = AXIS_TO_THREE.clone().invert();

function now(): number {
	return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

type CleanPackageArchive = {
	entries: Record<string, Uint8Array>;
	manifest: CleanPackageManifest;
	manifestBytes: number;
	sourceFileBytes: number;
	archiveReadMs: number;
	manifestParseMs: number;
};

export async function readCleanPackageArchive(buffer: ArrayBuffer | Uint8Array, limits?: Partial<CleanPackageLimits>): Promise<CleanPackageArchive> {
	const uint8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
	const sourceFileBytes = uint8.byteLength;
	if (sourceFileBytes > 256 * 1024 * 1024) throw new Error('CleanPKG exceeds the 256 MiB compressed input limit.');

	// 1. Unzip archive
	const unzipStarted = now();
	let unzipped: Record<string, Uint8Array>;
	try {
		unzipped = await unzipCleanPackage(uint8, resolveCleanPackageLimits(limits));
	} catch (err) {
		throw new Error(`File cleanpkg terdistorsi atau bukan arsip ZIP valid: ${err instanceof Error ? err.message : String(err)}`);
	}
	const archiveReadMs = now() - unzipStarted;

	// Validate entry paths for security
	for (const path of Object.keys(unzipped)) {
		const cleanPath = path.replace(/\\/g, '/');
		if (cleanPath.includes('../') || cleanPath.startsWith('/') || /^[a-zA-Z]:/.test(cleanPath)) {
			throw new Error(`Keamanan cleanpkg: path traversal ditolak (${path}).`);
		}
	}

	// 2. Extract and parse manifest.json
	const manifestEntry = unzipped['manifest.json'];
	if (!manifestEntry) {
		throw new Error('File cleanpkg tidak valid: manifest.json tidak ditemukan di dalam paket.');
	}
	const manifestBytes = manifestEntry.byteLength;
	const manifestParseStarted = now();
	let manifest: CleanPackageManifest;
	try {
		manifest = JSON.parse(strFromU8(manifestEntry));
	} catch (err) {
		throw new Error(`Gagal membaca manifest.json pada cleanpkg: ${err instanceof Error ? err.message : String(err)}`);
	}
	const manifestParseMs = now() - manifestParseStarted;
	if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('CleanPKG manifest must be an object.');
	return { entries: unzipped, manifest, manifestBytes, sourceFileBytes, archiveReadMs, manifestParseMs };
}

export class CleanPackageLoader {
	private binaryCopiesCount = 0;

	async load(buffer: ArrayBuffer | Uint8Array, _fileName = 'model.cleanpkg', options: CleanPackageLoadOptions = {}): Promise<AdaptedCleanPackageResult> {
		return this.loadArchive(await readCleanPackageArchive(buffer, options.limits));
	}

	loadArchive(archive: CleanPackageArchive): AdaptedCleanPackageResult {
		const { entries: unzipped, manifest, manifestBytes, sourceFileBytes, archiveReadMs, manifestParseMs } = archive;
		const materials: CleanMaterialRuntime[] = (manifest.materials || []).map((material, index) => ({
			index,
			id: material.id,
			name: material.name,
			baseColorRgba: material.base_color_rgba,
			opacity: material.opacity ?? 1,
			colorSpace: material.color_space || 'srgb',
			textureAsset: material.texture?.asset,
			textureWidthM: material.texture?.width_m,
			textureHeightM: material.texture?.height_m
		}));

		// Validate manifest header
		if (!manifest.format || manifest.format.identifier !== 'bom_engine_clean_package') {
			throw new Error(`Format cleanpkg tidak cocok (diharapkan 'bom_engine_clean_package', mendapat '${manifest.format?.identifier}').`);
		}
		if (manifest.format.version !== '1.0.0') {
			throw new Error(`Versi cleanpkg '${manifest.format?.version}' tidak didukung (diharapkan '1.0.0').`);
		}

		// 3. Extract buffers.bin
		const buffersEntry = unzipped['buffers.bin'];
		if (!buffersEntry) {
			throw new Error('File cleanpkg tidak valid: buffers.bin tidak ditemukan di dalam paket.');
		}
		const buffersBinBytes = buffersEntry.byteLength;
		if (manifest.buffers?.byte_length !== undefined && manifest.buffers.byte_length !== buffersBinBytes) {
			throw new Error(`Ukuran buffers.bin (${buffersBinBytes} bytes) tidak sesuai dengan manifest (${manifest.buffers.byte_length} bytes).`);
		}

		// Validate binary sections bounds
		const sections = manifest.buffers.sections || [];
		for (let i = 0; i < sections.length; i++) {
			const [offset, length] = sections[i];
			if (offset + length > buffersBinBytes) {
				throw new Error(`Binary section ${i} melampaui batas buffers.bin (offset ${offset} + len ${length} > ${buffersBinBytes}).`);
			}
		}

		// 4. Asset Resolver
		const assetResolver = new CleanPackageAssetResolver();
		const assets: Array<{ path: string; bytes: Uint8Array }> = [];
		let textureAssetBytes = 0;
		for (const [path, bytes] of Object.entries(unzipped)) {
			if (path.startsWith('assets/') || path.startsWith('assets\\')) {
				assetResolver.registerAsset(path, bytes);
				assets.push({ path: path.replace(/\\/g, '/'), bytes });
				textureAssetBytes += bytes.byteLength;
			}
		}

		// 5. Binary Decode
		const binaryDecodeStarted = now();
		const binBuffer = buffersEntry.buffer;
		const binByteOffset = buffersEntry.byteOffset;

		// Analytical Surface Decoding (root_surfaces)
		const analyticalSurfaces = manifest.binary_tables?.root_surfaces;
		const faces = analyticalSurfaces
			? this.decodeAnalyticalSurfaces(analyticalSurfaces, manifest, binBuffer as ArrayBuffer, binByteOffset)
			: [];
		const analyticalSurfaceCount = faces.length;

		const binaryDecodeMs = now() - binaryDecodeStarted;

		// 6. Scene Preparation (Definitions & Instancing)
		const scenePrepStarted = now();
		const { preparedRuntimeScene, typedArrayBytes, uniqueGeometryBuffersCount } = this.buildPreparedRuntimeScene(
			manifest,
			binBuffer as ArrayBuffer,
			binByteOffset,
			faces
		);
		const scenePrepMs = now() - scenePrepStarted;

		// Compute overall model bounds
		let bounds: Bounds3;
		if (preparedRuntimeScene.groups.length > 0) {
			const box = new Box3();
			preparedRuntimeScene.groups.forEach((g) => {
				box.expandByPoint(new Vector3(g.worldBounds.min[0], g.worldBounds.min[1], g.worldBounds.min[2]));
				box.expandByPoint(new Vector3(g.worldBounds.max[0], g.worldBounds.max[1], g.worldBounds.max[2]));
			});
			bounds = {
				min: { x: box.min.x, y: box.min.y, z: box.min.z },
				max: { x: box.max.x, y: box.max.y, z: box.max.z },
				size: { x: box.max.x - box.min.x, y: box.max.y - box.min.y, z: box.max.z - box.min.z },
				center: { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2, z: (box.min.z + box.max.z) / 2 }
			};
		} else if (faces.length > 0) {
			const box = new Box3();
			faces.forEach((f) => f.vertices.forEach((v) => box.expandByPoint(new Vector3(v.x, v.y, v.z))));
			bounds = {
				min: { x: box.min.x, y: box.min.y, z: box.min.z },
				max: { x: box.max.x, y: box.max.y, z: box.max.z },
				size: { x: box.max.x - box.min.x, y: box.max.y - box.min.y, z: box.max.z - box.min.z },
				center: { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2, z: (box.min.z + box.max.z) / 2 }
			};
		} else {
			bounds = {
				min: { x: -10, y: -10, z: -10 },
				max: { x: 10, y: 10, z: 10 },
				size: { x: 20, y: 20, z: 20 },
				center: { x: 0, y: 0, z: 0 }
			};
		}

		let totalVertices = 0;
		faces.forEach((f) => (totalVertices += f.vertices.length));

		const diagnostics: CleanPackageDiagnostics = {
			sourceFileBytes,
			archiveReadMs,
			manifestParseMs,
			binaryDecodeMs,
			scenePrepMs,
			manifestBytes,
			buffersBinBytes,
			textureAssetBytes,
			typedArrayBytes,
			uniqueGeometryBuffersCount,
			definitionCount: manifest.definitions?.length || 0,
			instanceCount: manifest.binary_tables?.instances?.count || manifest.instances?.length || 0,
			analyticalSurfaceCount,
			textureCount: assetResolver.getStats().uniqueAssetCount,
			materialCount: manifest.materials?.length || 0,
			unavoidableBinaryCopiesCount: this.binaryCopiesCount
		};

		this.assertDevRuntimeInvariants(manifest, preparedRuntimeScene, bounds);

		return {
			faces,
			vertexCount: totalVertices,
			bounds,
			preparedRuntimeScene,
			diagnostics,
			assetResolver,
			manifest,
			materials,
			assets
		};
	}

	private getTypedArray<T extends TypedArray>(
		type: CleanPackageComponentType,
		binBuffer: ArrayBuffer,
		binByteOffset: number,
		sectionIndex: number,
		sections: CleanPackageSectionDescriptor[]
	): T {
		const descriptor = sections[sectionIndex];
		if (!descriptor) {
			throw new Error(`Indeks section ${sectionIndex} tidak ditemukan di manifest.`);
		}
		const [byteOffset, byteLength, elementCount, componentsPerElement, componentType] = descriptor;
		const totalComponents = elementCount * componentsPerElement;
		const absOffset = binByteOffset + byteOffset;

		let bytesPerElem = 4;
		if (type === 'uint16') bytesPerElem = 2;
		else if (type === 'float64') bytesPerElem = 8;
		else if (type === 'int32' || type === 'uint32' || type === 'float32') bytesPerElem = 4;

		const isAligned = absOffset % bytesPerElem === 0;
		if (!isAligned) {
			this.binaryCopiesCount += 1;
			const slice = binBuffer.slice(absOffset, absOffset + byteLength);
			if (type === 'int32') return new Int32Array(slice, 0, totalComponents) as unknown as T;
			if (type === 'uint16') return new Uint16Array(slice, 0, totalComponents) as unknown as T;
			if (type === 'uint32') return new Uint32Array(slice, 0, totalComponents) as unknown as T;
			if (type === 'float32') return new Float32Array(slice, 0, totalComponents) as unknown as T;
			if (type === 'float64') return new Float64Array(slice, 0, totalComponents) as unknown as T;
		}

		if (type === 'int32') return new Int32Array(binBuffer, absOffset, totalComponents) as unknown as T;
		if (type === 'uint16') return new Uint16Array(binBuffer, absOffset, totalComponents) as unknown as T;
		if (type === 'uint32') return new Uint32Array(binBuffer, absOffset, totalComponents) as unknown as T;
		if (type === 'float32') return new Float32Array(binBuffer, absOffset, totalComponents) as unknown as T;
		if (type === 'float64') return new Float64Array(binBuffer, absOffset, totalComponents) as unknown as T;

		throw new Error(`Tipe komponen tidak didukung: ${componentType}`);
	}

	private decodePositions(
		geom: CleanPackageBinaryGeometry,
		manifest: CleanPackageManifest,
		binBuffer: ArrayBuffer,
		binByteOffset: number,
		surfaceCount: number
	): Float32Array {
		const posHeader = geom.positions;
		if (!posHeader) return new Float32Array(0);
		const sections = manifest.buffers.sections;
		const compType = posHeader.component_type;

		if (compType === 'int32') {
			const intView = this.getTypedArray<Int32Array>('int32', binBuffer, binByteOffset, posHeader.section, sections);
			const origin = posHeader.origin || [0, 0, 0];
			const scale = posHeader.scale !== undefined ? posHeader.scale : 0.000001;
			const out = new Float32Array(intView.length);
			const ox = origin[0]; const oy = origin[1]; const oz = origin[2];
			for (let i = 0; i < intView.length; i += 3) {
				out[i] = ox + intView[i] * scale;
				out[i + 1] = oy + intView[i + 1] * scale;
				out[i + 2] = oz + intView[i + 2] * scale;
			}
			return out;
		}

		if (compType === 'float32') {
			return this.getTypedArray<Float32Array>('float32', binBuffer, binByteOffset, posHeader.section, sections);
		}

		if (compType === 'float64') {
			const f64 = this.getTypedArray<Float64Array>('float64', binBuffer, binByteOffset, posHeader.section, sections);
			const out = new Float32Array(f64.length);
			for (let i = 0; i < f64.length; i++) out[i] = f64[i];
			return out;
		}

		throw new Error(`Tipe posisi tidak didukung: ${compType}`);
	}

	private decodeAnalyticalSurfaces(
		geom: CleanPackageBinaryGeometry,
		manifest: CleanPackageManifest,
		binBuffer: ArrayBuffer,
		binByteOffset: number
	): BenchmarkCleanFace[] {
		const surfaceCount = geom.surface_count;
		if (!surfaceCount) return [];
		const sections = manifest.buffers.sections;

		const positions = this.decodePositions(geom, manifest, binBuffer, binByteOffset, surfaceCount);
		const loopVertexIndices = geom.loop_vertex_indices
			? this.getTypedArray<Uint16Array | Uint32Array>(geom.loop_vertex_indices.component_type, binBuffer, binByteOffset, geom.loop_vertex_indices.section, sections)
			: new Uint16Array(0);
		const loopOffsets = geom.loop_offsets
			? this.getTypedArray<Uint32Array>('uint32', binBuffer, binByteOffset, geom.loop_offsets.section, sections)
			: new Uint32Array(0);
		const polyLoopOffsets = geom.polygon_loop_offsets
			? this.getTypedArray<Uint32Array>('uint32', binBuffer, binByteOffset, geom.polygon_loop_offsets.section, sections)
			: new Uint32Array(0);

		const normals = geom.normals
			? this.getTypedArray<Float32Array>('float32', binBuffer, binByteOffset, geom.normals.section, sections)
			: null;
		const areas = geom.areas
			? this.getTypedArray<Float64Array>('float64', binBuffer, binByteOffset, geom.areas.section, sections)
			: null;

		const faces: BenchmarkCleanFace[] = [];

		for (let s = 0; s < surfaceCount; s++) {
			const meta = manifest.surfaces?.[s];
			const surfId = meta?.id || `surface-${s}`;
			const surfType = meta?.type || geom.default_surface_type || 'other';

			const startLoopIdx = polyLoopOffsets[s];
			const endLoopIdx = s + 1 < polyLoopOffsets.length ? polyLoopOffsets[s + 1] : loopOffsets.length;

			if (startLoopIdx >= endLoopIdx) continue;

			// First loop is outer loop
			const outerLoopStart = loopOffsets[startLoopIdx];
			const outerLoopEnd = startLoopIdx + 1 < loopOffsets.length ? loopOffsets[startLoopIdx + 1] : loopVertexIndices.length;

			const outerPoints: Point3[] = [];
			for (let i = outerLoopStart; i < outerLoopEnd; i++) {
				const vIdx = loopVertexIndices[i];
				const pWorld = new Vector3(positions[vIdx * 3], positions[vIdx * 3 + 1], positions[vIdx * 3 + 2]).applyMatrix4(AXIS_TO_THREE);
				outerPoints.push({ x: pWorld.x, y: pWorld.y, z: pWorld.z });
			}

			// Subsequent loops are holes
			const holes: Point3[][] = [];
			for (let l = startLoopIdx + 1; l < endLoopIdx; l++) {
				const holeStart = loopOffsets[l];
				const holeEnd = l + 1 < loopOffsets.length ? loopOffsets[l + 1] : loopVertexIndices.length;
				const holePoints: Point3[] = [];
				for (let i = holeStart; i < holeEnd; i++) {
					const vIdx = loopVertexIndices[i];
					const pWorld = new Vector3(positions[vIdx * 3], positions[vIdx * 3 + 1], positions[vIdx * 3 + 2]).applyMatrix4(AXIS_TO_THREE);
					holePoints.push({ x: pWorld.x, y: pWorld.y, z: pWorld.z });
				}
				holes.push(holePoints);
			}

			let areaM2 = areas ? areas[s] : 0;
			if (!areaM2 && outerPoints.length >= 3) {
				areaM2 = calculatePolygonArea(outerPoints);
			}

			const rawNx = normals ? normals[s * 3] : 0;
			const rawNy = normals ? normals[s * 3 + 1] : 0;
			const rawNz = normals ? normals[s * 3 + 2] : 1;

			let surfaceKey: any = 'other';
			if (surfType === 'roof') surfaceKey = 'roof_slope';
			else if (surfType === 'floor' || surfType === 'ceiling') surfaceKey = surfType;
			else if (surfType === 'wall') {
				if (Math.abs(rawNx) >= Math.abs(rawNy)) {
					surfaceKey = rawNx >= 0 ? 'wall_x_pos' : 'wall_x_neg';
				} else {
					surfaceKey = rawNy >= 0 ? 'wall_y_pos' : 'wall_y_neg';
				}
			}

			let partKey: PartKey = 'other';
			if (surfType === 'wall') partKey = 'walls';
			else if (surfType === 'floor') partKey = 'floor';
			else if (surfType === 'ceiling') partKey = 'ceiling';
			else if (surfType === 'roof') partKey = 'roof';

			let dominantOrientation: any = 'horizontal';
			if (surfType === 'wall') {
				dominantOrientation = Math.abs(rawNx) >= Math.abs(rawNy) ? 'wall_x' : 'wall_y';
			} else if (surfType === 'roof') {
				dominantOrientation = 'sloped';
			}

			const worldNormal = new Vector3(rawNx, rawNy, rawNz).transformDirection(AXIS_TO_THREE);
			const allPts = outerPoints.concat(...holes);
			const min = { x: Infinity, y: Infinity, z: Infinity };
			const max = { x: -Infinity, y: -Infinity, z: -Infinity };
			let sumX = 0; let sumY = 0; let sumZ = 0;
			for (const p of allPts) {
				min.x = Math.min(min.x, p.x); min.y = Math.min(min.y, p.y); min.z = Math.min(min.z, p.z);
				max.x = Math.max(max.x, p.x); max.y = Math.max(max.y, p.y); max.z = Math.max(max.z, p.z);
				sumX += p.x; sumY += p.y; sumZ += p.z;
			}
			const count = Math.max(allPts.length, 1);
			const center = { x: sumX / count, y: sumY / count, z: sumZ / count };
			const size = { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z };

			faces.push({
				id: surfId,
				name: surfId,
				path: `Cleanpkg > ${surfType} > ${surfId}`,
				surface: surfaceKey,
				partKey,
				areaM2: Math.max(areaM2, 0.001),
				vertices: outerPoints,
				holes,
				center,
				bounds: { min, max, size, center },
				normal: { x: worldNormal.x, y: worldNormal.y, z: worldNormal.z },
				dominantOrientation,
				semanticLabel: surfType,
				semanticSource: 'bom_engine_clean_package',
				semanticRole: surfType,
				classificationPolicy: 'cleanpkg_authoritative',
				category: surfType === 'floor' ? 'floor' : surfType === 'ceiling' ? 'ceiling' : surfType === 'wall' ? 'exterior_wall' : 'unknown'
			});
		}

		return faces;
	}

	private buildPreparedRuntimeScene(
		manifest: CleanPackageManifest,
		binBuffer: ArrayBuffer,
		binByteOffset: number,
		analyticalFaces: BenchmarkCleanFace[]
	): { preparedRuntimeScene: PreparedRuntimeGeometryScene; typedArrayBytes: number; uniqueGeometryBuffersCount: number } {
		const sections = manifest.buffers.sections;
		const definitions = manifest.definitions || [];
		const binaryInstances = manifest.binary_tables?.instances;
		const materials = manifest.materials || [];
		const materialById = new Map(materials.map((m) => [m.id, m]));

		let typedArrayBytes = 0;
		let uniqueGeometryBuffersCount = 0;

		const meshes: PreparedRuntimeGeometryMesh[] = [];
		const defIndexToMeshIndex = new Map<number, number>();
		const analyticalGroups: PreparedRuntimeGeometryGroup[] = [];

		if (analyticalFaces.length > 0) {
			const positions: number[] = [];
			const uvs: number[] = [];
			type RootPartition = { key: PartKey; indices: number[]; faceCount: number; materialIndex?: number; renderSide: 'front' | 'back' | 'double'; sourceFaceAreasByTriangle: number[]; sourceFaceIndicesByTriangle: number[] };
			const partitions = new Map<string, RootPartition>();
			const rootGeometry = manifest.binary_tables?.root_surfaces;
			const readU16 = (ref: CleanPackageBinaryGeometry[keyof CleanPackageBinaryGeometry]) => ref && typeof ref === 'object' && 'section' in ref
				? this.getTypedArray<Uint16Array>('uint16', binBuffer, binByteOffset, ref.section, sections)
				: undefined;
			const rootFrontMaterials = readU16(rootGeometry?.front_material_indices);
			const rootBackMaterials = readU16(rootGeometry?.back_material_indices);
			const rootInheritedMaterials = readU16(rootGeometry?.inherited_material_indices);
			const rootFlags = readU16(rootGeometry?.surface_flags);
			const rootUvPool = rootGeometry?.uvs
				? this.getTypedArray<Float32Array>('float32', binBuffer, binByteOffset, rootGeometry.uvs.section, sections)
				: undefined;
			const rootFrontUvOffsets = rootGeometry?.front_uv_offsets
				? this.getTypedArray<Uint32Array>('uint32', binBuffer, binByteOffset, rootGeometry.front_uv_offsets.section, sections)
				: undefined;
			const rootFrontUvIndices = rootGeometry?.front_uv_indices
				? this.getTypedArray<Uint16Array | Uint32Array>(rootGeometry.front_uv_indices.component_type, binBuffer, binByteOffset, rootGeometry.front_uv_indices.section, sections)
				: undefined;
			const rootBackUvOffsets = rootGeometry?.back_uv_offsets
				? this.getTypedArray<Uint32Array>('uint32', binBuffer, binByteOffset, rootGeometry.back_uv_offsets.section, sections)
				: undefined;
			const rootBackUvIndices = rootGeometry?.back_uv_indices
				? this.getTypedArray<Uint16Array | Uint32Array>(rootGeometry.back_uv_indices.component_type, binBuffer, binByteOffset, rootGeometry.back_uv_indices.section, sections)
				: undefined;
			const surfaceIndexById = new Map((manifest.surfaces || []).map((surface, index) => [surface.id, index]));
			const partitionFor = (key: PartKey, materialIndex: number | undefined, renderSide: RootPartition['renderSide']) => {
				const id = `${key}:${materialIndex ?? 0xffff}:${renderSide}`;
				let partition = partitions.get(id);
				if (!partition) {
					partition = { key, materialIndex, renderSide, indices: [], faceCount: 0, sourceFaceAreasByTriangle: [], sourceFaceIndicesByTriangle: [] };
					partitions.set(id, partition);
				}
				return partition;
			};
			const appendVertices = (points: Point3[], uvIndices?: ArrayLike<number>, uvOffset = 0) => {
				const baseIndex = positions.length / 3;
				for (let index = 0; index < points.length; index += 1) {
					const point = points[index];
					positions.push(point.x, point.y, point.z);
					const uvIndex = uvIndices?.[uvOffset + index];
					uvs.push(
						rootUvPool && uvIndex !== undefined ? rootUvPool[uvIndex * 2] : 0,
						rootUvPool && uvIndex !== undefined ? rootUvPool[uvIndex * 2 + 1] : 0
					);
				}
				return baseIndex;
			};
			for (const face of analyticalFaces) {
				const points = face.vertices.concat(...face.holes);
				const projected = projectFacePoints(face.vertices, face.holes, face.normal);
				const triangles = ShapeUtils.triangulateShape(projected.contour, projected.holes);
				const surfaceIndex = surfaceIndexById.get(face.id);
				const sourceFaceArea = triangles.reduce((sum, triangle) => {
					const a = points[triangle[0]]; const b = points[triangle[1]]; const c = points[triangle[2]];
					return sum + new Vector3(b.x - a.x, b.y - a.y, b.z - a.z).cross(new Vector3(c.x - a.x, c.y - a.y, c.z - a.z)).length() / 2;
				}, 0);
				const flags = surfaceIndex !== undefined ? rootFlags?.[surfaceIndex] || 0 : 0;
				const explicitFront = surfaceIndex !== undefined && (flags & (1 << 2)) ? rootFrontMaterials?.[surfaceIndex] : undefined;
				const explicitBack = surfaceIndex !== undefined && (flags & (1 << 3)) ? rootBackMaterials?.[surfaceIndex] : undefined;
				const inherited = surfaceIndex !== undefined && (flags & (1 << 4)) ? rootInheritedMaterials?.[surfaceIndex] : undefined;
				const hasFrontUv = surfaceIndex !== undefined && Boolean(flags & (1 << 5)) && Boolean(rootFrontUvIndices && rootFrontUvOffsets);
				const hasBackUv = surfaceIndex !== undefined && Boolean(flags & (1 << 6)) && Boolean(rootBackUvIndices && rootBackUvOffsets);
				const passes = resolveFaceRenderPasses({
					frontMaterial: explicitFront !== undefined && explicitFront !== 0xffff ? explicitFront : undefined,
					backMaterial: explicitBack !== undefined && explicitBack !== 0xffff ? explicitBack : undefined,
					inheritedMaterial: inherited !== undefined && inherited !== 0xffff ? inherited : undefined,
					frontUv: hasFrontUv,
					backUv: hasBackUv,
					neutralBackFallback: true
				});
				for (const pass of passes) {
					const uvIndices = pass.uvSide === 'front' ? rootFrontUvIndices : pass.uvSide === 'back' ? rootBackUvIndices : undefined;
					const uvOffset = pass.uvSide === 'front'
						? rootFrontUvOffsets![surfaceIndex!]
						: pass.uvSide === 'back' ? rootBackUvOffsets![surfaceIndex!] : 0;
					const partition = partitionFor(face.partKey, pass.materialIndex, pass.renderSide);
					const baseIndex = appendVertices(points, uvIndices, uvOffset);
					for (const triangle of triangles) {
						const oriented = orientFaceTriangle(triangle, points, face.normal);
						partition.indices.push(baseIndex + oriented[0], baseIndex + oriented[1], baseIndex + oriented[2]);
						partition.sourceFaceAreasByTriangle.push(sourceFaceArea);
						partition.sourceFaceIndicesByTriangle.push(surfaceIndex ?? 0xffffffff);
					}
					partition.faceCount += 1;
				}
			}
			const positionBuffer = new Float32Array(positions);
			const uvBuffer = rootUvPool ? new Float32Array(uvs) : undefined;
			typedArrayBytes += positionBuffer.byteLength + (uvBuffer?.byteLength || 0);
			meshes.push({ sourceMeshIndex: 0, positions: positionBuffer, uvs: uvBuffer });
			uniqueGeometryBuffersCount += 1;
			for (const partition of partitions.values()) {
				const { key, indices } = partition;
				if (!indices.length) continue;
				const typedIndices = positionBuffer.length / 3 <= 0xffff ? new Uint16Array(indices) : new Uint32Array(indices);
				const localBox = new Box3();
				for (const index of typedIndices) localBox.expandByPoint(new Vector3(positionBuffer[index * 3], positionBuffer[index * 3 + 1], positionBuffer[index * 3 + 2]));
				const sphereCenter = localBox.getCenter(new Vector3());
				let sphereRadius = 0;
				for (const index of typedIndices) sphereRadius = Math.max(sphereRadius, new Vector3(positionBuffer[index * 3], positionBuffer[index * 3 + 1], positionBuffer[index * 3 + 2]).distanceTo(sphereCenter));
				const matrices = new Float32Array(16);
				new Matrix4().toArray(matrices);
				typedArrayBytes += typedIndices.byteLength + matrices.byteLength;
				analyticalGroups.push({
					key,
					materialIndex: partition.materialIndex,
					materialId: partition.materialIndex !== undefined ? materials[partition.materialIndex]?.id : undefined,
					materialName: partition.materialIndex !== undefined ? materials[partition.materialIndex]?.name : undefined,
					baseColorRgba: partition.materialIndex !== undefined ? materials[partition.materialIndex]?.base_color_rgba : undefined,
					opacity: partition.materialIndex !== undefined ? materials[partition.materialIndex]?.opacity : undefined,
					colorSpace: partition.materialIndex !== undefined ? materials[partition.materialIndex]?.color_space : undefined,
					textureAsset: partition.materialIndex !== undefined ? materials[partition.materialIndex]?.texture?.asset : undefined,
					textureWidthM: partition.materialIndex !== undefined ? materials[partition.materialIndex]?.texture?.width_m : undefined,
					textureHeightM: partition.materialIndex !== undefined ? materials[partition.materialIndex]?.texture?.height_m : undefined,
					renderSide: partition.renderSide,
					isBackFace: partition.renderSide === 'back',
					sourceMeshIndex: 0,
					definitionIndex: -1,
					faceCount: partition.faceCount,
					indices: typedIndices,
					matrices,
					occurrenceHierarchyDepths: new Uint16Array([0]),
					sourceFaceAreasByTriangle: Float32Array.from(partition.sourceFaceAreasByTriangle),
					sourceFaceIndicesByTriangle: Uint32Array.from(partition.sourceFaceIndicesByTriangle),
					localBounds: {
						min: localBox.min.toArray() as [number, number, number],
						max: localBox.max.toArray() as [number, number, number],
						sphereCenter: sphereCenter.toArray() as [number, number, number],
						sphereRadius
					},
					worldBounds: {
						min: localBox.min.toArray() as [number, number, number],
						max: localBox.max.toArray() as [number, number, number]
					},
					baseY: localBox.min.y,
					topY: localBox.max.y
				});
			}
		}

		// 1. Decode each Definition Geometry ONCE
		definitions.forEach((def, defIdx) => {
			const geom = def.geometry?.binary;
			if (!geom || geom.surface_count === 0) return;

			const surfaceCount = geom.surface_count;
			const localPositions = this.decodePositions(geom, manifest, binBuffer, binByteOffset, surfaceCount);
			if (!localPositions.length) return;

			// Convert local positions to Three.js axis space (X, Z, -Y)
			const threePositions = new Float32Array(localPositions.length);
			for (let i = 0; i < localPositions.length; i += 3) {
				const p = new Vector3(localPositions[i], localPositions[i + 1], localPositions[i + 2]).applyMatrix4(AXIS_TO_THREE);
				threePositions[i] = p.x;
				threePositions[i + 1] = p.y;
				threePositions[i + 2] = p.z;
			}
			typedArrayBytes += threePositions.byteLength;

			const uvPool = geom.uvs
				? this.getTypedArray<Float32Array>('float32', binBuffer, binByteOffset, geom.uvs.section, sections)
				: undefined;

			// Topology & Triangulation
			const loopVertexIndices = geom.loop_vertex_indices
				? this.getTypedArray<Uint16Array | Uint32Array>(geom.loop_vertex_indices.component_type, binBuffer, binByteOffset, geom.loop_vertex_indices.section, sections)
				: new Uint16Array(0);
			const loopOffsets = geom.loop_offsets
				? this.getTypedArray<Uint32Array>('uint32', binBuffer, binByteOffset, geom.loop_offsets.section, sections)
				: new Uint32Array(0);
			const polyLoopOffsets = geom.polygon_loop_offsets
				? this.getTypedArray<Uint32Array>('uint32', binBuffer, binByteOffset, geom.polygon_loop_offsets.section, sections)
				: new Uint32Array(0);

			const frontMatIndices = geom.front_material_indices
				? this.getTypedArray<Uint16Array>('uint16', binBuffer, binByteOffset, geom.front_material_indices.section, sections)
				: null;
			const backMatIndices = geom.back_material_indices
				? this.getTypedArray<Uint16Array>('uint16', binBuffer, binByteOffset, geom.back_material_indices.section, sections)
				: null;
			const inheritedMatIndices = geom.inherited_material_indices
				? this.getTypedArray<Uint16Array>('uint16', binBuffer, binByteOffset, geom.inherited_material_indices.section, sections)
				: null;
			const surfaceFlags = geom.surface_flags
				? this.getTypedArray<Uint16Array>('uint16', binBuffer, binByteOffset, geom.surface_flags.section, sections)
				: null;
			const frontUvOffsets = geom.front_uv_offsets
				? this.getTypedArray<Uint32Array>('uint32', binBuffer, binByteOffset, geom.front_uv_offsets.section, sections)
				: null;
			const frontUvIndices = geom.front_uv_indices
				? this.getTypedArray<Uint16Array | Uint32Array>(geom.front_uv_indices.component_type, binBuffer, binByteOffset, geom.front_uv_indices.section, sections)
				: null;
			const backUvOffsets = geom.back_uv_offsets
				? this.getTypedArray<Uint32Array>('uint32', binBuffer, binByteOffset, geom.back_uv_offsets.section, sections)
				: null;
			const backUvIndices = geom.back_uv_indices
				? this.getTypedArray<Uint16Array | Uint32Array>(geom.back_uv_indices.component_type, binBuffer, binByteOffset, geom.back_uv_indices.section, sections)
				: null;

			// Render vertices are expanded only at UV seams. Source positions/topology remain untouched.
			const renderPositions: number[] = [];
			const renderUvs: number[] = [];
			const renderVertexBySourceAndUv = new Map<string, number>();
			const renderVertex = (sourceIndex: number, uvIndex?: number) => {
				const key = `${sourceIndex}:${uvIndex ?? -1}`;
				const existing = renderVertexBySourceAndUv.get(key);
				if (existing !== undefined) return existing;
				const index = renderPositions.length / 3;
				renderPositions.push(threePositions[sourceIndex * 3], threePositions[sourceIndex * 3 + 1], threePositions[sourceIndex * 3 + 2]);
				if (uvPool && uvIndex !== undefined && uvIndex * 2 + 1 < uvPool.length) {
					renderUvs.push(uvPool[uvIndex * 2], uvPool[uvIndex * 2 + 1]);
				} else {
					renderUvs.push(0, 0);
				}
				renderVertexBySourceAndUv.set(key, index);
				return index;
			};
			// Preserve source vertex ordering for non-indexed/legacy fixtures. Contract UV mappings
			// below still expand only the vertices whose UV ownership creates a seam.
			if (!frontUvIndices && !backUvIndices) {
				for (let sourceIndex = 0; sourceIndex < threePositions.length / 3; sourceIndex += 1) {
					renderVertex(sourceIndex, uvPool && sourceIndex * 2 + 1 < uvPool.length ? sourceIndex : undefined);
				}
			}

			// Partition indices by material
			type Partition = {
				indices: number[];
				materialIndex?: number;
				explicitMaterialIndex?: number;
				inheritedMaterialIndex?: number;
				materialId?: string;
				renderSide: 'front' | 'back' | 'double';
				faceCount: number;
				sourceFaceAreasByTriangle: number[];
				sourceFaceIndicesByTriangle: number[];
			};
			const partitionMap = new Map<string, Partition>();

			const getPartition = (
				key: string,
				materialIndex: number | undefined,
				matId: string | undefined,
				renderSide: 'front' | 'back' | 'double',
				explicitMaterialIndex?: number,
				inheritedMaterialIndex?: number
			) => {
				let p = partitionMap.get(key);
				if (!p) {
					p = { indices: [], materialIndex, explicitMaterialIndex, inheritedMaterialIndex, materialId: matId, renderSide, faceCount: 0, sourceFaceAreasByTriangle: [], sourceFaceIndicesByTriangle: [] };
					partitionMap.set(key, p);
				}
				return p;
			};

			const points: Point3[] = [];
			for (let i = 0; i < localPositions.length; i += 3) {
				points.push({ x: localPositions[i], y: localPositions[i + 1], z: localPositions[i + 2] });
			}

			for (let s = 0; s < surfaceCount; s++) {
				let outerIndices: number[] = [];
				let holeIndicesList: number[][] = [];

				if (polyLoopOffsets.length > 0 && loopOffsets.length > 0) {
					const startLoopIdx = polyLoopOffsets[s];
					const endLoopIdx = s + 1 < polyLoopOffsets.length ? polyLoopOffsets[s + 1] : loopOffsets.length;
					if (startLoopIdx < endLoopIdx) {
						const outerStart = loopOffsets[startLoopIdx];
						const outerEnd = startLoopIdx + 1 < loopOffsets.length ? loopOffsets[startLoopIdx + 1] : loopVertexIndices.length;
						for (let i = outerStart; i < outerEnd; i++) outerIndices.push(loopVertexIndices[i]);

						for (let l = startLoopIdx + 1; l < endLoopIdx; l++) {
							const hStart = loopOffsets[l];
							const hEnd = l + 1 < loopOffsets.length ? loopOffsets[l + 1] : loopVertexIndices.length;
							const hIndices: number[] = [];
							for (let i = hStart; i < hEnd; i++) hIndices.push(loopVertexIndices[i]);
							holeIndicesList.push(hIndices);
						}
					}
				} else {
					// Fallback topology: sequential vertex indices for this surface
					const totalVerts = localPositions.length / 3;
					const vertsPerSurf = Math.floor(totalVerts / surfaceCount);
					const startV = s * vertsPerSurf;
					for (let v = 0; v < vertsPerSurf; v++) {
						outerIndices.push(startV + v);
					}
				}

				if (outerIndices.length < 3) continue;

				// Project and triangulate polygon
				const norm = polygonNormalFromIndices(outerIndices, points);
				const projected = projectIndicesPoints(outerIndices, holeIndicesList, points, norm);
				const sourceIndices = outerIndices.concat(...holeIndicesList);
				const triangles = ShapeUtils.triangulateShape(projected.contour, projected.holes);
				const sourceFaceArea = triangles.reduce((sum, tri) => {
					const a = points[sourceIndices[tri[0]]]; const b = points[sourceIndices[tri[1]]]; const c = points[sourceIndices[tri[2]]];
					return sum + new Vector3(b.x - a.x, b.y - a.y, b.z - a.z).cross(new Vector3(c.x - a.x, c.y - a.y, c.z - a.z)).length() / 2;
				}, 0);

				const frontMatIdx = frontMatIndices ? frontMatIndices[s] : 0xffff;
				const backMatIdx = backMatIndices ? backMatIndices[s] : 0xffff;
				const inheritedMatIdx = inheritedMatIndices ? inheritedMatIndices[s] : 0xffff;
				const flags = surfaceFlags ? surfaceFlags[s] : 0;

				const frontMat = frontMatIdx !== 0xffff && materials[frontMatIdx] ? materials[frontMatIdx] : null;
				const backMat = backMatIdx !== 0xffff && materials[backMatIdx] ? materials[backMatIdx] : null;
				const inheritedMat = inheritedMatIdx !== 0xffff && materials[inheritedMatIdx] ? materials[inheritedMatIdx] : null;

				const frontHasUv = Boolean(uvPool && frontUvIndices && frontUvOffsets && (flags & (1 << 5)));
				const backHasUv = Boolean(uvPool && backUvIndices && backUvOffsets && (flags & (1 << 6)));
				const frontUvOffset = frontHasUv ? frontUvOffsets![s] : 0;
				const backUvOffset = backHasUv ? backUvOffsets![s] : 0;
				const passes = resolveFaceRenderPasses({
					frontMaterial: frontMat ? frontMatIdx : undefined,
					backMaterial: backMat ? backMatIdx : undefined,
					inheritedMaterial: inheritedMat ? inheritedMatIdx : undefined,
					frontUv: frontHasUv,
					backUv: backHasUv
				});
				for (const pass of passes) {
					const effectiveMaterial = pass.materialIndex !== undefined ? materials[pass.materialIndex] : null;
					const partition = getPartition(
						`${pass.sourceSide}:${effectiveMaterial?.id || '__unpainted__'}`,
						pass.materialIndex,
						effectiveMaterial?.id,
						pass.renderSide,
						pass.kind === 'front-source' || pass.kind === 'back-source' ? pass.materialIndex : undefined,
						pass.kind === 'inherited' ? pass.materialIndex : undefined
					);
					for (const tri of triangles) {
						const poolTri = tri.map((idx) => sourceIndices[idx]);
						const oriented = orientFaceTriangle(poolTri, points, norm);
						const order = oriented[1] === poolTri[1] ? [0, 1, 2] : [0, 2, 1];
						const uvIndex = pass.uvSide === 'front' ? frontUvIndices : pass.uvSide === 'back' ? backUvIndices : undefined;
						const uvOffset = pass.uvSide === 'front' ? frontUvOffset : pass.uvSide === 'back' ? backUvOffset : 0;
						const rendered = tri.map((flatIndex) => renderVertex(
							sourceIndices[flatIndex],
							uvIndex ? uvIndex[uvOffset + flatIndex] : undefined
						));
						partition.indices.push(rendered[order[0]], rendered[order[1]], rendered[order[2]]);
						partition.sourceFaceAreasByTriangle.push(sourceFaceArea);
						partition.sourceFaceIndicesByTriangle.push(s);
					}
					partition.faceCount += 1;
				}
			}

			const groups: PreparedRuntimeGeometryGroup[] = [];
			const sourceMeshIndex = meshes.length;

			for (const partition of partitionMap.values()) {
				if (!partition.indices.length) continue;
				const matObj = partition.materialId ? materialById.get(partition.materialId) : null;
				const typedIdx = triangleIndexArray(partition.indices);
				typedArrayBytes += typedIdx.byteLength;

				const partKey = def.kind === 'group' ? 'other' : 'other'; // Will be mapped by instance categories

				groups.push({
					key: partKey,
					sourceMeshIndex,
					definitionIndex: defIdx,
					faceCount: partition.faceCount,
					indices: typedIdx,
					matrices: new Float32Array(0), // Populated during instance aggregation
					materialId: partition.materialId,
					materialIndex: partition.materialIndex,
					explicitMaterialIndex: partition.explicitMaterialIndex,
					inheritedMaterialIndex: partition.inheritedMaterialIndex,
					materialName: matObj?.name,
					textureAsset: matObj?.texture?.asset,
					textureWidthM: matObj?.texture?.width_m,
					textureHeightM: matObj?.texture?.height_m,
					baseColorRgba: matObj?.base_color_rgba,
					opacity: matObj?.opacity,
					colorSpace: matObj?.color_space,
					isBackFace: partition.renderSide === 'back',
					renderSide: partition.renderSide,
					sourceFaceAreasByTriangle: Float32Array.from(partition.sourceFaceAreasByTriangle),
					sourceFaceIndicesByTriangle: Uint32Array.from(partition.sourceFaceIndicesByTriangle),
					localBounds: {
						min: [0, 0, 0],
						max: [0, 0, 0],
						sphereCenter: [0, 0, 0],
						sphereRadius: 0
					},
					worldBounds: {
						min: [0, 0, 0],
						max: [0, 0, 0]
					},
					baseY: 0,
					topY: 0
				});
			}

			if (groups.length > 0) {
				const expandedPositions = new Float32Array(renderPositions);
				const expandedUvs = uvPool ? new Float32Array(renderUvs) : undefined;
				typedArrayBytes += expandedPositions.byteLength + (expandedUvs?.byteLength || 0);
				defIndexToMeshIndex.set(defIdx, meshes.length);
				meshes.push({
					sourceMeshIndex: meshes.length,
					positions: expandedPositions,
					uvs: expandedUvs,
					groups
				});
				uniqueGeometryBuffersCount += 1;
			}
		});

		// 2. Resolve Instance Hierarchy and Instance Matrices
		type DefinitionOccurrence = { matrix: Matrix4; materialOverride?: number; hierarchyDepth: number };
		const definitionOccurrencesMap = new Map<number, DefinitionOccurrence[]>();

		if (binaryInstances && binaryInstances.count > 0 && binaryInstances.transforms && binaryInstances.definition_indices) {
			const instCount = binaryInstances.count;
			const transformsRaw = this.getTypedArray<Float64Array>('float64', binBuffer, binByteOffset, binaryInstances.transforms.section, sections);
			const defIndices = this.getTypedArray<Uint16Array>('uint16', binBuffer, binByteOffset, binaryInstances.definition_indices.section, sections);
			const parentIndices = binaryInstances.parent_indices
				? this.getTypedArray<Uint32Array>('uint32', binBuffer, binByteOffset, binaryInstances.parent_indices.section, sections)
				: null;
			const instanceMaterialIndices = binaryInstances.material_indices
				? this.getTypedArray<Uint16Array>('uint16', binBuffer, binByteOffset, binaryInstances.material_indices.section, sections)
				: null;

			// Cache resolved world matrices per instance
			const worldMatrices = new Array<Matrix4>(instCount);
			const resolvedMaterialOverrides = new Array<number | undefined>(instCount);
			const isResolving = new Uint8Array(instCount);
			const hierarchyDepths = new Uint16Array(instCount);
			const depthResolved = new Uint8Array(instCount);

			const isWorldSpace = manifest.coordinate_system?.instance_transform_space !== 'local';

			const getLocalMatrix = (i: number): Matrix4 => {
				return decodeCleanPackageTransform(transformsRaw, i * 12);
			};

			const resolveWorldMatrix = (i: number): Matrix4 => {
				if (worldMatrices[i]) return worldMatrices[i];
				if (isResolving[i]) {
					return new Matrix4();
				}
				isResolving[i] = 1;

				const local = getLocalMatrix(i);
				const pIdx = parentIndices ? parentIndices[i] : 0xffffffff;

				let world: Matrix4;
				if (!isWorldSpace && pIdx !== 0xffffffff && pIdx < instCount && pIdx !== i) {
					world = resolveWorldMatrix(pIdx).clone().multiply(local);
				} else {
					world = local;
				}

				worldMatrices[i] = world;
				isResolving[i] = 0;
				return world;
			};

			const resolveMaterialOverride = (i: number): number | undefined => {
				if (resolvedMaterialOverrides[i] !== undefined) return resolvedMaterialOverrides[i];
				const own = instanceMaterialIndices?.[i];
				if (own !== undefined && own !== 0xffff && materials[own]) {
					resolvedMaterialOverrides[i] = own;
					return own;
				}
				const parent = parentIndices?.[i];
				const inherited = parent !== undefined && parent !== 0xffffffff && parent < instCount && parent !== i
					? resolveMaterialOverride(parent)
					: undefined;
				// Undefined cannot act as the cache sentinel, so only concrete inherited values are cached.
				if (inherited !== undefined) resolvedMaterialOverrides[i] = inherited;
				return inherited;
			};
			const resolveHierarchyDepth = (i: number): number => {
				if (depthResolved[i]) return hierarchyDepths[i];
				const parent = parentIndices?.[i];
				const depth = parent !== undefined && parent !== 0xffffffff && parent < instCount && parent !== i
					? Math.min(resolveHierarchyDepth(parent) + 1, 0xffff)
					: 0;
				hierarchyDepths[i] = depth;
				depthResolved[i] = 1;
				return depth;
			};

			for (let i = 0; i < instCount; i++) {
				const defIdx = defIndices[i];
				const meshIdx = defIndexToMeshIndex.get(defIdx);
				if (meshIdx === undefined) continue;

				const sourceWorld = resolveWorldMatrix(i);
				// Convert affine world transform to Three.js coordinate system
				const threeWorld = AXIS_TO_THREE.clone().multiply(sourceWorld).multiply(AXIS_FROM_THREE);

				let list = definitionOccurrencesMap.get(defIdx);
				if (!list) {
					list = [];
					definitionOccurrencesMap.set(defIdx, list);
				}
				list.push({ matrix: threeWorld, materialOverride: resolveMaterialOverride(i), hierarchyDepth: resolveHierarchyDepth(i) });
			}
		}

		// 3. Assemble final Groups with Matrices
		const finalGroups: PreparedRuntimeGeometryGroup[] = [...analyticalGroups];
		let totalTriangles = analyticalGroups.reduce((sum, group) => sum + group.indices.length / 3, 0);

		meshes.forEach((mesh, meshIdx) => {
			const defIdx = Array.from(defIndexToMeshIndex.entries()).find(([_, mIdx]) => mIdx === meshIdx)?.[0];
			if (defIdx === undefined) return;

			const occurrences = definitionOccurrencesMap.get(defIdx) || [];
			if (!occurrences.length) return;

			// Compute local bounds
			const localBox = new Box3();
			for (let i = 0; i < mesh.positions.length; i += 3) {
				localBox.expandByPoint(new Vector3(mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]));
			}
			const sphereCenter = localBox.getCenter(new Vector3());
			let sphereRadius = 0;
			for (let i = 0; i < mesh.positions.length; i += 3) {
				sphereRadius = Math.max(
					sphereRadius,
					Math.hypot(mesh.positions[i] - sphereCenter.x, mesh.positions[i + 1] - sphereCenter.y, mesh.positions[i + 2] - sphereCenter.z)
				);
			}

			(mesh.groups || []).forEach((group) => {
				const byEffectiveMaterial = new Map<number, DefinitionOccurrence[]>();
				for (const occurrence of occurrences) {
					const effectiveMaterial = group.explicitMaterialIndex
						?? occurrence.materialOverride
						?? group.inheritedMaterialIndex
						?? 0xffff;
					const bucket = byEffectiveMaterial.get(effectiveMaterial) || [];
					bucket.push(occurrence);
					byEffectiveMaterial.set(effectiveMaterial, bucket);
				}

				for (const [effectiveMaterialIndex, materialOccurrences] of byEffectiveMaterial) {
					const matrixBuffer = new Float32Array(materialOccurrences.length * 16);
					const materialWorldBox = new Box3();
					materialOccurrences.forEach(({ matrix }, index) => {
						matrix.toArray(matrixBuffer, index * 16);
						materialWorldBox.union(localBox.clone().applyMatrix4(matrix));
					});
					typedArrayBytes += matrixBuffer.byteLength;
					const material = effectiveMaterialIndex !== 0xffff ? materials[effectiveMaterialIndex] : undefined;
					const groupTriangles = group.indices.length / 3;
					totalTriangles += groupTriangles * materialOccurrences.length;
					finalGroups.push({
						...group,
						materialIndex: material ? effectiveMaterialIndex : undefined,
						materialId: material?.id,
						materialName: material?.name,
						baseColorRgba: material?.base_color_rgba,
						opacity: material?.opacity,
						colorSpace: material?.color_space,
						textureAsset: material?.texture?.asset,
						textureWidthM: material?.texture?.width_m,
						textureHeightM: material?.texture?.height_m,
						matrices: matrixBuffer,
						occurrenceHierarchyDepths: Uint16Array.from(materialOccurrences.map((occurrence) => occurrence.hierarchyDepth)),
						localBounds: {
							min: localBox.min.toArray() as [number, number, number],
							max: localBox.max.toArray() as [number, number, number],
							sphereCenter: sphereCenter.toArray() as [number, number, number],
							sphereRadius
						},
						worldBounds: {
							min: materialWorldBox.min.toArray() as [number, number, number],
							max: materialWorldBox.max.toArray() as [number, number, number]
						},
						baseY: materialWorldBox.min.y,
						topY: materialWorldBox.max.y
					});
				}
			});
		});

		const preparedRuntimeScene: PreparedRuntimeGeometryScene = {
			totalUnits: finalGroups.length,
			totalTriangles,
			totalVertices: meshes.reduce((acc, m) => acc + m.positions.length / 3, 0),
			groups: finalGroups,
			meshes
		};
		prepareSolidCoplanarScene(preparedRuntimeScene);

		return { preparedRuntimeScene, typedArrayBytes, uniqueGeometryBuffersCount };
	}

	private assertDevRuntimeInvariants(
		manifest: CleanPackageManifest,
		scene: PreparedRuntimeGeometryScene,
		bounds: Bounds3
	): void {
		// A & C. Check all mesh positions finite
		for (const mesh of scene.meshes) {
			for (let i = 0; i < mesh.positions.length; i++) {
				if (!Number.isFinite(mesh.positions[i])) {
					throw new Error(`[CleanPackage Invariant Violation] Non-finite mesh position found at index ${i}`);
				}
			}
		}

		// B, C, F & G. Check matrix elements, determinants, and non-zero collapse
		for (const group of scene.groups) {
			const mBuf = group.matrices;
			for (let i = 0; i < mBuf.length; i += 16) {
				const m = new Matrix4().fromArray(mBuf, i);
				for (let e = 0; e < 16; e++) {
					if (!Number.isFinite(m.elements[e])) {
						throw new Error(`[CleanPackage Invariant Violation] Non-finite matrix element at group matrix ${i / 16}`);
					}
				}
				const r3x3Norm = Math.hypot(
					m.elements[0], m.elements[1], m.elements[2],
					m.elements[4], m.elements[5], m.elements[6],
					m.elements[8], m.elements[9], m.elements[10]
				);
				if (r3x3Norm > 1e-4) {
					const det = m.determinant();
					if (Math.abs(det) < 1e-9) {
						throw new Error(`[CleanPackage Invariant Violation] Degenerate/collapsed instance matrix determinant (${det}) at matrix ${i / 16}`);
					}
				}
			}
		}

		// D. Decoded dimensions > epsilon (check if all 3 axes collapsed to 0)
		if (bounds.size.x < 1e-4 && bounds.size.y < 1e-4 && bounds.size.z < 1e-4) {
			throw new Error(`[CleanPackage Invariant Violation] Decoded model bounds collapsed below epsilon: ${JSON.stringify(bounds.size)}`);
		}

		// E. Decoded world bounds roughly match manifest bounds if manifest specifies bounds
		const manifestBounds = manifest.model?.bounds;
		if (manifestBounds && Array.isArray(manifestBounds.min) && Array.isArray(manifestBounds.max)) {
			const mSizeX = manifestBounds.max[0] - manifestBounds.min[0];
			const mSizeY = manifestBounds.max[1] - manifestBounds.min[1];
			const mSizeZ = manifestBounds.max[2] - manifestBounds.min[2];

			// In Three.js space: X -> X, Y -> Z, Z -> -Y
			const ratioX = bounds.size.x / Math.max(mSizeX, 1e-3);
			const ratioY = bounds.size.y / Math.max(mSizeZ, 1e-3); // Three.js Y is SketchUp Z
			const ratioZ = bounds.size.z / Math.max(mSizeY, 1e-3); // Three.js Z is SketchUp Y

			if (ratioX < 0.1 || ratioX > 10 || ratioY < 0.1 || ratioY > 10 || ratioZ < 0.1 || ratioZ > 10) {
				throw new Error(
					`[CleanPackage Invariant Violation] Decoded world bounds ratio absurd compared to manifest bounds. Ratios: X=${ratioX.toFixed(2)}, Y=${ratioY.toFixed(2)}, Z=${ratioZ.toFixed(2)}`
				);
			}
		}
	}
}

function resolveCleanPackageLimits(overrides: Partial<CleanPackageLimits> = {}): CleanPackageLimits {
	return {
		maxEntryCount: lowerPositiveLimit(overrides.maxEntryCount, DEFAULT_CLEAN_PACKAGE_LIMITS.maxEntryCount),
		maxEntryUncompressedBytes: lowerPositiveLimit(overrides.maxEntryUncompressedBytes, DEFAULT_CLEAN_PACKAGE_LIMITS.maxEntryUncompressedBytes),
		maxTotalUncompressedBytes: lowerPositiveLimit(overrides.maxTotalUncompressedBytes, DEFAULT_CLEAN_PACKAGE_LIMITS.maxTotalUncompressedBytes)
	};
}

function lowerPositiveLimit(value: number | undefined, hardLimit: number) {
	return Number.isSafeInteger(value) && value! > 0 ? Math.min(value!, hardLimit) : hardLimit;
}

type CompressedEntry = { name: string; chunks: Uint8Array[]; originalSize?: number };
type CapturedZipData = (error: Error | null, chunk: Uint8Array | null, final: boolean) => void;

/** Feed compressed bytes on demand so one inflater call cannot expand an entire ZIP member. */
export function createBoundedDeflateInputStream(chunks: readonly Uint8Array[]): ReadableStream<Uint8Array> {
	let chunkIndex = 0;
	let chunkOffset = 0;
	return new ReadableStream<Uint8Array>({
		pull(controller) {
			while (chunkIndex < chunks.length && chunkOffset >= chunks[chunkIndex].byteLength) {
				chunkIndex += 1;
				chunkOffset = 0;
			}
			if (chunkIndex >= chunks.length) {
				controller.close();
				return;
			}
			const chunk = chunks[chunkIndex];
			const end = Math.min(chunkOffset + CLEANPKG_DEFLATE_INPUT_CHUNK_BYTES, chunk.byteLength);
			controller.enqueue(chunk.subarray(chunkOffset, end));
			chunkOffset = end;
		}
	});
}

/** Retain raw DEFLATE bytes so a bounded native stream can enforce output budgets before retaining expansion. */
class UnzipDeflateCapture {
	static compression = 8;
	ondata!: CapturedZipData;
	push(chunk: Uint8Array, final: boolean) { this.ondata(null, chunk, final); }
}

/** Collect only payload entries, then stream DEFLATE output in bounded native chunks before retaining it. */
async function unzipCleanPackage(input: Uint8Array, limits: CleanPackageLimits): Promise<Record<string, Uint8Array>> {
	const entries: Record<string, Uint8Array> = Object.create(null);
	const compressedEntries: CompressedEntry[] = [];
	const unzip = new Unzip();
	let entryCount = 0;
	let declaredBytes = 0;
	let inflatedBytes = 0;
	let completedEntries = 0;
	let startedEntries = 0;
	let failure: Error | null = null;
	const fail = (message: string) => {
		if (!failure) failure = new Error(message);
		throw failure;
	};

	unzip.register(UnzipPassThrough);
	unzip.register(UnzipDeflateCapture);
	unzip.onfile = (file) => {
		if (failure) return;
		entryCount += 1;
		if (entryCount > limits.maxEntryCount) fail(`CleanPKG entry count exceeds the ${limits.maxEntryCount} entry limit.`);
		const cleanPath = file.name.replace(/\\/g, '/');
		if (cleanPath.includes('../') || cleanPath.startsWith('/') || /^[a-zA-Z]:/.test(cleanPath)) {
			fail(`CleanPKG path traversal is not permitted (${file.name}).`);
		}
		const retained = file.name === 'manifest.json' || file.name === 'buffers.bin' || cleanPath.startsWith('assets/');
		if (!retained) return;
		if (file.originalSize !== undefined) {
			if (file.originalSize > limits.maxEntryUncompressedBytes) {
				fail(`CleanPKG entry ${file.name} exceeds the ${limits.maxEntryUncompressedBytes} byte uncompressed entry limit.`);
			}
			declaredBytes += file.originalSize;
			if (!Number.isSafeInteger(declaredBytes) || declaredBytes > limits.maxTotalUncompressedBytes) {
				fail(`CleanPKG declared expanded output exceeds the ${limits.maxTotalUncompressedBytes} byte limit.`);
			}
		}
		startedEntries += 1;
		if (file.compression === 8) {
			const chunks: Uint8Array[] = [];
			file.ondata = (error, chunk, final) => {
				if (failure) return;
				if (error) { fail(`CleanPKG entry ${file.name} has invalid compressed data.`); return; }
				if (chunk?.byteLength) chunks.push(chunk);
				if (final) {
					compressedEntries.push({ name: file.name, chunks, originalSize: file.originalSize });
					completedEntries += 1;
				}
			};
		} else if (file.compression === 0) {
			const chunks: Uint8Array[] = [];
			let entryBytes = 0;
			file.ondata = (error, chunk, final) => {
				if (failure) return;
				if (error || !chunk) { fail(`CleanPKG entry ${file.name} could not be read.`); return; }
				entryBytes += chunk.byteLength;
				inflatedBytes += chunk.byteLength;
				if (entryBytes > limits.maxEntryUncompressedBytes) { fail(`CleanPKG entry ${file.name} exceeds the ${limits.maxEntryUncompressedBytes} byte uncompressed entry limit.`); return; }
				if (!Number.isSafeInteger(inflatedBytes) || inflatedBytes > limits.maxTotalUncompressedBytes) { fail(`CleanPKG expanded output exceeds the ${limits.maxTotalUncompressedBytes} byte limit.`); return; }
				if (chunk.byteLength) chunks.push(chunk);
				if (!final) return;
				if (file.originalSize !== undefined && entryBytes !== file.originalSize) { fail(`CleanPKG entry ${file.name} does not match its declared uncompressed size.`); return; }
				const output = new Uint8Array(entryBytes);
				let offset = 0;
				for (const part of chunks) { output.set(part, offset); offset += part.byteLength; }
				entries[file.name] = output;
				completedEntries += 1;
			};
		} else {
			fail(`CleanPKG entry ${file.name} uses unsupported compression.`);
			return;
		}
		try { file.start(); }
		catch { fail(`CleanPKG entry ${file.name} could not be started.`); }
	};

	try { unzip.push(input, true); }
	catch (cause) { throw failure ?? (cause instanceof Error ? cause : new Error(String(cause))); }
	if (failure) throw failure;
	if (completedEntries !== startedEntries) throw new Error('CleanPKG entry inflation did not complete synchronously.');
	for (const entry of compressedEntries) {
		const outputChunks: Uint8Array[] = [];
		let entryBytes = 0;
		try {
			if (typeof DecompressionStream === 'undefined' || typeof ReadableStream === 'undefined') throw new Error('Bounded DEFLATE streaming is unavailable.');
			const source = createBoundedDeflateInputStream(entry.chunks);
			const rawDeflate = new DecompressionStream('deflate-raw') as unknown as TransformStream<Uint8Array, Uint8Array>;
			const reader = source.pipeThrough(rawDeflate).getReader();
			try {
				while (true) {
					const { value, done } = await reader.read();
					if (done) break;
					entryBytes += value.byteLength;
					inflatedBytes += value.byteLength;
					if (entryBytes > limits.maxEntryUncompressedBytes) {
						await reader.cancel();
						throw new Error(`CleanPKG entry ${entry.name} exceeds the ${limits.maxEntryUncompressedBytes} byte uncompressed entry limit.`);
					}
					if (!Number.isSafeInteger(inflatedBytes) || inflatedBytes > limits.maxTotalUncompressedBytes) {
						await reader.cancel();
						throw new Error(`CleanPKG expanded output exceeds the ${limits.maxTotalUncompressedBytes} byte limit.`);
					}
					if (value.byteLength) outputChunks.push(value);
				}
			} finally {
				reader.releaseLock();
			}
		} catch (cause) {
			throw cause instanceof Error && /byte (uncompressed entry|limit)/i.test(cause.message)
				? cause
				: new Error(`CleanPKG entry ${entry.name} could not be inflated: ${cause instanceof Error ? cause.message : String(cause)}`);
		}
		if (entry.originalSize !== undefined && entryBytes !== entry.originalSize) {
			throw new Error(`CleanPKG entry ${entry.name} does not match its declared uncompressed size.`);
		}
		const output = new Uint8Array(entryBytes);
		let offset = 0;
		for (const part of outputChunks) { output.set(part, offset); offset += part.byteLength; }
		entries[entry.name] = output;
	}
	return entries;
}

export function isCleanPackageBuffer(buffer: ArrayBuffer | Uint8Array): boolean {
	const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 4));
	if (bytes.length < 4) return false;
	// Check ZIP magic header PK\x03\x04
	return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

type TypedArray = Int32Array | Uint16Array | Uint32Array | Float32Array | Float64Array;

function projectIndicesPoints(outerIndices: number[], holesIndices: number[][], points: Point3[], normal: Point3) {
	const axis = Math.abs(normal.x) >= Math.abs(normal.y) && Math.abs(normal.x) >= Math.abs(normal.z) ? 'x' : Math.abs(normal.y) >= Math.abs(normal.z) ? 'y' : 'z';
	const project = (point: Point3) => axis === 'x' ? new Vector2(point.z, point.y) : axis === 'y' ? new Vector2(point.x, point.z) : new Vector2(point.x, point.y);
	return {
		contour: outerIndices.map((idx) => project(points[idx])),
		holes: holesIndices.map((h) => h.map((idx) => project(points[idx])))
	};
}

function polygonNormalFromIndices(indices: number[], points: Point3[]): Point3 {
	const normal = { x: 0, y: 0, z: 0 };
	for (let index = 0; index < indices.length; index += 1) {
		const current = points[indices[index]];
		const next = points[indices[(index + 1) % indices.length]];
		normal.x += (current.y - next.y) * (current.z + next.z);
		normal.y += (current.z - next.z) * (current.x + next.x);
		normal.z += (current.x - next.x) * (current.y + next.y);
	}
	return normal;
}

function projectFacePoints(outer: Point3[], holes: Point3[][], normal: Point3) {
	const axis = Math.abs(normal.x) >= Math.abs(normal.y) && Math.abs(normal.x) >= Math.abs(normal.z) ? 'x' : Math.abs(normal.y) >= Math.abs(normal.z) ? 'y' : 'z';
	const project = (point: Point3) => axis === 'x' ? new Vector2(point.z, point.y) : axis === 'y' ? new Vector2(point.x, point.z) : new Vector2(point.x, point.y);
	return { contour: outer.map(project), holes: holes.map((hole) => hole.map(project)) };
}

function orientFaceTriangle(indices: number[], points: Point3[], normal: Point3): [number, number, number] {
	const [aIndex, bIndex, cIndex] = indices;
	const a = points[aIndex]; const b = points[bIndex]; const c = points[cIndex];
	const ab = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
	const ac = { x: c.x - a.x, y: c.y - a.y, z: c.z - a.z };
	const dot = (ab.y * ac.z - ab.z * ac.y) * normal.x + (ab.z * ac.x - ab.x * ac.z) * normal.y + (ab.x * ac.y - ab.y * ac.x) * normal.z;
	return dot < 0 ? [aIndex, cIndex, bIndex] : [aIndex, bIndex, cIndex];
}

function calculatePolygonArea(points: Point3[]): number {
	if (points.length < 3) return 0;
	let area = 0;
	for (let i = 0; i < points.length; i++) {
		const j = (i + 1) % points.length;
		area += points[i].x * points[j].y;
		area -= points[j].x * points[i].y;
	}
	return Math.abs(area) / 2;
}
