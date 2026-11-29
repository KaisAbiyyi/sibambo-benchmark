import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, createReadStream, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, resolve } from 'node:path';
import { inspectXkt, type Inspection } from './inspect';
import { identify, readBytes, type FileIdentity, type PrepareReport } from './prepare';
import { PINNED_BASIS_PATH, PINS, XKT_RECIPE, XKT_TIMEOUT_MS, pinnedPackage } from './toolchain';

type ChildResult = { exitCode: number | null; timedOut: boolean; stdout: string; stderr: string; error?: string };
type Run = (node: string, args: string[], directory: string, timeout: number) => ChildResult;
const runConverter: Run = (node, args, directory, timeout) => {
	const result = spawnSync(node, args, {
		cwd: directory, timeout, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
		env: { ...process.env, TEMP: directory, TMP: directory, TMPDIR: directory }
	});
	return {
		exitCode: result.status, timedOut: (result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT',
		stdout: result.stdout ?? '', stderr: result.stderr ?? '',
		error: result.error?.message ?? (result.signal ? `Stopped by ${result.signal}.` : undefined)
	};
};

type ToolIdentity = {
	node: string;
	converter: string;
	loadersTextures: string;
	pako: string;
	cli: FileIdentity;
	defaultConfig: FileIdentity;
	lockfile: FileIdentity;
	basisEncoder: FileIdentity[];
};
export type ConversionReceipt = {
	schema: 'sibambo-xkt-conversion-v1'; recipeId: typeof XKT_RECIPE;
	runDirectory: string; startedAt: string; durationMs: number | null;
	status: 'PASS' | 'FAIL'; reason: string | null; timedOut: boolean; exitCode: number | null; timeoutMs: number;
	preparationReport: FileIdentity | null; standard: FileIdentity | null; prepared: FileIdentity | null;
	tex4: PrepareReport['textures'] | null; tools: ToolIdentity | null; preparationTools: PrepareReport['tools'] | null;
	command: string[]; output: FileIdentity | null; inspection: Inspection | null; invalidTextures: number | null;
};

async function fileIdentity(path: string): Promise<FileIdentity> {
	const hash = createHash('sha256');
	let bytes = 0;
	for await (const chunk of createReadStream(path)) {
		hash.update(new Uint8Array(chunk));
		bytes += chunk.length;
	}
	return { path: resolve(path), sha256: hash.digest('hex'), bytes };
}

async function requireFile(identity: FileIdentity, label: string) {
	if (!identity || typeof identity.path !== 'string' || !/^[0-9a-f]{64}$/.test(identity.sha256) ||
		!Number.isSafeInteger(identity.bytes) || identity.bytes <= 0) throw new Error(`Missing ${label} provenance.`);
	const found = await fileIdentity(identity.path);
	if (found.bytes !== identity.bytes || found.sha256 !== identity.sha256) throw new Error(`${label} does not match its preparation identity.`);
}

function readPreparation(bytes: Uint8Array): PrepareReport {
	const report = JSON.parse(new TextDecoder().decode(bytes)) as PrepareReport;
	if (report?.schema !== 'sibambo-tex4-preparation-v1' || report.recipeId !== XKT_RECIPE || !report.tools ||
		!report.textures || !Array.isArray(report.textures.report) ||
		![report.textures.total, report.textures.kept, report.textures.changed].every((n) => Number.isSafeInteger(n) && n >= 0) ||
		report.textures.total !== report.textures.kept + report.textures.changed ||
		typeof report.standard?.path !== 'string' || typeof report.prepared?.path !== 'string' ||
		resolve(report.standard.path) === resolve(report.prepared.path)) throw new Error('Invalid tex4 preparation report.');
	if (report.tools.gltfTransform !== PINS['@gltf-transform/core'] || report.tools.extensions !== PINS['@gltf-transform/extensions'] ||
		report.tools.sharp !== PINS.sharp || typeof report.tools.libvips !== 'string' || !report.tools.libvips.trim()) {
		throw new Error('Preparation toolchain does not match the tex4 recipe.');
	}
	return report;
}

export async function convertXkt(reportFile: string, outDir: string, options: { timeoutMs?: number; run?: Run } = {}): Promise<ConversionReceipt> {
	const timeoutMs = options.timeoutMs ?? XKT_TIMEOUT_MS;
	if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > XKT_TIMEOUT_MS) {
		throw new Error(`Timeout must be an integer between 1 and ${XKT_TIMEOUT_MS} ms.`);
	}
	mkdirSync(outDir, { recursive: true });
	const runDirectory = mkdtempSync(join(resolve(outDir), 'xkt-'));
	const receipt: ConversionReceipt = {
		schema: 'sibambo-xkt-conversion-v1', recipeId: XKT_RECIPE, runDirectory, startedAt: new Date().toISOString(), durationMs: null,
		status: 'FAIL', reason: null, timedOut: false, exitCode: null, timeoutMs, preparationReport: null,
		standard: null, prepared: null, tex4: null, tools: null, preparationTools: null, command: [], output: null, inspection: null, invalidTextures: null
	};
	try {
		const bytes = readBytes(reportFile);
		receipt.preparationReport = identify(reportFile, bytes);
		const report = readPreparation(bytes);
		receipt.standard = report.standard;
		receipt.prepared = report.prepared;
		receipt.tex4 = report.textures;
		receipt.preparationTools = report.tools;
		await requireFile(report.standard, 'Standard GLB');
		await requireFile(report.prepared, 'Prepared GLB');
		const converter = pinnedPackage('@xeokit/xeokit-convert', undefined, '@xeokit/xeokit-convert/convert2xkt.js');
		const loaders = pinnedPackage('@loaders.gl/textures', createRequire(converter.entry));
		const node = spawnSync('node', ['-p', 'JSON.stringify([process.execPath, process.version])'], { encoding: 'utf8', timeout: 10_000 });
		if (node.status !== 0) throw new Error('A Node.js runtime is required for the pinned xeokit converter.');
		const [nodePath, version] = JSON.parse(node.stdout) as [string, string];
		const basisDir = join(runDirectory, 'modules', 'textures', 'dist', 'libs');
		mkdirSync(basisDir, { recursive: true });
		const basisEncoder = ['basis_encoder.js', 'basis_encoder.wasm'].map((file) => {
			const source = join(loaders.directory, PINNED_BASIS_PATH, file);
			const target = join(basisDir, file);
			copyFileSync(source, target);
			const copied = identify(target, readBytes(target));
			if (copied.sha256 !== identify(source, readBytes(source)).sha256) throw new Error(`Basis asset copy differs: ${file}.`);
			return copied;
		});
		const defaultConfig = join(converter.directory, 'convert2xkt.conf.js');
		const lockfile = join(import.meta.dir, '../bun.lock');
		receipt.tools = {
			node: version, converter: converter.version, loadersTextures: loaders.version, pako: pinnedPackage('pako').version,
			cli: identify(converter.entry, readBytes(converter.entry)),
			defaultConfig: identify(defaultConfig, readBytes(defaultConfig)),
			lockfile: identify(lockfile, readBytes(lockfile)),
			basisEncoder
		};
		const output = join(runDirectory, `${basename(report.prepared.path, '.tex4.glb')}.xkt`);
		const args = [converter.entry, '-s', resolve(report.prepared.path), '-f', 'gltf', '-o', output, '-b', '-l'];
		receipt.command = [nodePath, ...args];
		const start = performance.now();
		const result = (options.run ?? runConverter)(nodePath, args, runDirectory, timeoutMs);
		receipt.durationMs = performance.now() - start;
		receipt.exitCode = result.exitCode;
		receipt.timedOut = result.timedOut;
		writeFileSync(join(runDirectory, 'xeokit-convert.log'), `--- stdout\n${result.stdout}\n--- stderr\n${result.stderr}\n`);
		if (result.timedOut) throw new Error(`DNF: exceeded ${timeoutMs / 1000} s`);
		if (result.exitCode !== 0 || result.error) throw new Error(result.error ?? `xeokit-convert exited with ${result.exitCode}.`);
		await requireFile(receipt.preparationReport, 'Preparation report');
		await requireFile(report.standard, 'Standard GLB');
		await requireFile(report.prepared, 'Prepared GLB');
		const data = readBytes(output);
		const inspected = inspectXkt(data);
		receipt.inspection = inspected;
		receipt.invalidTextures = inspected.invalidTextures;
		if (inspected.invalidTextures) throw new Error(`XKT contains ${inspected.invalidTextures} invalid KTX2 textures.`);
		if (report.textures.total && !inspected.textures) throw new Error('XKT contains zero textures from a textured preparation.');
		receipt.output = identify(output, data);
		receipt.status = 'PASS';
	} catch (error) {
		receipt.reason = error instanceof Error ? error.message : String(error);
	}
	writeFileSync(join(runDirectory, 'conversion-receipt.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
	return receipt;
}
