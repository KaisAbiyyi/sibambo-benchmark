import { CONDITION_IDS, GATE_IDS, MANIFEST_SCHEMA, MIN_TRIALS_PER_MODE } from './manifest';

/**
 * Structural JSON Schema (draft 2020-12), generated from the validator's constants so it cannot drift. It describes shape only:
 * the cross-field rules (lineage, hashes, recipes, source binding, trial counts) are enforced by `validateManifest`.
 */
export function buildJsonSchema() {
	const sha = { type: 'string', pattern: '^[0-9a-f]{64}$' };
	const status = { enum: ['PASS', 'FAIL', 'NOT_RUN'] };
	const nullable = (schema: object) => ({ anyOf: [schema, { type: 'null' }] });
	const artifact = { type: 'object', additionalProperties: false, required: ['fileName', 'sha256', 'bytes'], properties: { fileName: { type: 'string', pattern: '^(?!.*\\.\\.)[A-Za-z0-9._ -]+(?:/[A-Za-z0-9._ -]+)*$' }, sha256: sha, bytes: { type: 'integer', minimum: 1 } } };
	const trial = { type: 'object', required: ['mode', 'order', 'firstMeaningfulFrameMs', 'fullyReadyMs'], properties: { mode: { enum: ['cold', 'warm'] }, order: { type: 'integer', minimum: 1 }, firstMeaningfulFrameMs: { type: 'number', exclusiveMinimum: 0 }, fullyReadyMs: { type: 'number', exclusiveMinimum: 0 } } };
	const gate = { type: 'object', additionalProperties: false, required: ['status', 'reason'], properties: { status, reason: { type: ['string', 'null'] }, trials: { type: 'array', items: trial, description: `PASS requires at least ${MIN_TRIALS_PER_MODE} cold and ${MIN_TRIALS_PER_MODE} warm trials (validator rule).` }, measurements: { type: 'object' } } };
	const condition = {
		type: 'object', additionalProperties: false,
		required: ['status', 'reason', 'format', 'profile', 'artifact', 'sourceSha256', 'producer', 'lineage', 'compression', 'texture', 'gates'],
		properties: {
			status, reason: { type: ['string', 'null'] }, artifact: nullable(artifact), sourceSha256: nullable(sha),
			producer: nullable({ type: 'object', additionalProperties: false, required: ['name', 'version', 'recipeId', 'options', 'environment'], properties: { name: { type: 'string' }, version: { type: 'string' }, recipeId: { type: ['string', 'null'] }, options: { type: ['object', 'null'] }, environment: { type: ['object', 'null'] } } }),
			lineage: nullable({ type: 'object', additionalProperties: false, required: ['parentCondition', 'parentSha256'], properties: { parentCondition: { const: 'glb-standard' }, parentSha256: sha } }),
			compression: nullable({ type: 'object', additionalProperties: false, required: ['recipeId', 'tool', 'version', 'command', 'args', 'effectiveOperations', 'extensionsObserved'], properties: { recipeId: { type: 'string' }, tool: { type: 'string' }, version: { type: 'string' }, command: { enum: ['meshopt', 'draco'] }, args: { type: 'array', items: { type: 'string' } }, effectiveOperations: { type: 'array', items: { type: 'string' }, minItems: 1 }, extensionsObserved: { type: 'array', items: { type: 'string' } } } }),
			texture: nullable({ type: 'object', additionalProperties: false, required: ['processing', 'note'], properties: { processing: { enum: ['none', 'recompressed', 'resized', 'other'] }, note: { type: ['string', 'null'] } } }),
			gates: { type: 'object', additionalProperties: false, required: [...GATE_IDS], properties: Object.fromEntries(GATE_IDS.map((id) => [id, { $ref: '#/$defs/gate' }])) }
		}
	};
	const recipeTable = (item: object) => ({ type: 'object', propertyNames: { pattern: '^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$' }, additionalProperties: item });
	return {
		$schema: 'https://json-schema.org/draft/2020-12/schema', $id: 'https://github.com/KaisAbiyyi/sibambo-benchmark/tooling/glb-baselines/schema/corpus-manifest.v1.schema.json',
		title: 'Sibambo five-way GLB / BOMC corpus manifest v1',
		$defs: {
			gate,
			conditionFields: { ...condition, properties: { ...condition.properties, format: { type: 'string' }, profile: { type: 'string' } } },
			condition: {
				$ref: '#/$defs/conditionFields',
				properties: { format: { enum: ['glb', 'bomc-1.2'] }, profile: { enum: ['standard', 'exact', 'visual'] } }
			},
			xktCondition: {
				$ref: '#/$defs/conditionFields',
				properties: { format: { const: 'xkt' }, profile: { const: 'xkt' }, compression: { type: 'null' } }
			}
		},
		type: 'object', additionalProperties: false,
		required: ['schema', 'corpus', 'exportRecipes', 'conversionRecipes', 'families'],
		properties: {
			schema: { const: MANIFEST_SCHEMA },
			corpus: { type: 'object', additionalProperties: false, required: ['id', 'title', 'createdAt', 'provisional', 'note'], properties: { id: { type: 'string' }, title: { type: 'string' }, createdAt: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?Z$' }, provisional: { const: true }, note: { type: 'string' } } },
			exportRecipes: recipeTable({ type: 'object', additionalProperties: false, required: ['exporter', 'version', 'options'], properties: { exporter: { type: 'string' }, version: { type: 'string' }, options: { type: 'object', minProperties: 1 } } }),
			conversionRecipes: recipeTable({ type: 'object', additionalProperties: false, required: ['tool', 'version', 'command', 'args', 'effectiveOperations'], properties: { tool: { type: 'string' }, version: { type: 'string' }, command: { enum: ['meshopt', 'draco', 'copy'] }, args: { type: 'array', items: { type: 'string' } }, effectiveOperations: { type: 'array', items: { type: 'string' }, minItems: 1 } } }),
			families: {
				type: 'array',
				items: {
					type: 'object', additionalProperties: false, required: ['familyId', 'modelLabel', 'permission', 'source', 'scene', 'conditions'],
					properties: {
						familyId: { type: 'string' }, modelLabel: { type: 'string' },
						permission: { type: 'object', additionalProperties: false, required: ['status', 'note'], properties: { status: { enum: ['public-synthetic', 'owner-permitted', 'private-not-shared', 'NOT_RUN'] }, note: { type: ['string', 'null'] } } },
						source: { type: 'object', additionalProperties: false, required: ['status', 'reason', 'skp'], properties: { status, reason: { type: ['string', 'null'] }, skp: nullable({ type: 'object', additionalProperties: false, required: ['fileName', 'sha256', 'bytes', 'sketchupVersion'], properties: { fileName: { type: 'string' }, sha256: sha, bytes: { type: 'integer', minimum: 1 }, sketchupVersion: { type: 'string' } } }) } },
						scene: { type: 'object', additionalProperties: false, required: ['status', 'reason', 'sceneId', 'camera', 'viewport', 'lighting'], properties: { status, reason: { type: ['string', 'null'] }, sceneId: { type: ['string', 'null'] }, camera: nullable({ type: 'object' }), viewport: nullable({ type: 'object' }), lighting: { type: ['string', 'null'] } } },
						conditions: { type: 'object', additionalProperties: false, required: [...CONDITION_IDS], properties: Object.fromEntries(CONDITION_IDS.map((id) => [id, { $ref: '#/$defs/condition' }])) },
						externalComparators: {
							type: 'object', additionalProperties: false,
							properties: {
								xkt: { $ref: '#/$defs/xktCondition' },
								sketchupWeb: {
									type: 'object', additionalProperties: false, required: ['status', 'reason', 'trials'],
									properties: { status, reason: { type: ['string', 'null'] }, trials: { type: 'array', items: trial } }
								}
							}
						}
					}
				}
			}
		}
	};
}
