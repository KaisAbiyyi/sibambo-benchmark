import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { materializeHarness } from '../../xkt-baselines/src/harness-assets';
import { patchSdk } from './sdk-patch';
import { CONDITIONS, HEIGHT, WIDTH, parseKey, parseShot, type Condition, type Shot } from './shot';

/**
 * capture: model folder + viewpoints -> <out>/<model>__<condition>.png (unblinded, keep restricted) + receipts.
 * code:    those images + blinding key -> <out>/B1/B1-A.png ... Prints counts only, never the key.
 */
const [command, ...rest] = process.argv.slice(2);
const option = (name: string, fallback?: string) => {
	const index = rest.indexOf(`--${name}`);
	const value = index >= 0 ? rest[index + 1] : fallback;
	if (!value) throw new Error(`Missing --${name}.`);
	return value;
};
const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
type Artifact = { familyId: string; condition: string; path: string; sha256: string };

async function capture() {
	const root = resolve(option('root')), out = resolve(option('out')), temp = resolve(option('temp'));
	const artifacts = JSON.parse(readFileSync(option('artifacts'), 'utf8')) as Artifact[];
	const shots = JSON.parse(readFileSync(option('shots'), 'utf8')) as Record<string, Shot>;
	const conditions = option('conditions', CONDITIONS.join()).split(',') as Condition[];
	mkdirSync(out, { recursive: true });
	mkdirSync(temp, { recursive: true });
	const work = mkdtempSync(join(temp, 'study-'));
	const bundle = await Bun.build({ entrypoints: ['three-page.ts', 'xkt-page.ts'].map((name) => join(import.meta.dir, '../page', name)), outdir: join(work, 'app'), target: 'browser', format: 'esm', minify: false, define: { 'import.meta.env.DEV': 'false' }, publicPath: '/app/', naming: { asset: '[name]-[hash].[ext]' },
		// The BOMC reader names its image codecs the Vite way: a module path followed by "?url".
		plugins: [{ name: 'asset-url', setup(build) {
			build.onResolve({ filter: /\?url$/ }, ({ path, importer }) => ({ path: Bun.resolveSync(path.slice(0, -4), dirname(importer)), namespace: 'asset-url' }));
			build.onLoad({ filter: /.*/, namespace: 'asset-url' }, async ({ path }) => ({ contents: new Uint8Array(await Bun.file(path).arrayBuffer()), loader: 'file' }));
		} }] });
	if (!bundle.success) throw new AggregateError(bundle.logs, 'Page build failed.');
	// Covers the BOMC reader and viewer code as well, which the tool hash does not.
	const pageSha256 = sha256(readdirSync(join(work, 'app')).filter((name) => name.endsWith('.js')).sort().map((name) => sha256(readFileSync(join(work, 'app', name)))).join());
	materializeHarness(join(work, 'xeokit'));
	const sdk = join(work, 'xeokit', 'xeokit-sdk.es.js');
	writeFileSync(sdk, patchSdk(readFileSync(sdk, 'utf8')));
	const dracoSource = join(dirname(createRequire(import.meta.url).resolve('three')), '../examples/jsm/libs/draco/gltf');
	mkdirSync(join(work, 'draco'));
	for (const name of ['draco_wasm_wrapper.js', 'draco_decoder.wasm', 'draco_decoder.js']) copyFileSync(join(dracoSource, name), join(work, 'draco', name));

	const page = (script: string) => new Response(`<!doctype html><meta charset="utf-8"><style>html,body{margin:0;overflow:hidden}#host{width:${WIDTH}px;height:${HEIGHT}px}</style><div id="host"></div><script type="module" src="/app/${script}.js"></script>`, { headers: { 'content-type': 'text/html' } });
	const models = new Map<string, Uint8Array<ArrayBuffer>>();
	const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(request) {
		const { pathname } = new URL(request.url);
		if (pathname === '/three') return page('three-page');
		if (pathname === '/xkt') return page('xkt-page');
		if (pathname === '/favicon.ico') return new Response(null, { status: 204 });
		const model = models.get(pathname);
		if (model) return new Response(model);
		const match = pathname.match(/^\/(app|xeokit|draco)\/((?:basis\/)?[\w.-]+)$/);
		const file = match && join(work, match[1], match[2]);
		return file && existsSync(file) ? new Response(Bun.file(file)) : new Response(null, { status: 404 });
	} });
	const browser = await chromium.launch({ executablePath: option('chrome'), headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--force_high_performance_gpu'] });
	let failed = 0;
	try {
		for (const [family, value] of Object.entries(shots)) {
			const shot = parseShot(value);
			for (const condition of conditions) {
				const artifact = artifacts.find((item) => item.familyId === family && item.condition === condition);
				if (!artifact) throw new Error(`No ${condition} file for ${family}.`);
				const bytes = new Uint8Array(readFileSync(join(root, artifact.path)));
				if (sha256(bytes) !== artifact.sha256) throw new Error(`${family} ${condition} is not the frozen file.`);
				models.clear();
				models.set('/model', bytes);
				const tab = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
				const problems: string[] = [];
				tab.on('pageerror', (error) => problems.push(error.message));
				tab.on('console', (message) => { if (message.type() === 'error') problems.push(message.text()); });
				const kind = condition === 'xkt' ? 'xkt' : condition.startsWith('bomc') ? 'bomc' : 'glb';
				await tab.goto(`http://127.0.0.1:${server.port}/${kind === 'xkt' ? 'xkt' : 'three'}?${new URLSearchParams({ kind, src: '/model', shot: JSON.stringify(shot) })}`);
				let state: { status: string; error?: string; info?: unknown };
				try {
					await tab.waitForFunction(() => (window as any).__study?.status !== 'loading', null, { timeout: 600_000 });
					state = await tab.evaluate(() => (window as any).__study);
				} catch (error) { state = { status: 'failed', error: String(error) }; }
				const name = `${family}__${condition}`;
				const gpu = await tab.evaluate(() => { const gl = document.createElement('canvas').getContext('webgl2')!; const info = gl.getExtension('WEBGL_debug_renderer_info'); return gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) as string; });
				const receipt: Record<string, unknown> = { schema: 'sibambo-study-image-v1', family, condition, modelSha256: artifact.sha256, shot, width: WIDTH, height: HEIGHT, status: state.status, error: state.error, info: state.info, problems, gpu, browser: browser.version(), toolSha256, pageSha256 };
				if (state.status === 'ready') {
					const image = await tab.screenshot({ type: 'png' });
					writeFileSync(join(out, `${name}.png`), image);
					receipt.imageSha256 = sha256(image);
				} else failed += 1;
				writeFileSync(join(out, `${name}.json`), `${JSON.stringify(receipt, null, 2)}\n`);
				console.log(`${name}: ${state.status}${state.error ? ` ${state.error.slice(0, 300)}` : ''}${problems.length ? ` | ${problems.length} console problem(s): ${problems[0].slice(0, 200)}` : ''}`);
				await tab.close();
			}
		}
	} finally {
		await browser.close();
		server.stop(true);
		rmSync(work, { recursive: true, force: true });
	}
	if (failed) process.exitCode = 1;
}

function code() {
	const images = resolve(option('images')), out = resolve(option('out'));
	const rows = parseKey(readFileSync(option('key'), 'utf8')).sort((a, b) => a.code.localeCompare(b.code));
	if (existsSync(out) && readdirSync(out).length) throw new Error('Output folder is not empty.');
	const sources = rows.map((row) => {
		const base = join(images, `${row.family}__${row.condition}`);
		const bytes = readFileSync(`${base}.png`);
		const receipt = JSON.parse(readFileSync(`${base}.json`, 'utf8'));
		if (receipt.status !== 'ready' || receipt.imageSha256 !== sha256(bytes)) throw new Error('An image does not match its receipt.');
		return { row, bytes, receipt };
	});
	for (const building of new Set(rows.map((row) => row.building))) {
		const group = sources.filter((source) => source.row.building === building);
		if (new Set(group.map(({ receipt }) => JSON.stringify([receipt.shot, receipt.width, receipt.height, receipt.toolSha256, receipt.pageSha256]))).size !== 1) throw new Error(`${building} was not taken with one viewpoint and one tool.`);
	}
	for (const { row, bytes } of sources) {
		mkdirSync(join(out, row.building), { recursive: true });
		writeFileSync(join(out, row.building, `${row.code}.png`), bytes);
	}
	console.log(`${sources.length} coded images written for ${new Set(rows.map((row) => row.building)).size} buildings.`);
}

const toolFiles = ['src', 'page'].flatMap((dir) => readdirSync(join(import.meta.dir, '..', dir)).sort().map((name) => `${dir}/${name}`));
const toolSha256 = sha256(toolFiles.map((name) => `${name}\n${readFileSync(join(import.meta.dir, '..', name), 'utf8').replaceAll('\r\n', '\n')}`).join('\n'));
if (command === 'capture') await capture();
else if (command === 'code') code();
else throw new Error('Use "capture" or "code".');
