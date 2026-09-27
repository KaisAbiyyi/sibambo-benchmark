export type BomVector = { x: number; y: number; z: number };
export type BomMaterial = {
	id?: string;
	name?: string;
	color?: { hex?: string };
	texture?: { filename?: string; source_path?: string };
	reflectance?: number;
	opacity?: number;
};
export type BomEntity = {
	id?: string;
	name?: string;
	definition_name?: string;
	type?: string;
	children?: BomEntity[];
	vertices?: Array<{ position: BomVector }>;
	holes?: BomVector[][];
	material_front?: BomMaterial | null;
	mat_color?: string | null;
	surface_type?: string;
	area_m2?: number;
	layer?: string;
};
export type BomModelJson = {
	schema_version?: string;
	export_level?: string;
	exported_at?: string;
	entities?: BomEntity[];
	materials?: BomMaterial[];
	metadata?: Record<string, unknown>;
	geometry_format?: string;
};
