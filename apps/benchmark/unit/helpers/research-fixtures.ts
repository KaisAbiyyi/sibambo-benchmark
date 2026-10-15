/** Synthetic research admission fixtures. These are adapter test data, not exporter captures. */
import { strToU8, zipSync } from 'fflate';
import type { EngineId, EngineFormat, ResearchProvenance } from '../../src/lib/research/types';
import { sha256 } from '@sibambo/provenance';

export const HISTORICAL_PRODUCERS = {
	e1: 'abdc70bbfd176c481be4a6a3e71f4a9944d4faee',
	e2: '657d8671a66a78d643935d891e5c8b07154b8948',
	e3: 'd245b6873a992c87f7647c6b816c13e6ab7815e0'
} as const;
export const CURRENT_EVOLUTION_SOURCE_TREE_SHA256 = 'a8e93d2ced6212df96806b49e649e87fe383eef08a2a91c88cb8951d3532b47d';

export const RESEARCH_FIXTURE_LABEL = 'SYNTHETIC ADAPTER FIXTURE — NOT AN EXPORTER CAPTURE';
const FIXTURE_TEXTURE_PATH = 'assets/tex-fixture.png';
const FIXTURE_TEXTURE_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function fixtureTextureBytes() {
	const binary = atob(FIXTURE_TEXTURE_BASE64);
	return Uint8Array.from(binary, (value) => value.charCodeAt(0));
}

function evolutionMaterial() {
	return {
		id: 'material:fixture', name: 'Fixture alpha texture', display_name: 'Fixture alpha texture',
		color: { r: 12, g: 34, b: 56, a: 128, hex: '#0C2238' }, opacity: 0.5,
		texture: { asset_id: FIXTURE_TEXTURE_PATH, filename: 'tex-fixture.png', width_m: 1, height_m: 1 }
	};
}

function evolutionJsonAsset() {
	const bytes = fixtureTextureBytes();
	return { id: FIXTURE_TEXTURE_PATH, path: FIXTURE_TEXTURE_PATH, media_type: 'image/png', byte_length: bytes.byteLength, sha256: 'synthetic-fixture-not-cryptographic', data_base64: FIXTURE_TEXTURE_BASE64 };
}

export function canonicalV3Fixture() {
	return {
		format: { name: 'BOM Engine Canonical', version: '3.0.0', schema: 'canonical-v3' },
		tags: [{ id: 'tag:0', name: 'Untagged', visible: true }], materials: [{ id: 'material:0', name: 'Synthetic blue', color: { hex: '#3377cc' }, opacity: 1 }],
		transforms: [[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]],
		meshes: [{ id: 'mesh:triangle', definition_id: 'definition:panel', positions_m: [0, 0, 0, 2, 0, 0, 0, 0, 2], faces: [{ id: 'face:triangle', outer: [0, 1, 2], holes: [], triangles: [0, 1, 2], front_material_id: 'material:0', back_material_id: null, tag_id: 'tag:0', normal: [0, -1, 0], area_m2: 2, surface_hint: 'wall' }] }],
		definitions: [
			{ id: 'definition:root', kind: 'root', name: 'Root', mesh_id: null, node_ids: ['triangle-node'] },
			{ id: 'definition:panel', kind: 'component_definition', name: 'Synthetic triangle', mesh_id: 'mesh:triangle', node_ids: [] }
		],
		nodes: [
			{ id: 'root-node', kind: 'root', name: 'Root', transform_id: 0, definition_id: 'definition:root' },
			{ id: 'triangle-node', kind: 'component_instance', name: 'Synthetic triangle', transform_id: 0, owner_definition_id: 'definition:root', definition_id: 'definition:panel' }
		]
	};
}

function evolutionMetadata(engine: 'e1' | 'e2' | 'e3', profile: 'visual' | 'research' | 'exact') {
	return {
		contract: 'sibambo-evolution-fidelity-v1', engine, profile,
		source_tree_sha256: CURRENT_EVOLUTION_SOURCE_TREE_SHA256,
		historical_baseline_sha: HISTORICAL_PRODUCERS[engine]
	};
}

function evolutionScene() {
	return {
		id: 'scene:fixture', name: 'Fixture scene', is_active_at_export: true, use_camera: true,
		camera: { projection: 'perspective', eye_m: [3, -4, 2], target_m: [0, 0, 0], up: [0, 0, 1] },
		visibility: { visible_tag_ids: [], hidden_tag_ids: [], visible_node_overrides: [], hidden_node_overrides: [] },
		section_state: { active_clip_plane_indices: [0], section_cuts_displayed: true, section_planes_displayed: true },
		visibility_signature: 'fixture-scene'
	};
}

export function evolutionCanonicalFixture(profile: 'visual' | 'research' | 'exact' = 'research') {
	const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
	return {
		format: { name: 'BOM Engine Canonical', version: '3.1.0', schema: 'evolution-test' },
			evolution: evolutionMetadata('e2', profile), tags: [], materials: [evolutionMaterial()], transforms: [identity],
			meshes: [{ id: 'mesh:panel', definition_id: 'definition:panel', positions_m: [0, 0, 0, 1, 0, 0, 0, 1, 0], faces: [{ id: 'face:panel', outer: [0, 1, 2], holes: [], triangles: [0, 1, 2], area_m2: 0.5, surface_hint: 'wall', front_material_id: 'material:fixture', front_appearance_required: true, back_appearance_required: false, uv: {} }], edges: [] }],
		definitions: [
			{ id: 'definition:root', kind: 'root', name: 'Root', mesh_id: null, node_ids: ['node:a'] },
			{ id: 'definition:panel', kind: 'component_definition', name: 'Panel', mesh_id: 'mesh:panel', node_ids: [] }
		],
		nodes: [
			{ id: 'node:root', kind: 'root', name: 'Root', definition_id: 'definition:root', transform_id: 0 },
			{ id: 'node:a', kind: 'component_instance', name: 'A', definition_id: 'definition:panel', owner_definition_id: 'definition:root', transform_id: 0, visible: true, semantic: {} }
		],
		scenes: [evolutionScene()],
		clip_planes: [{ index: 0, stable_id: 'clip:0', source_persistent_id: '900', origin_m: [0, 0, 0.25], normal: [0, 0, 1], plane_constant: -0.25, keep_side: 1, flags: 0 }],
			assets: [evolutionJsonAsset()]
		};
}

export function evolutionE1Fixture(profile: 'visual' | 'research' | 'exact' = 'exact') {
	return {
		schema_version: '2.2', format: 'sibambo-evolution-e1', profile,
			evolution: evolutionMetadata('e1', profile), materials: [evolutionMaterial()], tags: [], assets: [evolutionJsonAsset()], scenes: [evolutionScene()],
		clip_planes: [{ index: 0, stable_id: 'clip:0', source_persistent_id: '900', origin_m: [0, 0, 0.25], normal: [0, 0, 1], plane_constant: -0.25, keep_side: 1, flags: 0 }],
		entities: [{ id: 'node:a', type: 'ComponentInstance', source_node_id: 'node:a', source_definition_id: 'definition:panel', instance_path: 'node:root/node:a', children: [{
			id: 'node:root/node:a:face:panel', type: 'Face', source_face_id: 'face:panel', source_definition_id: 'definition:panel', instance_path: 'node:root/node:a',
			vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], holes: [], triangles: [[[0, 0, 0], [1, 0, 0], [0, 1, 0]]], uv: {}, normal: [0, 0, 1], area_m2: 0.5,
				front_material_id: 'material:fixture', front_appearance_required: true, back_appearance_required: false, hidden: false, semantic: {}, mirrored: false
		}] }]
	};
}

export function evolutionE3Fixture(profile: 'visual' | 'research' | 'exact' = 'visual') {
	type SectionType = 'float64' | 'uint32';
	const sections: Array<[number, number, number, number, SectionType]> = [];
	const chunks: Uint8Array[] = [];
	let byteLength = 0;
	const add = (values: number[], type: SectionType, components: number) => {
		const width = type === 'float64' ? 8 : 4;
		const padding = (width - (byteLength % width)) % width;
		if (padding) { chunks.push(new Uint8Array(padding)); byteLength += padding; }
		const bytes = new Uint8Array(values.length * width);
		const view = new DataView(bytes.buffer);
		values.forEach((value, index) => type === 'float64' ? view.setFloat64(index * 8, value, true) : view.setUint32(index * 4, value, true));
		const section = sections.length;
		sections.push([byteLength, bytes.byteLength, values.length / components, components, type]);
		chunks.push(bytes); byteLength += bytes.byteLength;
		return { section, component_type: type, components };
	};
	const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
		const meshBinary = {
		positions: add([0, 0, 0, 1, 0, 0, 0, 1, 0], 'float64', 3),
		outer_indices: add([0, 1, 2], 'uint32', 1),
		outer_offsets: add([0, 3], 'uint32', 1),
		hole_indices: add([], 'uint32', 1),
		hole_offsets: add([0], 'uint32', 1),
		face_hole_offsets: add([0, 0], 'uint32', 1),
		triangles: add([0, 1, 2], 'uint32', 3),
		triangle_offsets: add([0, 3], 'uint32', 1),
		normals: add([0, 0, 1], 'float64', 3),
		areas: add([0.5], 'float64', 1),
			front_material_indices: add([0], 'uint32', 1),
		back_material_indices: add([0xffff_ffff], 'uint32', 1),
		front_uv_values: add([], 'float64', 2),
		front_uv_offsets: add([0, 0], 'uint32', 1),
		back_uv_values: add([], 'float64', 2),
		back_uv_offsets: add([0, 0], 'uint32', 1),
		edge_vertices: add([], 'uint32', 2)
	};
	const instanceTransforms = add([...identity, ...identity], 'float64', 16);
	const instanceDefinitions = add([0, 1], 'uint32', 1);
	const instanceMaterials = add([0xffff_ffff, 0xffff_ffff], 'uint32', 1);
	const instanceParents = add([0xffff_ffff, 0xffff_ffff], 'uint32', 1);
	const buffer = new Uint8Array(byteLength);
	let cursor = 0;
	for (const chunk of chunks) { buffer.set(chunk, cursor); cursor += chunk.byteLength; }
		const textureBytes = fixtureTextureBytes();
		const manifest = {
			format: { identifier: 'bom_engine_clean_package', version: '1.1.0' },
			evolution: evolutionMetadata('e3', profile), units: {}, coordinate_system: {}, metadata: {}, tags: [],
			materials: [{ ...evolutionMaterial(), texture: { asset: FIXTURE_TEXTURE_PATH, width_m: 1, height_m: 1 } }],
		definitions: [
			{ id: 'definition:root', kind: 'root', name: 'Root', mesh_id: null, node_ids: ['node:a'], mesh_index: null },
			{ id: 'definition:panel', kind: 'component_definition', name: 'Panel', mesh_id: 'mesh:panel', node_ids: [], mesh_index: 0 }
		],
		meshes: [{ id: 'mesh:panel', definition_id: 'definition:panel', source_mesh_index: 0, face_metadata: [{
			id: 'face:panel', source_identity: { persistent_id: '101' }, hidden: false, semantic: {}, front_appearance_required: true, back_appearance_required: false,
			front_uv_loop_lengths: [], back_uv_loop_lengths: [], surface_hint: 'wall'
		}], edge_metadata: [], binary: meshBinary }],
		instances_v1_1: {
			metadata: [
				{ id: 'node:root', kind: 'root', name: 'Root', owner_definition_id: null },
				{ id: 'node:a', kind: 'component_instance', name: 'A', owner_definition_id: 'definition:root', visible: true, semantic: {} }
			],
			count: 2, transforms: instanceTransforms, definition_indices: instanceDefinitions, material_indices: instanceMaterials, parent_indices: instanceParents
		},
		scenes: [evolutionScene()],
		clip_planes: [{ index: 0, stable_id: 'clip:0', source_persistent_id: '900', origin_m: [0, 0, 0.25], normal: [0, 0, 1], plane_constant: -0.25, keep_side: 1, flags: 0 }],
			scene_fidelity_manifest: { scene_count: 1, clip_plane_count: 1 },
			assets: [{ id: FIXTURE_TEXTURE_PATH, path: FIXTURE_TEXTURE_PATH, media_type: 'image/png', byte_length: textureBytes.byteLength, sha256: 'synthetic-fixture-not-cryptographic' }],
			buffers: { uri: 'buffers.bin', byte_length: buffer.byteLength, padding_bytes: 0, endianness: 'little', section_descriptor_fields: ['byte_offset', 'byte_length', 'count', 'component_count', 'component_type'], sections }
		};
		return zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)), 'buffers.bin': buffer, [FIXTURE_TEXTURE_PATH]: textureBytes });
}

function cleanPackageTriangle() {
	const bin = new Uint8Array(178);
	new Float32Array(bin.buffer, 0, 9).set([0, 0, 0, 2, 0, 0, 0, 0, 2]);
	new Uint16Array(bin.buffer, 36, 3).set([0, 1, 2]);
	new Uint32Array(bin.buffer, 44, 2).set([0, 3]);
	new Uint32Array(bin.buffer, 52, 2).set([0, 1]);
	new Uint16Array(bin.buffer, 60, 1).set([0xffff]);
	new Uint16Array(bin.buffer, 64, 1).set([0xffff]);
	new Uint16Array(bin.buffer, 68, 1).set([0xffff]);
	new Uint16Array(bin.buffer, 72, 1).set([0]);
	new Float64Array(bin.buffer, 80, 12).set([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
	new Uint16Array(bin.buffer, 176, 1).set([0]);
	const sections = [[0, 36, 3, 3, 'float32'], [36, 6, 3, 1, 'uint16'], [44, 8, 2, 1, 'uint32'], [52, 8, 2, 1, 'uint32'], [60, 2, 1, 1, 'uint16'], [64, 2, 1, 1, 'uint16'], [68, 2, 1, 1, 'uint16'], [72, 2, 1, 1, 'uint16'], [80, 96, 1, 12, 'float64'], [176, 2, 1, 1, 'uint16']] as const;
	const binary = { surface_count: 1, positions: { section: 0, component_type: 'float32' }, loop_vertex_indices: { section: 1, component_type: 'uint16' }, loop_offsets: { section: 2, component_type: 'uint32' }, polygon_loop_offsets: { section: 3, component_type: 'uint32' }, front_material_indices: { section: 4, component_type: 'uint16' }, back_material_indices: { section: 5, component_type: 'uint16' }, inherited_material_indices: { section: 6, component_type: 'uint16' }, surface_flags: { section: 7, component_type: 'uint16' } };
	const manifest = { format: { identifier: 'bom_engine_clean_package', version: '1.0.0' }, units: 'm', definitions: [{ id: 'triangle', geometry: { surface_metadata: [{ id: 'synthetic-triangle', type: 'wall' }], binary } }], instances: [{ id: 'triangle-instance' }], binary_tables: { instances: { count: 1, transforms: { section: 8, component_type: 'float64' }, definition_indices: { section: 9, component_type: 'uint16' } } }, buffers: { uri: 'buffers.bin', byte_length: bin.byteLength, sections } };
	return zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)), 'buffers.bin': bin });
}

export function bytesFor(engine: EngineId, variant: 'normal' | 'legacyBomc' | 'truncatedBomc' | 'spoofZip' = 'normal'): Uint8Array {
	if (engine === 'e1') return strToU8(JSON.stringify({ export_level: 'standard', schema_version: '2.0', entities: [{ id: 'synthetic-face', name: 'Synthetic triangle', type: 'Face', surface_type: 'wall', area_m2: 2, vertices: [{ position: { x: 0, y: 0, z: 0 } }, { position: { x: 2, y: 0, z: 0 } }, { position: { x: 0, y: 0, z: 2 } }] }] }));
	if (engine === 'e2') return strToU8(JSON.stringify(canonicalV3Fixture()));
	if (engine === 'e3') return cleanPackageTriangle();
	if (variant === 'spoofZip') return zipSync({ 'notes.txt': strToU8('a ZIP is not necessarily CleanPKG') });
	const bytes = new Uint8Array(variant === 'truncatedBomc' ? 12 : 32);
	bytes.set([0x42, 0x4f, 0x4d, 0x43, 0x0d, 0x0a, 0x1a, 0x0a]);
	const view = new DataView(bytes.buffer);
	view.setUint16(8, 1, true); view.setUint16(10, variant === 'legacyBomc' ? 1 : 2, true);
	if (variant === 'normal') { view.setUint32(12, 0x01020304, true); view.setUint32(20, 0, true); view.setBigUint64(24, 32n, true); }
	return bytes;
}

export async function provenanceFor(engine: EngineId, bytes: Uint8Array, overrides: Partial<ResearchProvenance> = {}): Promise<ResearchProvenance> {
	const formats: Record<EngineId, EngineFormat> = { e1: 'tiered-json', e2: 'canonical-v3', e3: 'cleanpkg', e4: 'bomc-1.2' };
	const profiles: Record<EngineId, string> = { e1: 'standard', e2: 'canonical', e3: 'cleanpkg', e4: 'research' };
	const producer = engine === 'e4'
		? { label: RESEARCH_FIXTURE_LABEL, sourceTreeSha256: 'a5816c9daf958e40865917b234beb95cbafa37c0c035cb47f19bebd39cd9f0eb' }
		: { label: RESEARCH_FIXTURE_LABEL, commitSha: HISTORICAL_PRODUCERS[engine] };
	return {
		schema: 'sibambo-research-provenance-v1', engine,
		artifact: { sha256: await sha256(Uint8Array.from(bytes).buffer), bytes: bytes.byteLength, format: formats[engine], profile: profiles[engine] },
		producer, model: { id: 'synthetic-adapter-fixture' },
		capture: { id: `synthetic-${engine}`, exportedAt: '2026-09-26T00:00:00Z', evidence: RESEARCH_FIXTURE_LABEL, method: 'operator-attested' },
		...overrides
	};
}

export function browserE4Fixture() {
	// A minimal graph with one triangle, serialized as a BOMC 1.2-shaped adapter input.
	// It exercises route admission/render plumbing only and is not a producer output.
	return bytesFor('e4');
}
