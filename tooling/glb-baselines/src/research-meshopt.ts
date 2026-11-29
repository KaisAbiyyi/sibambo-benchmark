import { readDocument, summarizeDocument } from './geometry';
import { DRACO_EXTENSION, GlbError, MESHOPT_EXTENSION, MAX_GLB_BYTES, type GlbSummary, type readGlb } from './glb';
import { GLTFPACK_PIN } from './meshopt-recipe';

type Json = Record<string, unknown>;
const object = (value: unknown): Json | undefined =>
	value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Json : undefined;
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const extension = (value: unknown) => object(object(object(value)?.extensions)?.[MESHOPT_EXTENSION]);
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value);
const componentBytes: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const vectorSize: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

function requireProfile(condition: unknown, reason: string): asserts condition {
	if (!condition) throw new GlbError('research-meshopt-profile', reason);
}

/** Inspect the bytes the decoder actually consumes, including the glTF fallback-buffer layout. */
export async function validateResearchMeshopt(bytes: Uint8Array, layout: ReturnType<typeof readGlb>, parent: GlbSummary) {
	const { json, bin, summary } = layout;
	requireProfile(summary.generator === `gltfpack ${GLTFPACK_PIN.version}`, 'Output generator does not identify pinned gltfpack 1.2.');
	requireProfile(summary.extensionsUsed.includes(MESHOPT_EXTENSION) && summary.extensionsRequired.includes(MESHOPT_EXTENSION),
		'Output must use and require EXT_meshopt_compression.');
	requireProfile(!summary.extensionsUsed.includes(DRACO_EXTENSION) && bin, 'Output must contain a Meshopt BIN payload with no Draco.');
	requireProfile(JSON.stringify([...parent.imageSha256].sort()) === JSON.stringify([...summary.imageSha256].sort()),
		'Embedded image hashes differ from the Standard GLB.');

	const buffers = list(json.buffers);
	const views = list(json.bufferViews);
	const accessors = list(json.accessors);
	const compressed = new Set<number>();
	const sourceBytes = object(buffers[0])?.byteLength;
	for (const image of list(json.images)) {
		const viewIndex = object(image)?.bufferView;
		requireProfile(integer(viewIndex) && object(views[viewIndex])?.buffer === 0 && !extension(views[viewIndex]),
			'Embedded images must use uncompressed BIN views.');
	}
	let encodedBytes = 0;
	let decodedBytes = 0;
	for (const [index, entry] of views.entries()) {
		const view = object(entry)!; // readGlb already validates the enclosing bufferView.
		const codec = extension(view);
		if (!codec) {
			requireProfile(view.buffer === 0, `Raw bufferView ${index} must reference the embedded BIN.`);
			continue;
		}
		const { mode, byteStride: stride, count, byteLength: size } = codec;
		const offset = codec.byteOffset ?? 0;
		const filter = codec.filter ?? 'NONE';
		requireProfile(codec.buffer === 0 && integer(sourceBytes) && integer(offset) && offset >= 0 &&
			integer(size) && size > 0 && offset <= sourceBytes - size, `Invalid encoded range in bufferView ${index}.`);
		requireProfile(view.buffer !== 0 && extension(buffers[view.buffer as number])?.fallback === true,
			`bufferView ${index} must use a URI-less placeholder for its decoded storage.`);
		requireProfile(integer(count) && count > 0 && integer(stride) && stride > 0 && count * stride === view.byteLength &&
			(view.byteStride === undefined || view.byteStride === stride), `Invalid decoded extent in bufferView ${index}.`);
		if (mode === 'ATTRIBUTES') {
			requireProfile(stride % 4 === 0 && stride <= 256 &&
				(filter === 'NONE' || filter === 'EXPONENTIAL' ||
					(filter === 'OCTAHEDRAL' && (stride === 4 || stride === 8)) || (filter === 'QUATERNION' && stride === 8)),
				`Unsupported attribute encoding in bufferView ${index}.`);
		} else {
			requireProfile((mode === 'TRIANGLES' || mode === 'INDICES') && (stride === 2 || stride === 4) &&
				(mode !== 'TRIANGLES' || count % 3 === 0) && filter === 'NONE', `Unsupported index encoding in bufferView ${index}.`);
		}
		encodedBytes += size;
		decodedBytes += count * stride;
		requireProfile(decodedBytes <= MAX_GLB_BYTES, 'Decoded Meshopt views exceed the 2 GiB GLB limit.');
		compressed.add(index);
	}

	function checkAccessor(index: unknown, semantic: string) {
		const accessor = integer(index) ? object(accessors[index]) : undefined;
		requireProfile(accessor && integer(accessor.bufferView) && compressed.has(accessor.bufferView) && accessor.sparse === undefined,
			`Mesh accessor ${semantic} must reference a compressed view.`);
		const view = object(views[accessor.bufferView])!;
		const codec = extension(view)!;
		const mode = codec.mode;
		requireProfile(semantic === 'indices' ? mode !== 'ATTRIBUTES' : mode === 'ATTRIBUTES',
			`Mesh accessor ${semantic} uses the wrong encoded mode.`);
		const size = typeof accessor.type === 'string' && Object.hasOwn(vectorSize, accessor.type) ? vectorSize[accessor.type] : 0;
		const component = integer(accessor.componentType) ? componentBytes[accessor.componentType] : undefined;
		const offset = accessor.byteOffset ?? 0;
		const stride = codec.byteStride as number; // Validated while checking this codec descriptor.
		const count = accessor.count;
		requireProfile(size && component && integer(offset) && offset >= 0 && offset % component === 0 &&
			integer(count) && count > 0 && size * component <= stride &&
			(count - 1) * stride + size * component + offset <= (view.byteLength as number),
			`Mesh accessor ${semantic} reads outside its decoded layout.`);
		if (semantic === 'indices') {
			requireProfile(size === 1 && (accessor.componentType === 5123 || accessor.componentType === 5125) &&
				component === stride && accessor.normalized !== true, 'Mesh index accessor must be an unsigned scalar of the encoded stride.');
		}
		if (semantic === 'POSITION' || semantic.startsWith('TEXCOORD_')) {
			requireProfile(accessor.componentType === 5126 && accessor.normalized !== true, `Mesh accessor ${semantic} must store FLOAT values.`);
		}
	}

	requireProfile(compressed.size && summary.counts.primitives, 'Output contains no compressed mesh primitives.');
	for (const mesh of list(json.meshes)) {
		for (const entry of list(object(mesh)?.primitives)) {
			const primitive = object(entry);
			const attributes = object(primitive?.attributes);
			requireProfile(attributes && attributes.POSITION !== undefined, 'Mesh primitive is missing POSITION.');
			for (const [name, accessor] of Object.entries(attributes)) checkAccessor(accessor, name);
			for (const target of list(primitive?.targets)) {
				for (const [name, accessor] of Object.entries(object(target) ?? {})) checkAccessor(accessor, name);
			}
			if (primitive?.indices !== undefined) checkAccessor(primitive.indices, 'indices');
		}
	}

	// The pinned EXT decoder decodes every compressed view in preread. There is no raw mesh buffer to fall back to.
	const document = await readDocument(bytes);
	for (const mesh of document.getRoot().listMeshes()) {
		for (const primitive of mesh.listPrimitives()) {
			const position = primitive.getAttribute('POSITION');
			requireProfile(position && position.getElementSize() === 3 && position.getCount() > 0, 'Decoded POSITION is invalid.');
			const vertices = position.getCount();
			const attributes = [...primitive.listAttributes(), ...primitive.listTargets().flatMap((target) => target.listAttributes())];
			for (const attribute of attributes) {
				const values = attribute.getArray();
				requireProfile(attribute.getCount() === vertices && values && values.every(Number.isFinite), 'Decoded vertex attributes are invalid.');
			}
			const indices = primitive.getIndices();
			if (indices) {
				const values = indices.getArray();
				requireProfile(indices.getElementSize() === 1 && values && values.length > 0 &&
					values.every((value) => Number.isInteger(value) && value >= 0 && value < vertices), 'Decoded triangle indices are out of range.');
			}
		}
	}
	const geometry = summarizeDocument(document);
	requireProfile(geometry.positions.every(Number.isFinite), 'Decoded world-space positions are non-finite.');
	return { geometry, payload: { compressedViews: compressed.size, encodedBytes, decodedBytes } };
}
