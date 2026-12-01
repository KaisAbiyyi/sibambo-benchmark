import { strict as assert } from 'node:assert';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const [harness, artifact, chromePath] = process.argv.slice(2);
if (!harness || !artifact || !chromePath) throw new Error('Expected harness directory, synthetic XKT and Chrome executable.');
const assets = new Map([
	['/index.html', [join(harness, 'index.html'), 'text/html']],
	['/build.json', [join(harness, 'build.json'), 'application/json']],
	['/xeokit-sdk.es.js', [join(harness, 'xeokit-sdk.es.js'), 'text/javascript']],
	['/basis/basis_transcoder.js', [join(harness, 'basis/basis_transcoder.js'), 'text/javascript']],
	['/basis/basis_transcoder.wasm', [join(harness, 'basis/basis_transcoder.wasm'), 'application/wasm']],
	['/synthetic.xkt', [artifact, 'application/octet-stream']]
]);
const server = createServer((request, response) => {
	const url = new URL(request.url, 'http://127.0.0.1');
	const entry = assets.get(url.pathname);
	if (!entry) {
		response.writeHead(404).end();
		return;
	}
	response.writeHead(200, { 'content-type': entry[1], 'cache-control': 'no-store' }).end(readFileSync(entry[0]));
});
await new Promise((resolve, reject) => {
	server.once('error', reject);
	server.listen(0, '127.0.0.1', resolve);
});
let context;
try {
	context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'xkt-browser-')), {
		executablePath: chromePath, headless: true, viewport: { width: 800, height: 600 },
		args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
	});
	const errors = [];
	const page = context.pages()[0];
	page.on('pageerror', (error) => errors.push(error.message));
	const base = `http://127.0.0.1:${server.address().port}/index.html?src=`;
	async function observe(name) {
		await page.goto(base + encodeURIComponent(name));
		await page.waitForFunction(() => window.__trial && window.__trial.status !== 'loading', null, { timeout: 45_000 });
		return page.evaluate(() => window.__trial);
	}
	const valid = await observe('/synthetic.xkt');
	assert.equal(valid.status, 'ready', JSON.stringify({ valid, errors }));
	assert.equal(valid.schema, 'sibambo-load-trial-v2');
	assert(valid.modelLoaded);
	assert.equal(valid.modelObjects, 4);
	assert(valid.fetchMs >= 0 && valid.fmfMs > 0 && valid.readyMs >= valid.fmfMs && valid.totalMs >= valid.readyMs);
	assert.equal(valid.bytes, readFileSync(artifact).byteLength);
	assert.equal(valid.pendingTranscodes, 0);
	assert.equal(valid.completedTranscodes, 4);
	assert.match(valid.buildId, /^[a-f0-9]{64}$/);
	const missing = await observe('/missing.xkt');
	assert.equal(missing.status, 'failed');
	assert.equal(missing.failureReason, 'FETCH_ERROR');
	assert.equal(missing.fmfMs, null);
	assert.equal(missing.readyMs, null);
	assert.match(missing.error, /HTTP 404/);
	assert.deepEqual(errors, []);
	const userAgent = await page.evaluate(() => navigator.userAgent);
	console.log(JSON.stringify({ userAgent, valid, missing }, null, 2));
} finally {
	await context?.close();
	await new Promise((resolve) => server.close(resolve));
}
