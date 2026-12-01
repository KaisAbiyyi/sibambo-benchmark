export const HARNESS_TRIAL_SCHEMA = 'sibambo-load-trial-v2' as const;

export const HARNESS_CONDITIONS = [
	'bomc-exact',
	'bomc-visual',
	'glb-standard',
	'glb-meshopt',
	'glb-meshopt-gt',
	'glb-draco',
	'xkt'
] as const;

export type HarnessConditionId = (typeof HARNESS_CONDITIONS)[number];

export type HarnessTrialStatus = 'loading' | 'ready' | 'failed';

export type HarnessFailureReason =
	| 'TIMEOUT'
	| 'FETCH_ERROR'
	| 'DECODE_ERROR'
	| 'TEXTURE_ERROR'
	| 'WEBGL_ERROR'
	| 'EMPTY_GEOMETRY'
	| 'INVALID_ARGS'
	| 'VISIBILITY_FAILED'
	| 'UNKNOWN';

export type HarnessPose = {
	position: [number, number, number];
	target: [number, number, number];
};

export type HarnessBuildIdentity = {
	app?: string;
	version?: string;
	commit?: string;
	dirty?: boolean;
	sourceSha256?: string;
	buildConfigSha256?: string;
	[key: string]: unknown;
};

export type HarnessTrialState = {
	schema: typeof HARNESS_TRIAL_SCHEMA;
	condition: string | null;
	src: string | null;
	status: HarnessTrialStatus;
	bytes: number | null;
	t0Ms: number | null;
	fetchStartMs: number | null;
	fetchEndMs: number | null;
	fetchMs: number | null;
	decodeStartMs: number | null;
	fmfMs: number | null;
	readyMs: number | null;
	totalMs: number | null;
	decodeToFmfMs: number | null;
	fmfToReadyMs: number | null;
	internalFirstAtMs: number | null;
	internalReadyAtMs: number | null;
	failureReason: HarnessFailureReason | null;
	error: string | null;
	renderer: string | null;
	pipeline: string | null;
	buildId: string | null;
	buildIdentity: HarnessBuildIdentity | null;
	visibilityAtStart: string | null;
	visibilityAtReady: string | null;
	inspection: unknown;
	modelLoaded?: boolean;
	modelObjects?: number;
	pendingTranscodes?: number;
	completedTranscodes?: number;
};

export const DEFAULT_HARNESS_TIMEOUT_MS = 300_000;
export const MIN_HARNESS_TIMEOUT_MS = 1;
export const MAX_HARNESS_TIMEOUT_MS = 1_800_000;
export const DEFAULT_HARNESS_WIDTH = 1280;
export const DEFAULT_HARNESS_HEIGHT = 720;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const ALLOWED_PATH_PREFIXES = ['/api/harness/artifacts/', '/five-way-demo/', '/'];

export type ParsedHarnessParams = {
	condition: HarnessConditionId;
	src: string;
	timeoutMs: number;
	width: number;
	height: number;
	pose?: HarnessPose;
	warm: boolean;
};

export type ParseHarnessResult =
	| { ok: true; params: ParsedHarnessParams }
	| { ok: false; failureReason: 'INVALID_ARGS'; error: string };

function isFiniteTriple(value: unknown): value is [number, number, number] {
	return (
		Array.isArray(value) &&
		value.length === 3 &&
		value.every((entry) => typeof entry === 'number' && Number.isFinite(entry))
	);
}

/** Validates same-origin loopback URLs so the harness never fetches external network origins. */
export function validateLoopbackSrc(rawSrc: string | null, baseHref = 'http://127.0.0.1/'): string | null {
	if (!rawSrc || !rawSrc.trim()) return null;
	const trimmed = rawSrc.trim();
	if (/^(?:data|blob|javascript|vbscript|file):/i.test(trimmed)) return null;
	let base: URL;
	let resolved: URL;
	try {
		base = new URL(baseHref);
		resolved = new URL(trimmed, base);
	} catch {
		return null;
	}
	if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
	if (!LOOPBACK_HOSTS.has(resolved.hostname.toLowerCase())) return null;
	if (resolved.origin !== base.origin) return null;
	if (trimmed.includes('..') || !ALLOWED_PATH_PREFIXES.some((prefix) => resolved.pathname.startsWith(prefix))) {
		return null;
	}
	return `${resolved.pathname}${resolved.search}`;
}

function parseDimension(raw: string | null, fallback: number, name: string): number | string {
	if (raw === null || !raw.trim()) return fallback;
	if (!/^\d+$/.test(raw.trim())) return `${name} must be a positive integer.`;
	const value = Number(raw.trim());
	if (!Number.isSafeInteger(value) || value < 64 || value > 8192) {
		return `${name} must be between 64 and 8192.`;
	}
	return value;
}

/** Parses and validates `/harness` query parameters strictly without silent fallback models. */
export function parseHarnessParams(search: string, baseHref = 'http://127.0.0.1/'): ParseHarnessResult {
	const query = new URLSearchParams(search);
	const rawCondition = query.get('condition')?.trim() ?? '';
	if (!HARNESS_CONDITIONS.includes(rawCondition as HarnessConditionId)) {
		return {
			ok: false,
			failureReason: 'INVALID_ARGS',
			error: `Invalid condition "${rawCondition}". Expected one of: ${HARNESS_CONDITIONS.join(', ')}.`
		};
	}

	const rawSrc = query.get('src');
	const src = validateLoopbackSrc(rawSrc, baseHref);
	if (!src) {
		return {
			ok: false,
			failureReason: 'INVALID_ARGS',
			error: `Invalid or non-loopback src "${rawSrc ?? ''}".`
		};
	}

	let timeoutMs = DEFAULT_HARNESS_TIMEOUT_MS;
	const rawTimeout = query.get('timeoutMs');
	if (rawTimeout !== null && rawTimeout.trim() !== '') {
		if (!/^\d+$/.test(rawTimeout.trim())) {
			return {
				ok: false,
				failureReason: 'INVALID_ARGS',
				error: `timeoutMs must be an integer between ${MIN_HARNESS_TIMEOUT_MS} and ${MAX_HARNESS_TIMEOUT_MS}.`
			};
		}
		timeoutMs = Number(rawTimeout.trim());
		if (
			!Number.isSafeInteger(timeoutMs) ||
			timeoutMs < MIN_HARNESS_TIMEOUT_MS ||
			timeoutMs > MAX_HARNESS_TIMEOUT_MS
		) {
			return {
				ok: false,
				failureReason: 'INVALID_ARGS',
				error: `timeoutMs ${timeoutMs} out of range (${MIN_HARNESS_TIMEOUT_MS}..${MAX_HARNESS_TIMEOUT_MS}).`
			};
		}
	}

	const width = parseDimension(query.get('w'), DEFAULT_HARNESS_WIDTH, 'w');
	if (typeof width === 'string') return { ok: false, failureReason: 'INVALID_ARGS', error: width };
	const height = parseDimension(query.get('h'), DEFAULT_HARNESS_HEIGHT, 'h');
	if (typeof height === 'string') return { ok: false, failureReason: 'INVALID_ARGS', error: height };

	let pose: HarnessPose | undefined;
	const rawPose = query.get('pose');
	if (rawPose !== null && rawPose.trim() !== '') {
		try {
			const parsed = JSON.parse(rawPose) as { position?: unknown; target?: unknown };
			if (!parsed || typeof parsed !== 'object' || !isFiniteTriple(parsed.position) || !isFiniteTriple(parsed.target)) {
				throw new Error('pose requires 3-element finite position and target arrays.');
			}
			pose = { position: parsed.position, target: parsed.target };
		} catch (error) {
			return {
				ok: false,
				failureReason: 'INVALID_ARGS',
				error: `Invalid pose parameter: ${(error as Error).message}`
			};
		}
	}

	const rawWarm = query.get('warm')?.trim().toLowerCase() ?? '0';
	if (!['0', '1', 'true', 'false'].includes(rawWarm)) {
		return {
			ok: false,
			failureReason: 'INVALID_ARGS',
			error: `Invalid warm flag "${rawWarm}".`
		};
	}

	return {
		ok: true,
		params: {
			condition: rawCondition as HarnessConditionId,
			src,
			timeoutMs,
			width,
			height,
			...(pose ? { pose } : {}),
			warm: rawWarm === '1' || rawWarm === 'true'
		}
	};
}

export function createInitialTrialState(options: {
	condition: string | null;
	src: string | null;
	t0Ms: number;
	buildId: string | null;
	buildIdentity: HarnessBuildIdentity | null;
	visibilityAtStart: string | null;
}): HarnessTrialState {
	return {
		schema: HARNESS_TRIAL_SCHEMA,
		condition: options.condition,
		src: options.src,
		status: 'loading',
		bytes: null,
		t0Ms: options.t0Ms,
		fetchStartMs: null,
		fetchEndMs: null,
		fetchMs: null,
		decodeStartMs: null,
		fmfMs: null,
		readyMs: null,
		totalMs: null,
		decodeToFmfMs: null,
		fmfToReadyMs: null,
		internalFirstAtMs: null,
		internalReadyAtMs: null,
		failureReason: null,
		error: null,
		renderer: null,
		pipeline: null,
		buildId: options.buildId,
		buildIdentity: options.buildIdentity,
		visibilityAtStart: options.visibilityAtStart,
		visibilityAtReady: null,
		inspection: null
	};
}

/** Maps runtime exceptions from fetch, decoders, viewport, and WebGL into stable failure codes. */
export function classifyViewerError(error: unknown): HarnessFailureReason {
	const message = (error instanceof Error ? error.message : String(error)).toLowerCase();
	if (message.includes('timeout') || message.includes('exceeded')) return 'TIMEOUT';
	if (message.includes('http ') || message.includes('fetch') || message.includes('empty payload')) return 'FETCH_ERROR';
	if (message.includes('texture') || message.includes('asset') || message.includes('ktx2')) return 'TEXTURE_ERROR';
	if (message.includes('no renderable geometry') || message.includes('no scene objects') || message.includes('empty')) {
		return 'EMPTY_GEOMETRY';
	}
	if (message.includes('webgl') || message.includes('context')) return 'WEBGL_ERROR';
	if (message.includes('invalid condition') || message.includes('invalid or non-loopback')) return 'INVALID_ARGS';
	if (
		message.includes('bomc') ||
		message.includes('glb') ||
		message.includes('gltf') ||
		message.includes('draco') ||
		message.includes('meshopt') ||
		message.includes('magic') ||
		message.includes('header') ||
		message.includes('decode') ||
		message.includes('parse') ||
		message.includes('buffer') ||
		message.includes('json')
	) {
		return 'DECODE_ERROR';
	}
	return 'UNKNOWN';
}
