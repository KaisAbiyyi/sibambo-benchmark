import { GLTFPACK_PIN, RESEARCH_MESHOPT_ID, RESEARCH_MESHOPT_RECIPE } from './meshopt-recipe';

// Browser-safe contract: keep runtime hashing and GLB IO outside this validator.
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const DRACO_EXTENSION = 'KHR_draco_mesh_compression';
const MESHOPT_EXTENSION = 'EXT_meshopt_compression';

export const MANIFEST_SCHEMA = 'sibambo-glb-baselines-manifest-v1';
export const CONDITION_IDS = ['glb-standard', 'glb-meshopt', 'glb-draco', 'bomc-exact', 'bomc-visual'] as const;
export type ConditionId = (typeof CONDITION_IDS)[number];
export const XKT_RECIPE_ID = 'xkt-1.3.2-tex4';
export const GATE_IDS = ['size', 'decodedGeometry', 'loading', 'rendering', 'analyticalPreservation', 'architectReview'] as const;
export type GateId = (typeof GATE_IDS)[number];
export type Status = 'PASS' | 'FAIL' | 'NOT_RUN';
export const MIN_TRIALS_PER_MODE = 5;

export type Artifact = { fileName: string; sha256: string; bytes: number };
export type Trial = { mode: 'cold' | 'warm'; order: number; firstMeaningfulFrameMs: number; fullyReadyMs: number; [extra: string]: unknown };
export type Gate = { status: Status; reason: string | null; trials?: Trial[]; measurements?: Record<string, number | boolean | string | null> };
export type Condition = {
	status: Status; reason: string | null; format: 'glb' | 'bomc-1.2' | 'xkt'; profile: 'standard' | 'exact' | 'visual' | 'xkt';
	artifact: Artifact | null; sourceSha256: string | null;
	producer: { name: string; version: string; recipeId: string | null; options: Record<string, unknown> | null; environment: Record<string, unknown> | null } | null;
	lineage: { parentCondition: 'glb-standard'; parentSha256: string } | null;
	compression: { recipeId: string; tool: string; version: string; command: string; args: string[]; effectiveOperations: string[]; extensionsObserved: string[] } | null;
	texture: { processing: 'none' | 'recompressed' | 'resized' | 'other'; note: string | null } | null;
	gates: Record<GateId, Gate>;
};
export type Family = {
	familyId: string; modelLabel: string;
	permission: { status: 'public-synthetic' | 'owner-permitted' | 'private-not-shared' | 'NOT_RUN'; note: string | null };
	source: { status: Status; reason: string | null; skp: { fileName: string; sha256: string; bytes: number; sketchupVersion: string } | null };
	scene: { status: Status; reason: string | null; sceneId: string | null; camera: { position: number[]; target: number[]; fovDegrees: number | null } | null; viewport: { width: number; height: number; devicePixelRatio: number } | null; lighting: string | null };
	conditions: Record<ConditionId, Condition>;
	externalComparators?: {
		xkt?: Condition;
		sketchupWeb?: { status: Status; reason: string | null; trials: Trial[] };
	};
};
export type ExportRecipe = { exporter: string; version: string; options: Record<string, unknown> };
export type ConversionRecipe = { tool: string; version: string; command: 'meshopt' | 'draco' | 'copy'; args: string[]; effectiveOperations: string[] };
export type Manifest = {
	schema: typeof MANIFEST_SCHEMA;
	corpus: { id: string; title: string; createdAt: string; provisional: true; note: string };
	exportRecipes: Record<string, ExportRecipe>;
	conversionRecipes: Record<string, ConversionRecipe>;
	families: Family[];
};
export type ValidationError = { path: string; message: string };
export type ValidationResult = { ok: true; manifest: Manifest; errors: [] } | { ok: false; manifest?: undefined; errors: ValidationError[] };

type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => value !== null && typeof value === 'object' && !Array.isArray(value);
const canonical = (value: unknown): string => JSON.stringify(value, (_key, item) => isRecord(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
const STATUSES: readonly string[] = ['PASS', 'FAIL', 'NOT_RUN'];
const SAFE_PATH = /^(?!.*\.\.)[A-Za-z0-9._ -]+(?:\/[A-Za-z0-9._ -]+)*$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

class Collector {
	readonly errors: ValidationError[] = [];
	add(path: string, message: string) { this.errors.push({ path, message }); }
	record(value: unknown, path: string, keys: readonly string[], optional: readonly string[] = []): Json | null {
		if (!isRecord(value)) { this.add(path, 'must be an object'); return null; }
		for (const key of Object.keys(value)) if (!keys.includes(key) && !optional.includes(key)) this.add(`${path}.${key}`, 'unknown field');
		for (const key of keys) if (!(key in value)) this.add(`${path}.${key}`, 'is required');
		return value;
	}
	string(value: unknown, path: string, pattern?: RegExp): string | null {
		if (typeof value !== 'string' || !value.trim()) { this.add(path, 'must be a non-empty string'); return null; }
		if (pattern && !pattern.test(value)) { this.add(path, 'has an invalid format'); return null; }
		return value;
	}
	nullableString(value: unknown, path: string): string | null {
		if (value === null) return null;
		return this.string(value, path);
	}
	sha(value: unknown, path: string): string | null {
		if (typeof value !== 'string' || !SHA256_PATTERN.test(value)) { this.add(path, 'must be a lowercase 64-character SHA-256 hex digest'); return null; }
		return value;
	}
	positive(value: unknown, path: string): number | null {
		if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) { this.add(path, 'must be a positive integer'); return null; }
		return value;
	}
	status(value: unknown, path: string): Status | null {
		if (typeof value !== 'string' || !STATUSES.includes(value)) { this.add(path, 'must be PASS, FAIL or NOT_RUN'); return null; }
		return value as Status;
	}
}

function artifact(c: Collector, value: unknown, path: string): Artifact | null {
	const record = c.record(value, path, ['fileName', 'sha256', 'bytes']);
	if (!record) return null;
	const fileName = c.string(record.fileName, `${path}.fileName`, SAFE_PATH);
	const sha256 = c.sha(record.sha256, `${path}.sha256`);
	const bytes = c.positive(record.bytes, `${path}.bytes`);
	return fileName && sha256 && bytes ? { fileName, sha256, bytes } : null;
}

function reasonRules(c: Collector, status: Status | null, reason: unknown, path: string) {
	if (reason !== null && typeof reason !== 'string') c.add(`${path}.reason`, 'must be a string or null');
	if (status === 'PASS' && reason !== null) c.add(`${path}.reason`, 'must be null for PASS');
	if ((status === 'FAIL' || status === 'NOT_RUN') && (typeof reason !== 'string' || !reason.trim())) c.add(`${path}.reason`, `is required for ${status}`);
}

function gate(c: Collector, value: unknown, path: string, conditionStatus: Status | null) {
	const record = c.record(value, path, ['status', 'reason'], ['trials', 'measurements']);
	if (!record) return;
	if (record.measurements !== undefined && (!isRecord(record.measurements) || Object.values(record.measurements).some((item) => item !== null && !['number', 'boolean', 'string'].includes(typeof item) || (typeof item === 'number' && !Number.isFinite(item))))) {
		c.add(`${path}.measurements`, 'must be an object of finite numbers, booleans, strings or null');
	}
	const status = c.status(record.status, `${path}.status`);
	reasonRules(c, status, record.reason, path);
	if (status === 'PASS' && conditionStatus !== 'PASS') c.add(`${path}.status`, 'a gate cannot PASS when its condition has no PASS artifact');
	if (record.trials !== undefined) {
		if (!path.endsWith('.loading')) c.add(`${path}.trials`, 'trials are only valid on the loading gate');
		else if (!Array.isArray(record.trials)) c.add(`${path}.trials`, 'must be an array');
		else {
			const seen = new Set<string>();
			const counts = { cold: 0, warm: 0 };
			record.trials.forEach((trial, index) => {
				const p = `${path}.trials[${index}]`;
				if (!isRecord(trial)) return c.add(p, 'must be an object');
				const mode = trial.mode === 'cold' || trial.mode === 'warm' ? trial.mode : null;
				if (!mode) c.add(`${p}.mode`, 'must be cold or warm'); else counts[mode] += 1;
				if (typeof trial.order !== 'number' || !Number.isInteger(trial.order) || trial.order < 1) c.add(`${p}.order`, 'must be a positive integer');
				else if (seen.has(String(trial.order))) c.add(`${p}.order`, 'duplicate trial order');
				else seen.add(String(trial.order));
				for (const key of ['firstMeaningfulFrameMs', 'fullyReadyMs']) {
					const v = trial[key];
					if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) c.add(`${p}.${key}`, 'must be a positive finite number of milliseconds (never a placeholder zero)');
				}
				if (typeof trial.firstMeaningfulFrameMs === 'number' && typeof trial.fullyReadyMs === 'number' && trial.fullyReadyMs < trial.firstMeaningfulFrameMs) c.add(`${p}.fullyReadyMs`, 'cannot precede first meaningful frame');
			});
			if (status === 'PASS' && (counts.cold < MIN_TRIALS_PER_MODE || counts.warm < MIN_TRIALS_PER_MODE)) {
				c.add(`${path}.status`, `PASS requires at least ${MIN_TRIALS_PER_MODE} cold and ${MIN_TRIALS_PER_MODE} warm trials`);
			}
		}
	} else if (path.endsWith('.loading') && status === 'PASS') c.add(`${path}.status`, 'PASS requires recorded trials');
}

function condition(c: Collector, value: unknown, path: string, id: ConditionId | 'xkt', manifest: Json, family: { sourceSha: string | null; sourceStatus: Status | null; synthetic: boolean }, standard: { artifact: Artifact | null; status: Status | null }, requireResearchMeshopt: boolean) {
	const keys = ['status', 'reason', 'format', 'profile', 'artifact', 'sourceSha256', 'producer', 'lineage', 'compression', 'texture', 'gates'];
	const record = c.record(value, path, keys);
	if (!record) return null;
	const status = c.status(record.status, `${path}.status`);
	reasonRules(c, status, record.reason, path);
	const isGlb = id.startsWith('glb-');
	const format = id === 'xkt' ? 'xkt' : isGlb ? 'glb' : 'bomc-1.2';
	if (record.format !== format) c.add(`${path}.format`, `must be ${format} for ${id}`);
	if (id === 'xkt' && record.compression !== null) c.add(`${path}.compression`, 'XKT recipe provenance belongs in producer, with no GLB compression entry');
	const profile = id === 'xkt' ? 'xkt' : id === 'glb-standard' ? 'standard' : id === 'bomc-exact' ? 'exact' : id === 'bomc-visual' ? 'visual' : record.profile;
	if (record.profile !== profile) c.add(`${path}.profile`, `must be ${String(profile)} for ${id}`);
	if ((id === 'glb-meshopt' || id === 'glb-draco') && !['standard', 'exact', 'visual'].includes(String(record.profile))) {
		c.add(`${path}.profile`, 'must be a GLB profile');
	}
	if (format === 'bomc-1.2' && record.profile !== (id === 'bomc-exact' ? 'exact' : 'visual')) c.add(`${path}.profile`, 'BOMC profile must match the condition');
	const art = record.artifact === null ? null : artifact(c, record.artifact, `${path}.artifact`);
	if (status === 'PASS' && !art) c.add(`${path}.artifact`, 'is required for PASS');
	if (status === 'NOT_RUN' && record.artifact !== null) c.add(`${path}.artifact`, 'must be null for NOT_RUN');
	const sourceSha = record.sourceSha256 === null ? null : c.sha(record.sourceSha256, `${path}.sourceSha256`);
	if (status === 'PASS') {
		const syntheticDerivative = family.synthetic && (isGlb || id === 'xkt');
		if (family.sourceStatus !== 'PASS' && !syntheticDerivative) c.add(`${path}.status`, 'cannot PASS without a PASS source SKP identity');
		if (sourceSha === null) { if (!syntheticDerivative) c.add(`${path}.sourceSha256`, 'is required for PASS'); }
		else if (family.sourceSha && sourceSha !== family.sourceSha) c.add(`${path}.sourceSha256`, 'does not match the family source SKP SHA-256 (mismatched provenance)');
		else if (!family.sourceSha) c.add(`${path}.sourceSha256`, 'cannot be set without a source SKP identity in the family');
		if (record.producer === null) c.add(`${path}.producer`, 'is required for PASS');
	}
	if (record.producer !== null) {
		const producer = c.record(record.producer, `${path}.producer`, ['name', 'version', 'recipeId', 'options', 'environment']);
		if (producer) {
			c.string(producer.name, `${path}.producer.name`); c.string(producer.version, `${path}.producer.version`);
			if (producer.recipeId !== null) c.string(producer.recipeId, `${path}.producer.recipeId`, ID);
			if (producer.options !== null && !isRecord(producer.options)) c.add(`${path}.producer.options`, 'must be an object or null');
			if (producer.environment !== null && !isRecord(producer.environment)) c.add(`${path}.producer.environment`, 'must be an object or null');
		}
	}
	const exportRecipes = manifest.exportRecipes as Record<string, ExportRecipe>;
	const conversionRecipes = manifest.conversionRecipes as Record<string, ConversionRecipe>;
	const producer = isRecord(record.producer) ? record.producer : null;

	if (id === 'glb-standard') {
		if (record.lineage !== null) c.add(`${path}.lineage`, 'the Standard GLB has no parent');
		if (record.compression !== null) c.add(`${path}.compression`, 'the Standard GLB must not record a compression step');
		if (status === 'PASS' && producer) {
			const recipe = typeof producer.recipeId === 'string' ? exportRecipes[producer.recipeId] : undefined;
			if (!recipe) c.add(`${path}.producer.recipeId`, 'must reference an exportRecipes entry');
			else {
				if (producer.name !== recipe.exporter || producer.version !== recipe.version) c.add(`${path}.producer`, 'exporter name/version differ from its export recipe');
				if (canonical(producer.options) !== canonical(recipe.options)) c.add(`${path}.producer.options`, 'differ from the export recipe (mixed exporter options)');
			}
		}
	} else if (id === 'glb-meshopt' || id === 'glb-draco') {
		const command = id === 'glb-meshopt' ? 'meshopt' : 'draco';
		const wanted = id === 'glb-meshopt' ? MESHOPT_EXTENSION : DRACO_EXTENSION;
		const other = id === 'glb-meshopt' ? DRACO_EXTENSION : MESHOPT_EXTENSION;
		if (status === 'PASS') {
			const lineage = c.record(record.lineage, `${path}.lineage`, ['parentCondition', 'parentSha256']);
			if (lineage) {
				if (lineage.parentCondition !== 'glb-standard') c.add(`${path}.lineage.parentCondition`, 'must be glb-standard (derive every variant from the exact Standard GLB)');
				const parent = c.sha(lineage.parentSha256, `${path}.lineage.parentSha256`);
				if (standard.status !== 'PASS' || !standard.artifact) c.add(`${path}.lineage`, 'cannot derive from a Standard GLB that is not PASS');
				else if (parent && parent !== standard.artifact.sha256) c.add(`${path}.lineage.parentSha256`, 'is not the SHA-256 of this family\'s Standard GLB (wrong parent)');
			}
			if (art && standard.artifact && art.sha256 === standard.artifact.sha256) c.add(`${path}.artifact.sha256`, 'is identical to the Standard GLB; no transformation was applied');
			const comp = c.record(record.compression, `${path}.compression`, ['recipeId', 'tool', 'version', 'command', 'args', 'effectiveOperations', 'extensionsObserved']);
			if (comp) {
				const recipe = typeof comp.recipeId === 'string' ? conversionRecipes[comp.recipeId] : undefined;
				const research = requireResearchMeshopt || comp.recipeId === RESEARCH_MESHOPT_ID || producer?.recipeId === RESEARCH_MESHOPT_ID;
				if (id === 'glb-meshopt' && research) {
					if (comp.recipeId !== RESEARCH_MESHOPT_ID || !recipe || canonical(recipe) !== canonical(RESEARCH_MESHOPT_RECIPE)) {
						c.add(`${path}.compression.recipeId`, 'research Meshopt requires the canonical pinned gltfpack recipe.');
					}
					if (producer?.recipeId !== RESEARCH_MESHOPT_ID || producer.name !== RESEARCH_MESHOPT_RECIPE.tool ||
						producer.version !== GLTFPACK_PIN.version || !isRecord(producer.options) || producer.options.encoderSha256 !== GLTFPACK_PIN.sha256) {
						c.add(`${path}.producer`, 'research Meshopt requires pinned gltfpack encoder provenance.');
					}
				}
				if (!recipe) c.add(`${path}.compression.recipeId`, 'must reference a conversionRecipes entry');
				else {
					if (recipe.command !== command || comp.command !== command) c.add(`${path}.compression.command`, `must be the dedicated ${command} command`);
					if (comp.tool !== recipe.tool || comp.version !== recipe.version) c.add(`${path}.compression`, 'tool/version differ from the conversion recipe');
					if (canonical(comp.args) !== canonical(recipe.args)) c.add(`${path}.compression.args`, 'differ from the conversion recipe (mixed compression flags)');
					if (canonical(comp.effectiveOperations) !== canonical(recipe.effectiveOperations)) c.add(`${path}.compression.effectiveOperations`, 'differ from the conversion recipe');
				}
				if (!Array.isArray(comp.extensionsObserved) || comp.extensionsObserved.some((item) => typeof item !== 'string')) c.add(`${path}.compression.extensionsObserved`, 'must list extensions read from the output file');
				else {
					if (!comp.extensionsObserved.includes(wanted)) c.add(`${path}.compression.extensionsObserved`, `does not include ${wanted}`);
					if (comp.extensionsObserved.includes(other)) c.add(`${path}.compression.extensionsObserved`, `must not include ${other}`);
				}
				if (!Array.isArray(comp.args) || comp.args.some((item) => typeof item !== 'string')) c.add(`${path}.compression.args`, 'must be an array of strings');
				if (!Array.isArray(comp.effectiveOperations) || !comp.effectiveOperations.length) c.add(`${path}.compression.effectiveOperations`, 'must state the operations actually applied');
			}
		}
	} else if (id === 'xkt' && status === 'PASS') {
		const lineage = c.record(record.lineage, `${path}.lineage`, ['parentCondition', 'parentSha256']);
		if (lineage) {
			if (lineage.parentCondition !== 'glb-standard') c.add(`${path}.lineage.parentCondition`, 'must be glb-standard');
			const parent = c.sha(lineage.parentSha256, `${path}.lineage.parentSha256`);
			if (standard.status !== 'PASS' || !standard.artifact) c.add(`${path}.lineage`, 'requires a PASS Standard GLB');
			else if (parent && parent !== standard.artifact.sha256) c.add(`${path}.lineage.parentSha256`, 'does not match this family’s Standard GLB');
		}
		if (producer?.recipeId !== XKT_RECIPE_ID) c.add(`${path}.producer.recipeId`, `must be ${XKT_RECIPE_ID}`);
	} else if (format === 'bomc-1.2' && status === 'PASS') {
		if (record.lineage !== null) c.add(`${path}.lineage`, 'BOMC rows bind to the source SKP through sourceSha256, not to a GLB');
		if (record.compression !== null) c.add(`${path}.compression`, 'BOMC rows do not use GLB compression');
		if (producer && producer.name !== 'BOMC') c.add(`${path}.producer.name`, 'must be BOMC');
	}
	if (record.texture !== null) {
		const texture = c.record(record.texture, `${path}.texture`, ['processing', 'note']);
		if (texture) {
			if (!['none', 'recompressed', 'resized', 'other'].includes(String(texture.processing))) c.add(`${path}.texture.processing`, 'must be none, recompressed, resized or other');
			if ((id === 'glb-meshopt' || id === 'glb-draco') && texture.processing !== 'none') c.add(`${path}.texture.processing`, 'compression-only derivatives must not process textures');
			if (texture.processing === 'other' && !texture.note) c.add(`${path}.texture.note`, 'is required when processing is other');
		}
	} else if (status === 'PASS' && isGlb) c.add(`${path}.texture`, 'texture handling must be recorded for PASS GLB rows');

	const gates = c.record(record.gates, `${path}.gates`, GATE_IDS);
	if (gates) for (const key of GATE_IDS) gate(c, gates[key], `${path}.gates.${key}`, status);
	return art;
}

export function validateManifest(input: unknown, requireResearchMeshopt = false): ValidationResult {
	const c = new Collector();
	const root = c.record(input, '$', ['schema', 'corpus', 'exportRecipes', 'conversionRecipes', 'families']);
	if (!root) return { ok: false, errors: c.errors };
	if (root.schema !== MANIFEST_SCHEMA) c.add('$.schema', `must be ${MANIFEST_SCHEMA}`);
	const corpus = c.record(root.corpus, '$.corpus', ['id', 'title', 'createdAt', 'provisional', 'note']);
	if (corpus) {
		c.string(corpus.id, '$.corpus.id', ID); c.string(corpus.title, '$.corpus.title'); c.string(corpus.createdAt, '$.corpus.createdAt', ISO); c.string(corpus.note, '$.corpus.note');
		if (corpus.provisional !== true) c.add('$.corpus.provisional', 'must be true: the paired-model count is provisional and never a cap');
	}
	for (const [name, keys] of [['exportRecipes', ['exporter', 'version', 'options']], ['conversionRecipes', ['tool', 'version', 'command', 'args', 'effectiveOperations']]] as const) {
		const table = root[name];
		if (!isRecord(table)) { c.add(`$.${name}`, 'must be an object'); continue; }
		for (const [id, recipe] of Object.entries(table)) {
			if (!ID.test(id)) c.add(`$.${name}.${id}`, 'invalid recipe id');
			const record = c.record(recipe, `$.${name}.${id}`, keys);
			if (!record) continue;
			if (name === 'exportRecipes') { c.string(record.exporter, `$.${name}.${id}.exporter`); c.string(record.version, `$.${name}.${id}.version`); if (!isRecord(record.options) || !Object.keys(record.options).length) c.add(`$.${name}.${id}.options`, 'must record every export option (non-empty object)'); }
			else {
				c.string(record.tool, `$.${name}.${id}.tool`); c.string(record.version, `$.${name}.${id}.version`);
				if (!['meshopt', 'draco', 'copy'].includes(String(record.command))) c.add(`$.${name}.${id}.command`, 'must be meshopt, draco or copy (generic optimize is not allowed)');
				if (!Array.isArray(record.args) || record.args.some((item) => typeof item !== 'string')) c.add(`$.${name}.${id}.args`, 'must be an array of strings');
				if (!Array.isArray(record.effectiveOperations) || !record.effectiveOperations.length) c.add(`$.${name}.${id}.effectiveOperations`, 'must list the operations actually applied, including quantization');
			}
		}
	}
	if (!Array.isArray(root.families)) c.add('$.families', 'must be an array');
	else {
		const familyIds = new Set<string>();
		const sourceShas = new Map<string, string>();
		const artifactShas = new Map<string, string>();
		root.families.forEach((value, index) => {
			const path = `$.families[${index}]`;
			const family = c.record(value, path, ['familyId', 'modelLabel', 'permission', 'source', 'scene', 'conditions'], ['externalComparators']);
			if (!family) return;
			const id = c.string(family.familyId, `${path}.familyId`, ID);
			if (id) { if (familyIds.has(id)) c.add(`${path}.familyId`, 'duplicate family id'); familyIds.add(id); }
			c.string(family.modelLabel, `${path}.modelLabel`);
			const permission = c.record(family.permission, `${path}.permission`, ['status', 'note']);
			if (permission && !['public-synthetic', 'owner-permitted', 'private-not-shared', 'NOT_RUN'].includes(String(permission.status))) c.add(`${path}.permission.status`, 'invalid permission status');
			const source = c.record(family.source, `${path}.source`, ['status', 'reason', 'skp']);
			let sourceSha: string | null = null;
			let sourceStatus: Status | null = null;
			if (source) {
				sourceStatus = c.status(source.status, `${path}.source.status`);
				reasonRules(c, sourceStatus, source.reason, `${path}.source`);
				if (source.skp === null) { if (sourceStatus === 'PASS') c.add(`${path}.source.skp`, 'is required for PASS'); }
				else {
					const skp = c.record(source.skp, `${path}.source.skp`, ['fileName', 'sha256', 'bytes', 'sketchupVersion']);
					if (skp) {
						c.string(skp.fileName, `${path}.source.skp.fileName`, SAFE_PATH); sourceSha = c.sha(skp.sha256, `${path}.source.skp.sha256`);
						c.positive(skp.bytes, `${path}.source.skp.bytes`); c.string(skp.sketchupVersion, `${path}.source.skp.sketchupVersion`);
					}
				}
				if (sourceSha) {
					const previous = sourceShas.get(sourceSha);
					if (previous) c.add(`${path}.source.skp.sha256`, `duplicates the source of family ${previous}`); else sourceShas.set(sourceSha, id ?? path);
				}
			}
			const scene = c.record(family.scene, `${path}.scene`, ['status', 'reason', 'sceneId', 'camera', 'viewport', 'lighting']);
			if (scene) {
				const status = c.status(scene.status, `${path}.scene.status`);
				reasonRules(c, status, scene.reason, `${path}.scene`);
				if (status === 'PASS') {
					c.string(scene.sceneId, `${path}.scene.sceneId`); c.string(scene.lighting, `${path}.scene.lighting`);
					const camera = c.record(scene.camera, `${path}.scene.camera`, ['position', 'target', 'fovDegrees']);
					if (camera) for (const key of ['position', 'target']) if (!Array.isArray(camera[key]) || (camera[key] as unknown[]).length !== 3 || (camera[key] as unknown[]).some((v) => typeof v !== 'number' || !Number.isFinite(v))) c.add(`${path}.scene.camera.${key}`, 'must be three finite numbers');
					const viewport = c.record(scene.viewport, `${path}.scene.viewport`, ['width', 'height', 'devicePixelRatio']);
					if (viewport) { c.positive(viewport.width, `${path}.scene.viewport.width`); c.positive(viewport.height, `${path}.scene.viewport.height`); if (typeof viewport.devicePixelRatio !== 'number' || !(viewport.devicePixelRatio > 0)) c.add(`${path}.scene.viewport.devicePixelRatio`, 'must be positive'); }
				} else if (scene.camera !== null || scene.viewport !== null || scene.sceneId !== null || scene.lighting !== null) {
					// Partial scene data would look like a controlled comparison; require all-or-nothing.
					c.add(`${path}.scene`, 'camera, viewport, sceneId and lighting must all be null unless the scene status is PASS');
				}
			}
			const conditions = c.record(family.conditions, `${path}.conditions`, CONDITION_IDS);
			if (!conditions) return;
			const standardRecord = isRecord(conditions['glb-standard']) ? conditions['glb-standard'] : null;
			const standardStatus = standardRecord ? c.status(standardRecord.status, `${path}.conditions.glb-standard.status`) : null;
			const standardArtifact = standardRecord && standardRecord.artifact !== null && isRecord(standardRecord.artifact) && typeof standardRecord.artifact.sha256 === 'string' && SHA256_PATTERN.test(standardRecord.artifact.sha256)
				? standardRecord.artifact as unknown as Artifact : null;
			const sourceIdentity = { sourceSha, sourceStatus, synthetic: permission?.status === 'public-synthetic' };
			const standard = { artifact: standardArtifact, status: standardStatus };
			const checkArtifact = (art: Artifact | null, name: string, field: string) => {
				if (!art) return;
				const previous = artifactShas.get(art.sha256);
				if (previous) c.add(`${field}.artifact.sha256`, `duplicate artifact hash; already recorded by ${previous}`);
				else artifactShas.set(art.sha256, `${id ?? path}/${name}`);
			};
			for (const conditionId of CONDITION_IDS) {
				const field = `${path}.conditions.${conditionId}`;
				checkArtifact(condition(c, conditions[conditionId], field, conditionId, root, sourceIdentity, standard, requireResearchMeshopt), conditionId, field);
			}
			if (family.externalComparators !== undefined) {
				const field = `${path}.externalComparators`;
				const comparators = c.record(family.externalComparators, field, [], ['xkt', 'sketchupWeb']);
				if (comparators && Object.hasOwn(comparators, 'xkt')) {
					const xktPath = `${field}.xkt`;
					checkArtifact(condition(c, comparators.xkt, xktPath, 'xkt', root, sourceIdentity, standard, requireResearchMeshopt), 'xkt', xktPath);
				}
				if (comparators && Object.hasOwn(comparators, 'sketchupWeb')) {
					const webPath = `${field}.sketchupWeb`;
					const web = c.record(comparators.sketchupWeb, webPath, ['status', 'reason', 'trials']);
					if (web) gate(c, web, `${webPath}.loading`, web.status as Status);
				}
			}
		});
	}
	return c.errors.length ? { ok: false, errors: c.errors } : { ok: true, manifest: root as unknown as Manifest, errors: [] };
}

export function assertManifest(input: unknown): Manifest {
	const result = validateManifest(input);
	if (!result.ok) throw new Error('Invalid manifest:\n' + result.errors.map((error) => `  ${error.path}: ${error.message}`).join('\n'));
	return result.manifest;
}
