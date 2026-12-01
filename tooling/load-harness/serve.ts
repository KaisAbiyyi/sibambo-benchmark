import { createHash } from 'node:crypto';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import {
	copyFileSync,
	createReadStream,
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	statSync
} from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { materializeHarness } from '../xkt-baselines/src/harness-assets';
import type { ConditionId, Manifest } from '../glb-baselines/src/manifest';

const DECODER_FILES = ['draco_wasm_wrapper.js', 'draco_decoder.wasm', 'draco_decoder.js'] as const;

export type ServeOptions = {
	port?: number;
	root?: string;
	manifestPath?: string;
	artifacts?: Record<string, string>;
	appDir?: string;
	tempDir?: string;
	prepare?: boolean;
};

export type HarnessServerHandle = {
	port: number;
	origin: string;
	buildIdentity: Record<string, unknown>;
	xktBuildId: string;
	artifactKeys: string[];
	close: () => Promise<void>;
};

type ArtifactEntry = {
	key: string;
	absPath: string;
	bytes: number;
	contentType: string;
};

const MIME_BY_EXT: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.wasm': 'application/wasm'
};

function defaultTempDir(): string {
	return process.platform === 'win32'
		? 'D:\\projects\\sibambo\\scratch\\load-harness'
		: join(resolve('/tmp'), 'sibambo-load-harness');
}

function assertNotEscaping(baseDir: string, candidatePath: string, label: string): string {
	const base = resolve(baseDir);
	const resolved = resolve(candidatePath);
	const rel = relative(base, resolved);
	if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
		throw new Error(`${label} escapes root ${base}: ${candidatePath}`);
	}
	return resolved;
}

function resolveArtifactFile(rawPath: string, rootDir: string | undefined, key: string): ArtifactEntry {
	const absPath = rootDir
		? isAbsolute(rawPath)
			? assertNotEscaping(rootDir, rawPath, `Artifact ${key}`)
			: assertNotEscaping(rootDir, join(rootDir, rawPath), `Artifact ${key}`)
		: resolve(rawPath);
	if (absPath.toLowerCase().endsWith('.skp')) {
		throw new Error(`Refusing to serve proprietary source SKP file via harness (${key}).`);
	}
	if (!existsSync(absPath)) {
		throw new Error(`Artifact ${key} missing on disk: ${absPath}`);
	}
	const stat = statSync(absPath);
	if (!stat.isFile()) {
		throw new Error(`Artifact ${key} is not a file: ${absPath}`);
	}
	return {
		key,
		absPath,
		bytes: stat.size,
		contentType: 'application/octet-stream'
	};
}

function registerManifestArtifacts(
	manifest: Manifest,
	rootDir: string,
	registry: Map<string, ArtifactEntry>
): void {
	const conditions: ConditionId[] = ['glb-standard', 'glb-meshopt', 'glb-draco', 'bomc-exact', 'bomc-visual'];
	for (const family of manifest.families) {
		for (const id of conditions) {
			const cond = family.conditions[id];
			if (cond.status === 'PASS' && cond.artifact) {
				const key = `${family.familyId}--${id}`;
				registry.set(key, resolveArtifactFile(cond.artifact.fileName, rootDir, key));
			}
		}
		if (family.externalComparators?.xkt?.status === 'PASS' && family.externalComparators.xkt.artifact) {
			const key = `${family.familyId}--xkt`;
			registry.set(key, resolveArtifactFile(family.externalComparators.xkt.artifact.fileName, rootDir, key));
		}
		const meshoptGtPath = join(rootDir, 'models', family.familyId, 'glb', 'standard.meshopt-gt.glb');
		if (existsSync(meshoptGtPath)) {
			const key = `${family.familyId}--glb-meshopt-gt`;
			registry.set(key, resolveArtifactFile(meshoptGtPath, rootDir, key));
		}
	}
}

async function allocateLoopbackPort(): Promise<number> {
	return new Promise<number>((resolvePort, reject) => {
		const probe = createServer();
		probe.once('error', reject);
		probe.listen(0, '127.0.0.1', () => {
			const addr = probe.address();
			const port = typeof addr === 'object' && addr ? addr.port : 0;
			probe.close((closeErr) => {
				if (closeErr) reject(closeErr);
				else if (port > 0) resolvePort(port);
				else reject(new Error('Failed to allocate loopback port.'));
			});
		});
	});
}

async function waitForBuildIdentity(
	innerOrigin: string,
	child: ChildProcess,
	timeoutMs = 15_000
): Promise<Record<string, unknown>> {
	const deadline = Date.now() + timeoutMs;
	let lastError = 'not ready';
	while (Date.now() < deadline) {
		if (child.exitCode !== null) {
			throw new Error(`Built benchmark server exited early with code ${child.exitCode}.`);
		}
		try {
			const response = await fetch(`${innerOrigin}/__build.json`, { cache: 'no-store' });
			if (response.ok) {
				const json = (await response.json()) as Record<string, unknown>;
				if (json.app === 'benchmark') return json;
				lastError = `unexpected app identity ${String(json.app)}`;
			} else {
				lastError = `HTTP ${response.status}`;
			}
		} catch (error) {
			lastError = (error as Error).message;
		}
		await new Promise((r) => setTimeout(r, 150));
	}
	throw new Error(`Timed out waiting for built Benchmark server (${lastError}).`);
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
	const body = JSON.stringify(payload);
	res.writeHead(status, {
		'content-type': 'application/json; charset=utf-8',
		'content-length': String(Buffer.byteLength(body)),
		'cache-control': 'no-store'
	});
	res.end(body);
}

async function proxyToInner(req: IncomingMessage, res: ServerResponse, innerOrigin: string): Promise<void> {
	const url = req.url ?? '/';
	const upstream = await fetch(`${innerOrigin}${url}`, {
		method: req.method,
		redirect: 'manual',
		headers: { 'accept-encoding': 'identity' }
	});
	const headers: Record<string, string> = {};
	upstream.headers.forEach((value, key) => {
		const lower = key.toLowerCase();
		if (
			lower === 'transfer-encoding' ||
			lower === 'connection' ||
			lower === 'content-encoding' ||
			lower === 'content-length'
		) {
			return;
		}
		headers[key] = value;
	});
	const body = Buffer.from(await upstream.arrayBuffer());
	headers['content-length'] = String(body.byteLength);
	res.writeHead(upstream.status, headers);
	res.end(req.method === 'HEAD' ? undefined : body);
}

export async function startHarnessServer(options: ServeOptions = {}): Promise<HarnessServerHandle> {
	const repoRoot = resolve(import.meta.dir, '../..');
	const appDir = resolve(options.appDir ?? join(repoRoot, 'apps/benchmark'));
	const tempBase = resolve(options.tempDir ?? defaultTempDir());
	mkdirSync(tempBase, { recursive: true });

	const decodersDir = join(appDir, 'static', 'five-way-decoders');
	if (options.prepare) {
		mkdirSync(decodersDir, { recursive: true });
		const sourceDir = join(repoRoot, 'node_modules/three/examples/jsm/libs/draco/gltf');
		for (const file of DECODER_FILES) {
			const src = join(sourceDir, file);
			if (!existsSync(src)) throw new Error(`Missing installed Three.js decoder asset: ${src}`);
			copyFileSync(src, join(decodersDir, file));
		}
	} else {
		for (const file of DECODER_FILES) {
			if (!existsSync(join(decodersDir, file))) {
				throw new Error(
					`Missing decoder asset ${join(decodersDir, file)}. Run bun tooling/five-way/prepare.ts or pass --prepare.`
				);
			}
		}
	}

	const appEntry = join(appDir, 'build', 'index.js');
	if (!existsSync(appEntry)) {
		throw new Error(`Missing built Benchmark server at ${appEntry}. Run bun run --cwd apps/benchmark build first.`);
	}

	const rootDir = options.root ? resolve(options.root) : undefined;
	const registry = new Map<string, ArtifactEntry>();
	if (options.manifestPath) {
		if (!rootDir) throw new Error('--manifest requires --root so registered artifacts stay bounded.');
		const manifest = JSON.parse(readFileSync(resolve(options.manifestPath), 'utf8')) as Manifest;
		registerManifestArtifacts(manifest, rootDir, registry);
	}
	if (options.artifacts) {
		for (const [key, rawPath] of Object.entries(options.artifacts)) {
			if (!/^[A-Za-z0-9._-]+$/.test(key)) {
				throw new Error(`Invalid artifact key "${key}". Use [A-Za-z0-9._-]+ only.`);
			}
			registry.set(key, resolveArtifactFile(rawPath, rootDir, key));
		}
	}

	const xktRunId = createHash('sha256')
		.update(`${process.pid}-${Date.now()}-${Math.random()}`)
		.digest('hex')
		.slice(0, 12);
	const xktDir = join(tempBase, `xkt-harness-${xktRunId}`);
	const xktBuild = materializeHarness(xktDir);

	const requestedPort = options.port ?? 0;
	const innerPort = await allocateLoopbackPort();
	const innerOrigin = `http://127.0.0.1:${innerPort}`;
	let child: ChildProcess | null = null;
	let facade: ReturnType<typeof createServer> | null = null;
	let publicPort = 0;

	const cleanup = async () => {
		if (facade) {
			await new Promise<void>((resolveClose) => facade!.close(() => resolveClose()));
			facade = null;
		}
		if (child && child.exitCode === null) {
			try {
				child.kill('SIGTERM');
			} catch {
				// ignore
			}
			await new Promise((r) => setTimeout(r, 300));
			if (child.exitCode === null && process.platform === 'win32' && child.pid) {
				try {
					execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
				} catch {
					// process already exited
				}
			}
			child = null;
		}
		rmSync(xktDir, { recursive: true, force: true });
	};

	try {
		facade = createServer((req, res) => {
			if (req.method !== 'GET' && req.method !== 'HEAD') {
				sendJson(res, 405, { error: 'Method not allowed; harness is GET/HEAD only.' });
				return;
			}
			const parsed = new URL(req.url ?? '/', `http://127.0.0.1:${publicPort}`);
			const pathname = parsed.pathname;

			if (pathname === '/api/harness/health') {
				sendJson(res, 200, {
					ok: true,
					origin: `http://127.0.0.1:${publicPort}`,
					buildIdentity,
					xktBuildId: xktBuild.buildId,
					artifactKeys: [...registry.keys()]
				});
				return;
			}

			if (pathname.startsWith('/api/harness/artifacts/')) {
				const rawKey = pathname.slice('/api/harness/artifacts/'.length);
				let key: string;
				try {
					key = decodeURIComponent(rawKey);
				} catch {
					sendJson(res, 400, { error: 'Malformed artifact key.' });
					return;
				}
				if (!key || key.includes('..') || key.includes('/') || key.includes('\\')) {
					sendJson(res, 403, { error: 'Invalid artifact key or path escape attempt.' });
					return;
				}
				const entry = registry.get(key);
				if (!entry) {
					sendJson(res, 404, { error: `Unknown artifact key: ${key}` });
					return;
				}
				res.writeHead(200, {
					'content-type': entry.contentType,
					'content-length': String(entry.bytes),
					'cache-control': 'private, max-age=3600'
				});
				if (req.method === 'HEAD') {
					res.end();
					return;
				}
				const stream = createReadStream(entry.absPath);
				stream.on('error', () => {
					if (!res.headersSent) sendJson(res, 500, { error: 'Failed reading artifact stream.' });
					else res.destroy();
				});
				stream.pipe(res);
				return;
			}

			if (pathname === '/xkt-harness' || pathname.startsWith('/xkt-harness/')) {
				const rawSubpath =
					pathname === '/xkt-harness' || pathname === '/xkt-harness/'
						? 'index.html'
						: pathname.slice('/xkt-harness/'.length);
				if (rawSubpath.includes('..')) {
					sendJson(res, 403, { error: 'Path traversal forbidden.' });
					return;
				}
				const base = resolve(xktDir);
				const resolved = resolve(join(base, rawSubpath));
				if (resolved !== base && !resolved.startsWith(base + sep)) {
					sendJson(res, 403, { error: 'Path traversal forbidden.' });
					return;
				}
				if (!existsSync(resolved) || !statSync(resolved).isFile()) {
					sendJson(res, 404, { error: 'Missing XKT harness asset.' });
					return;
				}
				const ext = extname(resolved).toLowerCase();
				const bytes = readFileSync(resolved);
				const noStore = rawSubpath === 'index.html' || rawSubpath === 'build.json';
				res.writeHead(200, {
					'content-type': MIME_BY_EXT[ext] ?? 'application/octet-stream',
					'content-length': String(bytes.byteLength),
					'cache-control': noStore ? 'no-store' : 'private, max-age=3600'
				});
				res.end(req.method === 'HEAD' ? undefined : bytes);
				return;
			}

			proxyToInner(req, res, innerOrigin).catch((error) => {
				if (!res.headersSent) {
					sendJson(res, 502, { error: `Upstream proxy failed: ${(error as Error).message}` });
				} else {
					res.destroy();
				}
			});
		});

		await new Promise<void>((resolveListen, reject) => {
			facade!.once('error', reject);
			facade!.listen(requestedPort, '127.0.0.1', () => resolveListen());
		});
		const addr = facade.address();
		publicPort = typeof addr === 'object' && addr ? addr.port : 0;
		if (!publicPort) throw new Error('Failed to bind facade port.');

		const nodeBinary =
			process.env.NODE_BINARY ??
			(typeof Bun !== 'undefined' ? Bun.which('node') : null) ??
			(process.platform === 'win32' && existsSync('C:\\Program Files\\nodejs\\node.exe')
				? 'C:\\Program Files\\nodejs\\node.exe'
				: 'node');
		child = spawn(nodeBinary, [appEntry], {
			cwd: appDir,
			env: {
				...process.env,
				HOST: '127.0.0.1',
				PORT: String(innerPort),
				ORIGIN: `http://127.0.0.1:${publicPort}`,
				TEMP: tempBase,
				TMP: tempBase
			},
			stdio: ['ignore', 'pipe', 'pipe']
		});
		child.stdout?.resume();
		child.stderr?.resume();

		const buildIdentity = await waitForBuildIdentity(innerOrigin, child);
		let closed = false;
		return {
			port: publicPort,
			origin: `http://127.0.0.1:${publicPort}`,
			buildIdentity,
			xktBuildId: xktBuild.buildId,
			artifactKeys: [...registry.keys()],
			close: async () => {
				if (closed) return;
				closed = true;
				await cleanup();
			}
		};
	} catch (error) {
		await cleanup();
		throw error;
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
	const portStr = typeof flags.get('port') === 'string' ? (flags.get('port') as string) : '0';
	const port = Number(portStr);
	if (!Number.isInteger(port) || port < 0 || port > 65535) {
		console.error(`Invalid --port: ${portStr}`);
		process.exit(2);
	}
	const handle = await startHarnessServer({
		port,
		root: typeof flags.get('root') === 'string' ? (flags.get('root') as string) : undefined,
		manifestPath: typeof flags.get('manifest') === 'string' ? (flags.get('manifest') as string) : undefined,
		appDir: typeof flags.get('app-dir') === 'string' ? (flags.get('app-dir') as string) : undefined,
		tempDir: typeof flags.get('temp-dir') === 'string' ? (flags.get('temp-dir') as string) : undefined,
		prepare: flags.has('prepare')
	});
	console.log(JSON.stringify({ status: 'listening', origin: handle.origin, port: handle.port, artifacts: handle.artifactKeys.length }));
	const stop = async () => {
		await handle.close();
		process.exit(0);
	};
	process.on('SIGINT', stop);
	process.on('SIGTERM', stop);
}
