import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { startHarnessServer, type HarnessServerHandle } from '../serve';

const tempRoots: string[] = [];
const handles: HarnessServerHandle[] = [];

function makeTempDir(prefix: string): string {
	const base =
		process.platform === 'win32'
			? 'D:\\projects\\sibambo\\scratch\\wp4-test'
			: '/tmp/sibambo-wp4-test';
	mkdirSync(base, { recursive: true });
	const dir = mkdtempSync(join(base, prefix));
	tempRoots.push(dir);
	return dir;
}

afterEach(async () => {
	while (handles.length) {
		const handle = handles.pop();
		if (handle) await handle.close();
	}
	while (tempRoots.length) {
		const dir = tempRoots.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe('load-harness serve', () => {
	test('fails closed when decoders or built server are missing in a stripped appDir', async () => {
		const fakeApp = makeTempDir('missing-decoders-');
		mkdirSync(join(fakeApp, 'build'), { recursive: true });
		writeFileSync(join(fakeApp, 'build/index.js'), '');
		await expect(
			startHarnessServer({ appDir: fakeApp, prepare: false, tempDir: makeTempDir('tmp-') })
		).rejects.toThrow(/Missing decoder asset/);
	});

	test('refuses registering artifacts that escape --root or expose .skp sources', async () => {
		const root = makeTempDir('root-');
		const outside = makeTempDir('outside-');
		const insideSkp = join(root, 'model.skp');
		const outsideGlb = join(outside, 'secret.glb');
		writeFileSync(insideSkp, 'skp');
		writeFileSync(outsideGlb, 'glb');

		const appDir = resolve(import.meta.dir, '../../../apps/benchmark');
		if (!existsSync(join(appDir, 'build/index.js'))) return;

		await expect(
			startHarnessServer({
				root,
				artifacts: { ok: '../outside/secret.glb' },
				prepare: true,
				tempDir: makeTempDir('tmp-')
			})
		).rejects.toThrow(/escapes root/);

		await expect(
			startHarnessServer({
				root,
				artifacts: { skp: 'model.skp' },
				prepare: true,
				tempDir: makeTempDir('tmp-')
			})
		).rejects.toThrow(/Refusing to serve proprietary source SKP/);
	});

	test('serves health, xkt-harness, allowlisted artifacts, rejects traversal/404, and cleans up on close', async () => {
		const appDir = resolve(import.meta.dir, '../../../apps/benchmark');
		if (!existsSync(join(appDir, 'build/index.js'))) {
			throw new Error('apps/benchmark/build/index.js must be built before running serve tests.');
		}
		const root = makeTempDir('root-');
		const sample = join(root, 'sample.glb');
		writeFileSync(sample, Buffer.from('glTF-sample-bytes'));
		const tempDir = makeTempDir('srv-tmp-');

		const handle = await startHarnessServer({
			root,
			artifacts: { 'demo--glb': 'sample.glb' },
			prepare: true,
			tempDir
		});
		handles.push(handle);

		const health = await fetch(`${handle.origin}/api/harness/health`);
		expect(health.status).toBe(200);
		const healthJson = (await health.json()) as { ok: boolean; artifactKeys: string[]; xktBuildId: string };
		expect(healthJson.ok).toBe(true);
		expect(healthJson.artifactKeys).toEqual(['demo--glb']);
		expect(healthJson.xktBuildId).toMatch(/^[0-9a-f]{64}$/);

		const artRes = await fetch(`${handle.origin}/api/harness/artifacts/demo--glb`);
		expect(artRes.status).toBe(200);
		expect(artRes.headers.get('cache-control')).toContain('max-age=3600');
		expect(await artRes.text()).toBe('glTF-sample-bytes');

		const missingRes = await fetch(`${handle.origin}/api/harness/artifacts/nonexistent`);
		expect(missingRes.status).toBe(404);

		const escapeRes = await fetch(`${handle.origin}/api/harness/artifacts/..%2Fetc`);
		expect(escapeRes.status).toBe(403);

		const xktHtml = await fetch(`${handle.origin}/xkt-harness/index.html`);
		expect(xktHtml.status).toBe(200);
		expect(await xktHtml.text()).toContain('sibambo-load-trial-v2');

		const xktEscape = await fetch(`${handle.origin}/xkt-harness/..%2Fpackage.json`);
		expect(xktEscape.status).toBe(403);

		const harnessPage = await fetch(
			`${handle.origin}/harness?condition=glb-standard&src=/api/harness/artifacts/demo--glb`
		);
		expect(harnessPage.status).toBe(200);
		expect(harnessPage.headers.get('content-encoding')).toBeNull();
		const harnessHtml = await harnessPage.text();
		const moduleMatch = harnessHtml.match(/_app\/immutable\/[^"'\s)]+\.js/);
		expect(moduleMatch).toBeTruthy();
		const moduleRes = await fetch(`${handle.origin}/${moduleMatch![0]}`);
		expect(moduleRes.status).toBe(200);
		expect(moduleRes.headers.get('content-encoding')).toBeNull();
		expect((await moduleRes.text()).length).toBeGreaterThan(0);

		await handle.close();
		handles.pop();
		await expect(fetch(`${handle.origin}/api/harness/health`)).rejects.toThrow();
	});
});
