export type CleanPackageComponentType = 'int32' | 'uint16' | 'uint32' | 'float32' | 'float64';

export type CleanPackageSectionDescriptor = [
	byteOffset: number,
	byteLength: number,
	elementCount: number,
	componentsPerElement: number,
	componentType: CleanPackageComponentType
];

export type CleanPackageBufferMetadata = {
	uri: string;
	byte_length: number;
	padding_bytes?: number;
	endianness?: 'little' | 'big';
	section_descriptor_fields?: string[];
	sections: CleanPackageSectionDescriptor[];
};

export type CleanPackageMaterialTexture = {
	asset: string;
	width_m?: number;
	height_m?: number;
};

export type CleanPackageMaterial = {
	id: string;
	name?: string;
	base_color_rgba?: [number, number, number, number];
	opacity?: number;
	color_space?: string;
	texture?: CleanPackageMaterialTexture | null;
};

// Compatibility facade. Renderer-neutral appearance metadata is part of contracts.
export type { CleanMaterialRuntime } from '@sibambo/contracts';

export type CleanPackageSurfaceMeta = {
	id: string;
	type?: string;
	source_count?: number;
	orientation?: {
		kind?: string;
		azimuth_deg?: number;
	};
	classification?: {
		method?: string;
	};
};

export type CleanPackagePositionsHeader = {
	section: number;
	origin?: [number, number, number];
	scale?: number;
	component_type: CleanPackageComponentType;
};

export type CleanPackageSectionRef = {
	section: number;
	component_type: CleanPackageComponentType;
};

export type CleanPackageUvSectionRef = CleanPackageSectionRef & {
	max_error?: number;
};

export type CleanPackageBinaryGeometry = {
	surface_count: number;
	positions?: CleanPackagePositionsHeader;
	loop_vertex_indices?: CleanPackageSectionRef;
	loop_offsets?: CleanPackageSectionRef;
	polygon_loop_offsets?: CleanPackageSectionRef;
	front_material_indices?: CleanPackageSectionRef;
	back_material_indices?: CleanPackageSectionRef;
	inherited_material_indices?: CleanPackageSectionRef;
	surface_flags?: CleanPackageSectionRef;
	normals?: CleanPackageSectionRef;
	areas?: CleanPackageSectionRef;
	uvs?: CleanPackageUvSectionRef;
	front_uv_offsets?: CleanPackageSectionRef;
	front_uv_indices?: CleanPackageSectionRef;
	back_uv_offsets?: CleanPackageSectionRef;
	back_uv_indices?: CleanPackageSectionRef;
	default_surface_type?: string | null;
	definition_indices?: CleanPackageSectionRef;
	edges?: CleanPackageSectionRef;
};

export type CleanPackageDefinition = {
	id: string;
	kind?: 'component' | 'group' | string;
	retention?: string;
	geometry?: {
		coordinate_space?: string;
		source_count?: number;
		edge_source_count?: number;
		surface_metadata?: Record<string, unknown>[];
		binary?: CleanPackageBinaryGeometry;
	};
};

export type CleanPackageInstanceMeta = {
	id: string;
	name?: string;
	category?: string;
	retention?: string;
	transform_kind?: string;
	normal_transform?: string;
};

export type CleanPackageBinaryInstances = {
	count: number;
	transforms?: CleanPackageSectionRef;
	definition_indices?: CleanPackageSectionRef;
	material_indices?: CleanPackageSectionRef;
	parent_indices?: CleanPackageSectionRef;
};

export type CleanPackageManifest = {
	format: {
		identifier: string;
		version: string;
		logical_identifier?: string;
		logical_version?: string;
	};
	units?: string;
	coordinate_system?: {
		handedness?: string;
		up_axis?: string;
		true_north_xy?: [number, number];
		instance_transform_space?: string;
	};
	model?: {
		bounds?: {
			min: [number, number, number];
			max: [number, number, number];
		};
	};
	materials?: CleanPackageMaterial[];
	surfaces?: CleanPackageSurfaceMeta[];
	definitions?: CleanPackageDefinition[];
	instances?: CleanPackageInstanceMeta[];
	binary_tables?: {
		root_surfaces?: CleanPackageBinaryGeometry;
		instances?: CleanPackageBinaryInstances;
		fallback_geometry?: CleanPackageBinaryGeometry;
		visual_edges?: CleanPackageBinaryGeometry;
	};
	buffers: CleanPackageBufferMetadata;
	diagnostics?: Record<string, unknown>;
};
