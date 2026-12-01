import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { toCsv } from '../glb-baselines/src/csv';
import type { ConditionId, Manifest } from '../glb-baselines/src/manifest';
import type { TrialPlan } from '../glb-baselines/src/plan';
import { HARNESS_CONDITIONS, type HarnessConditionId, type HarnessPose } from '../../apps/benchmark/src/lib/harness/contract';
import { startHarnessServer, type HarnessServerHandle } from './serve';

export type TrialSpecEntry = {
	order: number;
	familyId: string;
	condition: HarnessConditionId;
	mode: 'cold' | 'warm';
	repeat: number;
	artifactPath: string;
	timeoutMs?: number;
	pose?: HarnessPose;
};

export type TrialSpecFile = {
	schema?: string;
	seed?: number;
	trials: TrialSpecEntry[];
};

export type RunOptions = {
	outDir: string;
	rootDir?: string;
	manifestPath?: string;
	planPath?: string;
	specPath?: string;
	entries?: TrialSpecEntry[];
	tempDir?: string;
	appDir?: string;
	channel?: 'chromium' | 'chrome';
	executablePath?: string;
	headless?: boolean;
	swiftshader?: boolean;
	timeoutMs?: number;
	width?: number;
	height?: number;
	requireVisible?: boolean;
	recordFailures?: boolean;
	prepare?: boolean;
	allowNonD?: boolean;
	maxMinutes?: number;
	resume?: boolean;
};

export type TrialReceipt = {
	schema: 'sibambo-load-receipt-v1';
	order: number;
	familyId: string;
	condition: HarnessConditionId;
	mode: 'cold' | 'warm';
	repeat: number;
	status: 'ready' | 'failed';
	failureReason: string | null;
	error: string | null;
	bytes: number | null;
	fetchMs: number | null;
	decodeToFmfMs: number | null;
	fmfMs: number | null;
	fmfToReadyMs: number | null;
	readyMs: number | null;
	totalMs: number | null;
	renderer: string | null;
	pipeline: string | null;
	buildId: string | null;
	browserVersion: string;
	channel: string;
	headless: boolean;
	visibilityAtStart: string | null;
	visibilityAtReady: string | null;
	startedAt: string;
	finishedAt: string;
};

export type TrialRunReport = {
	schema: 'sibambo-load-run-report-v1';
	startedAt: string;
	finishedAt: string;
	outDir: string;
	browserVersion: string;
	channel: string;
	headless: boolean;
	totalTrials: number;
	readyTrials: number;
	failedTrials: number;
	stoppedEarly?: boolean;
	stopReason?: string | null;
	buildIdentity: Record<string, unknown>;
	xktBuildId: string;
	receipts: TrialReceipt[];
};

const DEFAULT_TIMEOUT_MS = 300_000;
const DEFAULT_WIDTH = 1280;
const DEFAULT_HEIGHT = 720;

export function assertWindowsDPath(targetPath: string, label: string, allowNonD = false): string {
	const resolved = resolve(targetPath);
	if (process.platform === 'win32' && !allowNonD) {
		if (!/^D:[\\/]/i.test(resolved)) {
			throw new Error(`${label} must reside on D: on Windows (got ${resolved}). Pass --allow-non-d only for test harnesses.`);
		}
	}
	return resolved;
}

function defaultTempDir(allowNonD = false): string {
	if (process.platform === 'win32' && !allowNonD) {
		return 'D:\\projects\\sibambo\\scratch\\load-harness';
	}
	return resolve(process.env.TMPDIR ?? process.env.TEMP ?? '/tmp', 'sibambo-load-harness');
}

function resolveArtifactTarget(rawPath: string, rootDir: string | undefined): string {
	if (isAbsolute(rawPath)) return resolve(rawPath);
	if (!rootDir) return resolve(rawPath);
	return resolve(join(rootDir, rawPath));
}

export function resolvePlanEntries(options: {
	planPath?: string;
	manifestPath?: string;
	specPath?: string;
	entries?: TrialSpecEntry[];
	rootDir?: string;
	timeoutMs?: number;
}): { seed: number | null; entries: TrialSpecEntry[] } {
	if (options.entries) {
		return { seed: null, entries: options.entries };
	}
	if (options.specPath) {
		const spec = JSON.parse(readFileSync(resolve(options.specPath), 'utf8')) as TrialSpecFile;
		if (!Array.isArray(spec.trials) || !spec.trials.length) {
			throw new Error(`Spec file ${options.specPath} must contain a non-empty trials array.`);
		}
		return {
			seed: typeof spec.seed === 'number' ? spec.seed : null,
			entries: spec.trials
		};
	}
	if (options.planPath && options.manifestPath) {
		const plan = JSON.parse(readFileSync(resolve(options.planPath), 'utf8')) as TrialPlan;
		const manifest = JSON.parse(readFileSync(resolve(options.manifestPath), 'utf8')) as Manifest;
		const byFamily = new Map(manifest.families.map((f) => [f.familyId, f]));
		const entries: TrialSpecEntry[] = [];
		for (const item of plan.entries) {
			const condId = item.condition as unknown as HarnessConditionId;
			if (!HARNESS_CONDITIONS.includes(condId)) {
				throw new Error(`Unsupported condition in trial plan: ${item.condition}`);
			}
			const family = byFamily.get(item.familyId);
			if (!family) throw new Error(`Plan references unknown family "${item.familyId}".`);
			let fileName: string | undefined;
			if (condId === 'xkt') {
				fileName = family.externalComparators?.xkt?.artifact?.fileName;
			} else if (condId === 'glb-meshopt-gt') {
				const meshoptName = family.conditions['glb-meshopt']?.artifact?.fileName;
				const stdName = family.conditions['glb-standard']?.artifact?.fileName;
				if (meshoptName) {
					fileName = meshoptName.replace(/standard\.meshopt\.glb$/i, 'standard.meshopt-gt.glb');
				} else if (stdName) {
					fileName = stdName.replace(/(?:glb[\\/])?standard\.glb$/i, 'glb/standard.meshopt-gt.glb');
				}
			} else {
				fileName = family.conditions[condId as ConditionId]?.artifact?.fileName;
			}
			if (!fileName) {
				throw new Error(`Family ${item.familyId} has no PASS artifact path for condition ${condId}.`);
			}
			entries.push({
				order: item.order,
				familyId: item.familyId,
				condition: condId,
				mode: item.mode,
				repeat: item.repeat,
				artifactPath: fileName,
				timeoutMs: options.timeoutMs
			});
		}
		return { seed: plan.seed, entries };
	}
	throw new Error('Provide either --spec <file> or both --plan <file> and --manifest <file>.');
}

export const TRIALS_CSV_HEADERS = [
	'order',
	'familyId',
	'condition',
	'mode',
	'repeat',
	'status',
	'failureReason',
	'error',
	'bytes',
	'fetchMs',
	'decodeToFmfMs',
	'fmfMs',
	'fmfToReadyMs',
	'readyMs',
	'totalMs',
	'renderer',
	'pipeline',
	'buildId',
	'browserVersion',
	'channel',
	'headless',
	'visibilityAtStart',
	'visibilityAtReady',
	'startedAt',
	'finishedAt'
] as const;

export function receiptsToCsv(receipts: TrialReceipt[]): string {
	return toCsv(
		TRIALS_CSV_HEADERS,
		receipts.map((row) => TRIALS_CSV_HEADERS.map((key) => row[key]))
	);
}

function buildTrialUrl(
	origin: string,
	artifactKey: string,
	entry: TrialSpecEntry,
	width: number,
	height: number,
	defaultTimeoutMs: number
): string {
	const src = `/api/harness/artifacts/${encodeURIComponent(artifactKey)}`;
	const params = new URLSearchParams({
		condition: entry.condition,
		src,
		timeoutMs: String(entry.timeoutMs ?? defaultTimeoutMs),
		w: String(width),
		h: String(height),
		warm: entry.mode === 'warm' ? '1' : '0'
	});
	if (entry.pose) {
		params.set('pose', JSON.stringify(entry.pose));
	}
	if (entry.condition === 'xkt') {
		return `${origin}/xkt-harness/index.html?${params.toString()}`;
	}
	return `${origin}/harness?${params.toString()}`;
}

type BrowserTrialResult = {
	status: 'ready' | 'failed';
	failureReason?: string | null;
	error?: string | null;
	bytes?: number | null;
	fetchMs?: number | null;
	decodeToFmfMs?: number | null;
	fmfMs?: number | null;
	fmfToReadyMs?: number | null;
	readyMs?: number | null;
	totalMs?: number | null;
	renderer?: string | null;
	pipeline?: string | null;
	buildId?: string | null;
	visibilityAtStart?: string | null;
	visibilityAtReady?: string | null;
};

async function runSinglePageTrial(page: Page, url: string, timeoutMs: number): Promise<BrowserTrialResult> {
	let rejectBoot!: (err: Error) => void;
	const bootError = new Promise<never>((_resolve, reject) => {
		rejectBoot = reject;
	});
	const onPageError = (err: Error) => {
		page
			.evaluate(() => Boolean((window as unknown as { __trial?: unknown }).__trial))
			.then((hasTrial) => {
				if (!hasTrial) {
					rejectBoot(new Error(`Page boot error before harness mounted: ${err.message}`));
				}
			})
			.catch(() => {
				rejectBoot(new Error(`Page boot error before harness mounted: ${err.message}`));
			});
	};
	page.on('pageerror', onPageError);
	try {
		await page.goto(url, { waitUntil: 'domcontentloaded' });
		await Promise.race([
			page.waitForFunction(
				() => {
					const w = window as unknown as { __trial?: { status?: string } };
					return Boolean(w.__trial && w.__trial.status && w.__trial.status !== 'loading');
				},
				undefined,
				{ timeout: timeoutMs + 15_000 }
			),
			bootError
		]);
		return page.evaluate(() => (window as unknown as { __trial: BrowserTrialResult }).__trial);
	} finally {
		page.off('pageerror', onPageError);
	}
}

export async function runLoadTrials(options: RunOptions): Promise<TrialRunReport> {
	const allowNonD = options.allowNonD ?? false;
	const outDir = assertWindowsDPath(options.outDir, '--out', allowNonD);
	const tempBase = assertWindowsDPath(options.tempDir ?? defaultTempDir(allowNonD), '--temp-dir', allowNonD);
	mkdirSync(outDir, { recursive: true });
	mkdirSync(tempBase, { recursive: true });

	const prevTemp = process.env.TEMP;
	const prevTmp = process.env.TMP;
	process.env.TEMP = tempBase;
	process.env.TMP = tempBase;

	const defaultTimeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const width = options.width ?? DEFAULT_WIDTH;
	const height = options.height ?? DEFAULT_HEIGHT;
	const headless = options.headless ?? true;
	const channel = options.channel ?? 'chromium';

	const { entries } = resolvePlanEntries({
		planPath: options.planPath,
		manifestPath: options.manifestPath,
		specPath: options.specPath,
		entries: options.entries,
		rootDir: options.rootDir,
		timeoutMs: defaultTimeoutMs
	});

	if (!entries.length) {
		throw new Error('Trial list is empty.');
	}

	const artifacts: Record<string, string> = {};
	const keyByTrialIndex = new Map<number, string>();
	entries.forEach((entry, idx) => {
		if (!HARNESS_CONDITIONS.includes(entry.condition)) {
			throw new Error(`Invalid condition at index ${idx}: ${entry.condition}`);
		}
		const abs = resolveArtifactTarget(entry.artifactPath, options.rootDir);
		if (!existsSync(abs)) {
			throw new Error(`Missing planned artifact for trial #${entry.order} (${entry.familyId}/${entry.condition}): ${abs}`);
		}
		const safeKey = `${entry.familyId}--${entry.condition}--${idx}`;
		artifacts[safeKey] = options.rootDir ? entry.artifactPath : abs;
		keyByTrialIndex.set(idx, safeKey);
	});

	let server: HarnessServerHandle | null = null;
	let browser: Browser | null = null;
	const runStartedEpoch = Date.now();
	const runStartedAt = new Date(runStartedEpoch).toISOString();
	const maxMs = typeof options.maxMinutes === 'number' && options.maxMinutes >= 0 ? options.maxMinutes * 60_000 : null;
	const jsonlPath = join(outDir, 'trial-receipts.jsonl');
	const resumedReadyByOrder = new Map<number, TrialReceipt>();
	if (options.resume && existsSync(jsonlPath)) {
		const rawLines = readFileSync(jsonlPath, 'utf8')
			.split(/\r?\n/)
			.map((l) => l.trim())
			.filter(Boolean);
		for (const line of rawLines) {
			const rec = JSON.parse(line) as TrialReceipt;
			if (rec && typeof rec.order === 'number' && rec.status === 'ready') {
				resumedReadyByOrder.set(rec.order, rec);
			}
		}
		const seedLines = [...resumedReadyByOrder.values()]
			.sort((a, b) => a.order - b.order)
			.map((r) => JSON.stringify(r))
			.join('\n');
		writeFileSync(jsonlPath, seedLines ? seedLines + '\n' : '');
	} else {
		writeFileSync(jsonlPath, '');
	}

	const pendingIndices = entries
		.map((entry, idx) => ({ entry, idx }))
		.filter(({ entry }) => !resumedReadyByOrder.has(entry.order));

	try {
		server = await startHarnessServer({
			port: 0,
			root: options.rootDir,
			artifacts,
			appDir: options.appDir,
			tempDir: tempBase,
			prepare: options.prepare
		});

		const launchArgs: string[] = [];
		if (options.swiftshader ?? headless) {
			launchArgs.push('--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist');
		}
		if (!headless) {
			launchArgs.push('--disable-extensions', '--no-first-run', '--no-default-browser-check');
		}

		browser = await chromium.launch({
			headless,
			...(channel === 'chrome' && !options.executablePath ? { channel: 'chrome' } : {}),
			...(options.executablePath ? { executablePath: options.executablePath } : {}),
			args: launchArgs
		});
		const browserVersion = browser.version();
		const newReceipts: TrialReceipt[] = [];
		let stoppedEarly = false;
		let stopReason: string | null = null;

		for (const { entry, idx: i } of pendingIndices) {
			if (maxMs !== null && newReceipts.length > 0 && Date.now() - runStartedEpoch >= maxMs) {
				stoppedEarly = true;
				stopReason = `Stopped early after exceeding --max-minutes=${options.maxMinutes}. Re-run with --resume.`;
				break;
			}
			const artifactKey = keyByTrialIndex.get(i)!;
			const trialTimeout = entry.timeoutMs ?? defaultTimeoutMs;
			const url = buildTrialUrl(server.origin, artifactKey, entry, width, height, defaultTimeoutMs);
			const startedAt = new Date().toISOString();

			let context: BrowserContext | null = null;
			let obs: BrowserTrialResult | null = null;
			let overrideFailureReason: string | null = null;
			let overrideError: string | null = null;

			try {
				context = await browser.newContext({ viewport: { width, height } });
				if (entry.mode === 'warm') {
					const warmupUrl = buildTrialUrl(server.origin, artifactKey, { ...entry, mode: 'cold' }, width, height, defaultTimeoutMs);
					const warmupPage = await context.newPage();
					try {
						const warmupObs = await runSinglePageTrial(warmupPage, warmupUrl, trialTimeout);
						if (warmupObs.status !== 'ready') {
							overrideFailureReason = 'WARMUP_FAILED';
							overrideError = `Warmup load failed (${warmupObs.failureReason ?? 'UNKNOWN'}): ${warmupObs.error ?? 'unknown error'}`;
						}
					} finally {
						await warmupPage.close();
					}
				}

				if (!overrideFailureReason) {
					const measuredPage = await context.newPage();
					obs = await runSinglePageTrial(measuredPage, url, trialTimeout);
					if (
						options.requireVisible &&
						obs.status === 'ready' &&
						(obs.visibilityAtStart !== 'visible' || obs.visibilityAtReady !== 'visible')
					) {
						overrideFailureReason = 'VISIBILITY_FAILED';
						overrideError = `Page not visible across trial (start=${obs.visibilityAtStart}, ready=${obs.visibilityAtReady}).`;
					}
				}
			} catch (error) {
				overrideFailureReason = 'TIMEOUT';
				overrideError = (error as Error).message;
			} finally {
				await context?.close();
			}

			const finishedAt = new Date().toISOString();
			const status: 'ready' | 'failed' = !overrideFailureReason && obs?.status === 'ready' ? 'ready' : 'failed';
			const receipt: TrialReceipt = {
				schema: 'sibambo-load-receipt-v1',
				order: entry.order,
				familyId: entry.familyId,
				condition: entry.condition,
				mode: entry.mode,
				repeat: entry.repeat,
				status,
				failureReason: status === 'ready' ? null : (overrideFailureReason ?? obs?.failureReason ?? 'UNKNOWN'),
				error: status === 'ready' ? null : (overrideError ?? obs?.error ?? 'Trial failed.'),
				bytes: obs?.bytes ?? null,
				fetchMs: status === 'ready' ? (obs?.fetchMs ?? null) : null,
				decodeToFmfMs: status === 'ready' ? (obs?.decodeToFmfMs ?? null) : null,
				fmfMs: status === 'ready' ? (obs?.fmfMs ?? null) : null,
				fmfToReadyMs: status === 'ready' ? (obs?.fmfToReadyMs ?? null) : null,
				readyMs: status === 'ready' ? (obs?.readyMs ?? null) : null,
				totalMs: obs?.totalMs ?? null,
				renderer: obs?.renderer ?? null,
				pipeline: obs?.pipeline ?? null,
				buildId: obs?.buildId ?? null,
				browserVersion,
				channel,
				headless,
				visibilityAtStart: obs?.visibilityAtStart ?? null,
				visibilityAtReady: obs?.visibilityAtReady ?? null,
				startedAt,
				finishedAt
			};
			newReceipts.push(receipt);
			appendFileSync(jsonlPath, JSON.stringify(receipt) + '\n');
		}

		const receipts = [...resumedReadyByOrder.values(), ...newReceipts].sort((a, b) => a.order - b.order);

		const report: TrialRunReport = {
			schema: 'sibambo-load-run-report-v1',
			startedAt: runStartedAt,
			finishedAt: new Date().toISOString(),
			outDir,
			browserVersion,
			channel,
			headless,
			totalTrials: receipts.length,
			readyTrials: receipts.filter((r) => r.status === 'ready').length,
			failedTrials: receipts.filter((r) => r.status === 'failed').length,
			stoppedEarly,
			stopReason,
			buildIdentity: server.buildIdentity,
			xktBuildId: server.xktBuildId,
			receipts
		};
		writeFileSync(join(outDir, 'trials-summary.json'), JSON.stringify(report, null, 2) + '\n');
		writeFileSync(join(outDir, 'trials.csv'), receiptsToCsv(receipts));

		if (!options.recordFailures && report.failedTrials > 0) {
			throw new Error(`${report.failedTrials} of ${report.totalTrials} trials failed under strict mode.`);
		}
		return report;
	} finally {
		await browser?.close();
		await server?.close();
		if (prevTemp === undefined) delete process.env.TEMP;
		else process.env.TEMP = prevTemp;
		if (prevTmp === undefined) delete process.env.TMP;
		else process.env.TMP = prevTmp;
	}
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const flags = new Map<string, string | true>();
	for (let i = 0; i < args.length; i += 1) {
		const item = args[i];
		if (!item.startsWith('--')) continue;
		const next = args[i + 1];
		if (next === undefined || next.startsWith('--')) flags.set(item.slice(2), true);
		else {
			flags.set(item.slice(2), next);
			i += 1;
		}
	}
	const str = (k: string) => {
		const v = flags.get(k);
		return typeof v === 'string' ? v : undefined;
	};
	const outDir = str('out');
	if (!outDir) {
		console.error('Usage: bun tooling/load-harness/run.ts (--spec <file> | --plan <file> --manifest <file>) --out <dir> [--root <dir>]');
		process.exit(2);
	}
	try {
		const report = await runLoadTrials({
			outDir,
			rootDir: str('root'),
			manifestPath: str('manifest'),
			planPath: str('plan'),
			specPath: str('spec'),
			tempDir: str('temp-dir'),
			appDir: str('app-dir'),
			channel: (str('channel') as 'chromium' | 'chrome' | undefined) ?? 'chromium',
			executablePath: str('executable-path'),
			headless: !flags.has('headed'),
			swiftshader: flags.has('swiftshader') ? true : flags.has('headed') ? false : true,
			timeoutMs: str('timeout-ms') ? Number(str('timeout-ms')) : undefined,
			width: str('w') ? Number(str('w')) : undefined,
			height: str('h') ? Number(str('h')) : undefined,
			requireVisible: flags.has('require-visible'),
			recordFailures: flags.has('record-failures'),
			prepare: flags.has('prepare'),
			allowNonD: flags.has('allow-non-d'),
			maxMinutes: str('max-minutes') ? Number(str('max-minutes')) : undefined,
			resume: flags.has('resume')
		});
		console.log(
			JSON.stringify({
				status: report.stoppedEarly ? 'partial' : 'ok',
				total: report.totalTrials,
				ready: report.readyTrials,
				failed: report.failedTrials,
				stoppedEarly: report.stoppedEarly ?? false,
				stopReason: report.stopReason ?? null,
				outDir: report.outDir
			})
		);
	} catch (error) {
		console.error((error as Error).message);
		process.exit(1);
	}
}
