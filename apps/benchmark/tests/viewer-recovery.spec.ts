import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { installSemanticWorkerProbe, readE4WorkerRecord, readSemanticAssetProbes, readViewportDrawInfo, resetViewportDrawInfo } from './helpers/semantic-worker-probe';

const s2JcmPath = fileURLToPath(new URL('../../../../docs/worklogs/reviews/2026-09-26_E4-BOMC-001_v1.4/containers/PROJECT SBOOST 2.jcm-best-deflate.diagnostic.bomc', import.meta.url));
const s2JcmBytes = 3_354_834;
const s2JcmSha256 = '39851b73848aa42cb742e1be6230965327a41c31ec6b1051848304ac09faf637';
const s2NewBytes = 2_319_634;
const s2NewSha256 = 'df19a9f07df845661d065b98b221dbcfc53e9ec2c3efe7a11f434b7fcb0ac452';
const oracleMetadataSha256 = 'fd67eacb6773f03658f01bb786ca7770a36cf302afed31a5bea2b152f9a1908d';
const fixtureManifestSha256 = 'dd87a9556e00d92265a622f46170d2fbad7f27d19595fea34d3d338757d51aed';

type OracleMaterial = { materialIndex: number; activeSemantic: boolean; textureIndex: number | null; semantic?: { colorizeMode: number; outputRgbaSha256: string } };
type OracleMetadata = {
	schemaVersion: string; fixtureManifestSha256: string; activeSemanticMaterialCount: number;
	fixtures: Array<{ id: string; bytes: number; sha256: string; materialVersion: number; sourceTextureCount: number; activeSemanticCount: number; materials: OracleMaterial[] }>;
};

function workspaceRoot() { return path.resolve(fileURLToPath(new URL('../../../../', import.meta.url))); }

async function loadS2NewEvidence() {
	const root = workspaceRoot();
	const manifestPath = path.join(root, 'sibambo-editor', 'tooling', 'performance', 'fixtures.json');
	const manifestBytes = await readFile(manifestPath);
	expect(createHash('sha256').update(manifestBytes).digest('hex')).toBe(fixtureManifestSha256);
	const manifest = JSON.parse(manifestBytes.toString('utf8')) as { fixtures: Array<{ id: string; locator: string; bytes: number; sha256: string; expected: { materialVersion: number; sourceTextureCount: number; activeSemanticCount: number } }> };
	const fixture = manifest.fixtures.find((row) => row.id === 'S2-new');
	expect(fixture).toBeTruthy();
	const inputPath = path.resolve(root, fixture!.locator);
	const bytes = await readFile(inputPath);
	const sha256 = createHash('sha256').update(bytes).digest('hex');
	expect(bytes.byteLength).toBe(s2NewBytes);
	expect(sha256).toBe(s2NewSha256);
	expect(fixture).toMatchObject({ bytes: s2NewBytes, sha256: s2NewSha256, expected: { materialVersion: 2, sourceTextureCount: 13, activeSemanticCount: 10 } });
	const metadataPath = path.join(root, 'docs', 'worklogs', 'BOMC-MATERIALS-V2-001', '2026-10-05-viewer-recovery-run-001', 'oracle', 'metadata.json');
	const metadataBytes = await readFile(metadataPath);
	expect(createHash('sha256').update(metadataBytes).digest('hex')).toBe(oracleMetadataSha256);
	const metadata = JSON.parse(metadataBytes.toString('utf8')) as OracleMetadata;
	expect(metadata).toMatchObject({ schemaVersion: 'bomc-materials-v2-ruby-oracle-v1', fixtureManifestSha256, activeSemanticMaterialCount: 54 });
	const oracleFixture = metadata.fixtures.find((row) => row.id === 'S2-new');
	expect(oracleFixture).toBeTruthy();
	expect(oracleFixture).toMatchObject({ bytes: s2NewBytes, sha256: s2NewSha256, materialVersion: 2, sourceTextureCount: 13, activeSemanticCount: 10 });
	return { root, bytes, fileName: path.basename(inputPath), sha256, fixture: oracleFixture! };
}

function assertS2NewSemanticResult(result: NonNullable<Awaited<ReturnType<typeof readE4WorkerRecord>>>['result'], oracle: OracleMetadata['fixtures'][number], byteLength: number) {
	expect(result).not.toBeNull();
	const actual = result!;
	const activeMaterials = oracle.materials.filter((material) => material.activeSemantic);
	expect(activeMaterials).toHaveLength(10);
	expect(actual.counts?.materials).toBe(oracle.materials.length);
	expect(actual.counts?.textures).toBe(oracle.sourceTextureCount);
	expect(actual.sourceFileBytes).toBe(byteLength);
	expect(actual.texturePayloadBytes).toBeGreaterThan(0);
	expect(actual.semanticMaterials).toMatchObject({ sectionVersion: 2, activeCount: oracle.activeSemanticCount, verifiedCount: oracle.activeSemanticCount });
	expect(actual.semanticMaterials?.materialProofs).toHaveLength(oracle.activeSemanticCount);
	expect(actual.semanticMaterials?.generatedAssetCount).toBeGreaterThan(0);
	expect(actual.semanticMaterials?.generatedAssetCount).toBeLessThanOrEqual(oracle.activeSemanticCount);
	const proofs = new Map(actual.semanticMaterials!.materialProofs.map((proof) => [proof.materialIndex, proof]));
	const materialPaths = new Map(actual.materialPaths.map((material) => [material.index, material.textureAsset]));
	const assets = new Map(actual.assets.map((asset) => [asset.path, asset.bytes]));
	const activeIndices = new Set(activeMaterials.map((material) => material.materialIndex));
	for (const material of activeMaterials) {
		if (!material.semantic || material.textureIndex === null) throw new Error(`Oracle active material ${material.materialIndex} is incomplete.`);
		const proof = proofs.get(material.materialIndex);
		expect(proof).toMatchObject({ textureIndex: material.textureIndex, mode: material.semantic.colorizeMode, expectedRgbaSha256: material.semantic.outputRgbaSha256, actualRgbaSha256: material.semantic.outputRgbaSha256 });
		expect(proof!.assetPath).toMatch(/^bomc\/textures\/semantic-/);
		expect(proof!.assetPath).toBe(materialPaths.get(material.materialIndex));
		expect(assets.get(proof!.assetPath)).toBeGreaterThan(0);
		for (const metric of actual.textureMetrics.filter((row) => row.materialIndex === material.materialIndex)) expect(metric.textureAsset).toBe(proof!.assetPath);
	}
	for (const group of actual.groupPaths) {
		if (group.materialIndex !== null && activeIndices.has(group.materialIndex)) expect(group.textureAsset).toBe(proofs.get(group.materialIndex)?.assetPath);
		else if (group.textureAsset) expect(group.textureAsset.startsWith('bomc/textures/semantic-')).toBe(false);
	}
	expect(actual.groupPaths.some((group) => group.materialIndex !== null && activeIndices.has(group.materialIndex))).toBe(true);
}

async function trackPositiveWebGlDraws(page: Page) {
	await page.addInitScript(() => {
		const target = window as Window & { __sibamboPositiveDraws?: number };
		target.__sibamboPositiveDraws = 0;
		const methods: Array<[string, number[]]> = [
			['drawArrays', [2]], ['drawElements', [1]],
			['drawArraysInstanced', [2, 3]], ['drawElementsInstanced', [1, 4]]
		];
		for (const prototype of [window.WebGLRenderingContext?.prototype, window.WebGL2RenderingContext?.prototype]) {
			if (!prototype) continue;
			for (const [name, countIndices] of methods) {
				const original = (prototype as unknown as Record<string, ((...args: number[]) => void) | undefined>)[name];
				if (!original) continue;
				(prototype as unknown as Record<string, (...args: number[]) => void>)[name] = function (...args: number[]) {
					if (countIndices.every((index) => args[index] > 0)) target.__sibamboPositiveDraws = (target.__sibamboPositiveDraws ?? 0) + 1;
					return original.apply(this, args);
				};
			}
		}
	});
}

test('Benchmark S2-JCM UI imports its own worker model and keeps capture identity through orbit and scroll', async ({ page }, testInfo) => {
	test.setTimeout(120_000);
	const pageErrors: string[] = [];
	const consoleErrors: string[] = [];
	const workerRequests: string[] = [];
	page.on('pageerror', (error) => pageErrors.push(error.message));
	page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
	page.on('request', (request) => { if (request.url().toLowerCase().includes('e4-import.worker')) workerRequests.push(request.url()); });
	await trackPositiveWebGlDraws(page);

	const fixture = await readFile(s2JcmPath);
	const fixtureSha256 = createHash('sha256').update(fixture).digest('hex');
	expect(fixture.byteLength).toBe(s2JcmBytes);
	expect(fixtureSha256).toBe(s2JcmSha256);

	const buildResponse = await page.request.get('/__build.json');
	expect(buildResponse.ok()).toBeTruthy();
	const buildIdentity = await buildResponse.json();
	expect(buildIdentity).toMatchObject({ schema: 'sibambo-app-build-identity-v2', app: 'benchmark' });

	await page.goto('/capture', { waitUntil: 'networkidle' });
	await page.getByLabel('BOMC 1.2 file').setInputFiles({
		name: 'PROJECT SBOOST 2.jcm-best-deflate.diagnostic.bomc', mimeType: 'application/octet-stream', buffer: fixture
	});
	await page.getByRole('button', { name: 'Open model file' }).click();
	await expect(page.locator('.run-bar')).toContainText('Renderer ready', { timeout: 90_000 });
	const canvas = page.locator('canvas').first();
	await expect(canvas).toBeVisible();
	await expect.poll(() => page.evaluate(() => (window as Window & { __sibamboPositiveDraws?: number }).__sibamboPositiveDraws ?? 0)).toBeGreaterThan(0);
	const loadedFileName = await page.locator('.run-bar strong').innerText();
	const before = await canvas.screenshot({ path: testInfo.outputPath('benchmark-s2-jcm-before-navigation.png') });
	const bounds = await canvas.boundingBox();
	expect(bounds).not.toBeNull();
	const x = bounds!.x + bounds!.width / 2;
	const y = bounds!.y + bounds!.height / 2;

	await page.mouse.move(x, y);
	await page.mouse.down({ button: 'middle' });
	await page.mouse.move(x + 70, y + 38, { steps: 5 });
	await page.mouse.up({ button: 'middle' });
	const afterOrbit = await canvas.screenshot({ path: testInfo.outputPath('benchmark-s2-jcm-after-orbit.png') });
	expect(createHash('sha256').update(afterOrbit).digest('hex')).not.toBe(createHash('sha256').update(before).digest('hex'));

	await page.mouse.move(x - bounds!.width * 0.2, y);
	await page.mouse.wheel(0, -110);
	const afterWheel = await canvas.screenshot({ path: testInfo.outputPath('benchmark-s2-jcm-after-wheel.png') });
	expect(createHash('sha256').update(afterWheel).digest('hex')).not.toBe(createHash('sha256').update(afterOrbit).digest('hex'));
	await expect(page.locator('.run-bar strong')).toHaveText(loadedFileName);
	await expect(page.locator('.run-bar')).toContainText('Renderer ready');
	expect(workerRequests.some((url) => url.toLowerCase().includes('e4-import.worker'))).toBe(true);
	expect(pageErrors).toEqual([]);
	expect(consoleErrors).toEqual([]);

	await testInfo.attach('benchmark-build-identity.json', { body: Buffer.from(JSON.stringify(buildIdentity, null, 2)), contentType: 'application/json' });
	await testInfo.attach('s2-jcm-source-identity.json', {
		body: Buffer.from(JSON.stringify({ file: 'PROJECT SBOOST 2.jcm-best-deflate.diagnostic.bomc', bytes: fixture.byteLength, sha256: fixtureSha256, workerRequests, positiveDraws: await page.evaluate(() => (window as Window & { __sibamboPositiveDraws?: number }).__sibamboPositiveDraws ?? 0) }, null, 2)),
		contentType: 'application/json'
	});
	await testInfo.attach('benchmark-s2-jcm-before-navigation.png', { path: testInfo.outputPath('benchmark-s2-jcm-before-navigation.png'), contentType: 'image/png' });
	await testInfo.attach('benchmark-s2-jcm-after-orbit.png', { path: testInfo.outputPath('benchmark-s2-jcm-after-orbit.png'), contentType: 'image/png' });
	await testInfo.attach('benchmark-s2-jcm-after-wheel.png', { path: testInfo.outputPath('benchmark-s2-jcm-after-wheel.png'), contentType: 'image/png' });
});

test('Benchmark S2-new UI verifies semantic worker assets, keeps the committed title, and preserves the run on rejection', async ({ page }, testInfo) => {
	test.setTimeout(180_000);
	const pageErrors: string[] = [];
	const consoleErrors: string[] = [];
	const wasmResponses: Array<{ url: string; status: number }> = [];
	page.on('pageerror', (error) => pageErrors.push(error.message));
	page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
	page.on('response', (response) => { if (/\.wasm(?:[?#]|$)/i.test(response.url())) wasmResponses.push({ url: response.url(), status: response.status() }); });
	const canvasSelector = '.viewport canvas';
	await installSemanticWorkerProbe(page, canvasSelector);
	const evidence = await loadS2NewEvidence();
	const buildResponse = await page.request.get('/__build.json');
	expect(buildResponse.ok()).toBeTruthy();
	const buildIdentity = await buildResponse.json();
	expect(buildIdentity).toMatchObject({ schema: 'sibambo-app-build-identity-v2', app: 'benchmark' });

	await page.goto('/capture', { waitUntil: 'networkidle' });
	await page.getByLabel('BOMC 1.2 file').setInputFiles({ name: evidence.fileName, mimeType: 'application/octet-stream', buffer: evidence.bytes });
	await page.getByRole('button', { name: 'Open model file' }).click();
	await expect(page.locator('.run-bar')).toContainText('Renderer ready', { timeout: 120_000 });
	await expect.poll(() => page.title(), { timeout: 30_000 }).toBe('PROJECT SBOOST 2');
	const canvas = page.locator(canvasSelector);
	await expect(canvas).toBeVisible();
	await expect.poll(() => readE4WorkerRecord(page, evidence.fileName), { timeout: 60_000 }).toMatchObject({
		sourceName: evidence.fileName, inputByteLength: evidence.bytes.byteLength, transferCount: 1,
		options: { type: 'module' }, terminated: true,
		terminals: [{ type: 'complete', error: null }], idMismatches: [], errors: []
	});
	const workerRecord = await readE4WorkerRecord(page, evidence.fileName);
	if (!workerRecord?.requestId) throw new Error('Benchmark E4 worker did not expose its completed S2-new request identity.');
	expect(workerRecord.scriptURL).toContain('e4-import.worker');
	expect(workerRecord.terminals[0]?.id).toBe(workerRecord.requestId);
	assertS2NewSemanticResult(workerRecord.result, evidence.fixture, evidence.bytes.byteLength);
	const semanticAssets = await readSemanticAssetProbes(page, workerRecord.requestId);
	const expectedSemanticPaths = [...new Set([
		...workerRecord.result!.materialPaths.map((row) => row.textureAsset).filter((value): value is string => Boolean(value?.startsWith('bomc/textures/semantic-'))),
		...workerRecord.result!.groupPaths.map((row) => row.textureAsset).filter((value): value is string => Boolean(value?.startsWith('bomc/textures/semantic-')))
	])].sort();
	expect(semanticAssets.map((row) => row.path).sort()).toEqual(expectedSemanticPaths);
	expect(semanticAssets.length).toBeGreaterThan(0);
	expect(semanticAssets.every((row) => row.passed && row.bytes! > 0 && row.naturalWidth === row.expectedWidth && row.naturalHeight === row.expectedHeight)).toBe(true);
	await expect.poll(async () => (await readViewportDrawInfo(page, canvasSelector))?.total ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);
	const drawInfo = await readViewportDrawInfo(page, canvasSelector);
	expect(drawInfo).toMatchObject({ requestId: workerRecord.requestId, connected: true });
	expect(drawInfo!.cssWidth).toBeGreaterThan(0);
	expect(drawInfo!.cssHeight).toBeGreaterThan(0);
	expect(drawInfo!.pixelWidth).toBeGreaterThan(0);
	expect(drawInfo!.pixelHeight).toBeGreaterThan(0);
	expect(wasmResponses.length).toBeGreaterThan(0);
	expect(wasmResponses.every((item) => item.status === 200 && new URL(item.url).origin === new URL(page.url()).origin)).toBe(true);
	expect(pageErrors).toEqual([]);
	expect(consoleErrors).toEqual([]);

	const stableCanvas = await canvas.elementHandle();
	expect(stableCanvas).not.toBeNull();
	const corrupted = Buffer.from(evidence.bytes);
	corrupted[0] ^= 0xff;
	await resetViewportDrawInfo(page, canvasSelector);
	await page.getByLabel('BOMC 1.2 file').setInputFiles({ name: 'failed-title.bomc', mimeType: 'application/octet-stream', buffer: corrupted });
	let replacementPrompt: { type: string; message: string } | null = null;
	let replacementPromptAccepted = false;
	page.once('dialog', async (dialog) => {
		replacementPrompt = { type: dialog.type(), message: dialog.message() };
		if (dialog.type() === 'confirm' && dialog.message() === 'Replace the current unsaved observation?') {
			replacementPromptAccepted = true;
			await dialog.accept();
		} else await dialog.dismiss();
	});
	await page.getByRole('button', { name: 'Open model file' }).click();
	await expect(page.getByRole('alert')).toContainText('BOMC 1.2');
	expect(replacementPromptAccepted).toBe(true);
	expect(replacementPrompt).toEqual({ type: 'confirm', message: 'Replace the current unsaved observation?' });
	await expect.poll(() => page.title()).toBe('PROJECT SBOOST 2');
	await expect(page.locator('.run-bar strong')).toHaveText(evidence.fileName);
	await expect(page.locator('.run-bar')).toContainText('Renderer ready');
	const sameCanvas = await page.evaluate((previous) => previous === document.querySelector('.viewport canvas') && Boolean(previous?.isConnected), stableCanvas);
	expect(sameCanvas).toBe(true);
	await resetViewportDrawInfo(page, canvasSelector);
	const bounds = await canvas.boundingBox();
	expect(bounds).not.toBeNull();
	await page.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2);
	await page.mouse.down({ button: 'middle' });
	await page.mouse.move(bounds!.x + bounds!.width / 2 + 25, bounds!.y + bounds!.height / 2 + 12, { steps: 3 });
	await page.mouse.up({ button: 'middle' });
	await expect.poll(async () => (await readViewportDrawInfo(page, canvasSelector))?.total ?? 0).toBeGreaterThan(0);
	await expect.poll(() => page.title()).toBe('PROJECT SBOOST 2');

	await testInfo.attach('benchmark-build-identity.json', { body: Buffer.from(JSON.stringify(buildIdentity, null, 2)), contentType: 'application/json' });
	await testInfo.attach('s2-new-semantic-worker-proof.json', { body: Buffer.from(JSON.stringify({ fixture: { fileName: evidence.fileName, bytes: evidence.bytes.byteLength, sha256: evidence.sha256 }, worker: workerRecord, semanticAssets, drawInfo, wasmResponses, rejectedReplacement: { prompt: replacementPrompt, titlePreserved: await page.title(), runFileName: await page.locator('.run-bar strong').innerText(), sameCanvas, postErrorDraws: await readViewportDrawInfo(page, canvasSelector) } }, null, 2)), contentType: 'application/json' });
	await testInfo.attach('benchmark-s2-new-after-semantic-render.png', { body: await canvas.screenshot(), contentType: 'image/png' });
});
