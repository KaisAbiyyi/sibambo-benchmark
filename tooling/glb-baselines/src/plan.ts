import { toCsv } from './csv';
import { CONDITION_IDS, MIN_TRIALS_PER_MODE, type ConditionId } from './manifest';

/** Seeded randomized trial schedule for the owner's Windows runs. Deterministic for a given seed so the order is auditable. */
export type PlanEntry = { order: number; familyId: string; mode: 'cold' | 'warm'; condition: ConditionId; repeat: number };
export type TrialPlan = { schema: 'sibambo-glb-baselines-trial-plan-v1'; seed: number; trialsPerCondition: number; belowRecommended: boolean; conditions: ConditionId[]; entries: PlanEntry[] };

function mulberry32(seed: number) {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

export function makeTrialPlan(options: { familyIds: string[]; seed: number; trialsPerCondition?: number; allowFewer?: boolean; conditions?: ConditionId[] }): TrialPlan {
	const trials = options.trialsPerCondition ?? MIN_TRIALS_PER_MODE;
	if (!Number.isInteger(trials) || trials < 1) throw new Error('trialsPerCondition must be a positive integer.');
	if (trials < MIN_TRIALS_PER_MODE && !options.allowFewer) throw new Error(`Fewer than ${MIN_TRIALS_PER_MODE} trials per condition requires --allow-fewer and is recorded as below the recommended minimum.`);
	if (!options.familyIds.length || new Set(options.familyIds).size !== options.familyIds.length) throw new Error('Provide at least one unique family id.');
	const conditions = options.conditions ?? [...CONDITION_IDS];
	const random = mulberry32(options.seed);
	const shuffle = <T>(items: T[]) => { for (let i = items.length - 1; i > 0; i -= 1) { const j = Math.floor(random() * (i + 1)); [items[i], items[j]] = [items[j], items[i]]; } return items; };
	const entries: PlanEntry[] = [];
	let order = 1;
	// Each family and loading mode is its own randomized block, so the order of conditions is never fixed and never shared across blocks.
	for (const familyId of shuffle([...options.familyIds])) {
		for (const mode of shuffle<'cold' | 'warm'>(['cold', 'warm'])) {
			const block = conditions.flatMap((condition) => Array.from({ length: trials }, (_, index) => ({ condition, repeat: index + 1 })));
			for (const item of shuffle(block)) entries.push({ order: order++, familyId, mode, ...item });
		}
	}
	return { schema: 'sibambo-glb-baselines-trial-plan-v1', seed: options.seed, trialsPerCondition: trials, belowRecommended: trials < MIN_TRIALS_PER_MODE, conditions, entries };
}

export const TRIAL_SHEET_HEADERS = ['order', 'familyId', 'mode', 'condition', 'repeat', 'firstMeaningfulFrameMs', 'fullyReadyMs', 'failed', 'notes'] as const;
/** Blank results are written as the explicit NOT_RUN marker, never as zero. */
export function trialSheetCsv(plan: TrialPlan): string {
	return toCsv(TRIAL_SHEET_HEADERS, plan.entries.map((entry) => [entry.order, entry.familyId, entry.mode, entry.condition, entry.repeat, null, null, null, null]));
}

/**
 * Blinded architect-review materials. The reviewer receives only shot codes in a randomized order; the key mapping codes to
 * conditions stays with the study owner until all reviews are submitted.
 */
export type BlindingKey = { schema: 'sibambo-glb-baselines-blinding-key-v1'; seed: number; keys: Array<{ familyId: string; shotCode: string; condition: ConditionId }> };
export type ReviewEntry = { order: number; familyId: string; shotCode: string };

export function makeBlindingPlan(options: { familyIds: string[]; seed: number; conditions?: ConditionId[] }): { key: BlindingKey; review: ReviewEntry[] } {
	if (!options.familyIds.length || new Set(options.familyIds).size !== options.familyIds.length) throw new Error('Provide at least one unique family id.');
	const conditions = options.conditions ?? [...CONDITION_IDS];
	const random = mulberry32(options.seed ^ 0x9e3779b9);
	const shuffle = <T>(items: T[]) => { for (let i = items.length - 1; i > 0; i -= 1) { const j = Math.floor(random() * (i + 1)); [items[i], items[j]] = [items[j], items[i]]; } return items; };
	const keys: BlindingKey['keys'] = [];
	const review: ReviewEntry[] = [];
	let order = 1;
	for (const familyId of shuffle([...options.familyIds])) {
		// Codes are drawn per family so a code never means the same condition twice in a row of families.
		const codes = shuffle(conditions.map((_, index) => `S${String(index + 1).padStart(2, '0')}`));
		conditions.forEach((condition, index) => keys.push({ familyId, shotCode: `${familyId}-${codes[index]}`, condition }));
		for (const item of shuffle(keys.filter((entry) => entry.familyId === familyId).map((entry) => entry.shotCode))) review.push({ order: order++, familyId, shotCode: item });
	}
	return { key: { schema: 'sibambo-glb-baselines-blinding-key-v1', seed: options.seed, keys }, review };
}

export const REVIEW_SHEET_HEADERS = ['order', 'familyId', 'shotCode', 'acceptable', 'defectCategories', 'notes', 'reviewerPseudonym', 'reviewerRole', 'reviewerExperience', 'consentRecorded'] as const;
/** Raw qualitative notes are written by the reviewer verbatim; blank cells are the explicit NOT_RUN marker. */
export function reviewSheetCsv(review: ReviewEntry[]): string {
	return toCsv(REVIEW_SHEET_HEADERS, review.map((entry) => [entry.order, entry.familyId, entry.shotCode, null, null, null, null, null, null, null]));
}
export function blindingKeyCsv(key: BlindingKey): string {
	return toCsv(['familyId', 'shotCode', 'condition'], key.keys.map((entry) => [entry.familyId, entry.shotCode, entry.condition]));
}
