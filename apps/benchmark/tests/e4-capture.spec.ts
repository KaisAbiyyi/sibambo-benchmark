import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { E4_PROVENANCE_POLICY_V1 } from '@sibambo/provenance/policies/e4-v1';
import { makeTinyBomc12 } from '../../../tooling/test-fixtures/tiny-bomc';
import { delayViewportMount, releaseViewportAdapter, viewportAdapterRequestCount, waitForViewportMount } from './helpers/delayed-viewport-mount';

async function loadTinyE4(page: Page, modelId: string, navigate = true) {
	const bytes = Buffer.from(makeTinyBomc12());
	const artifactSha256 = createHash('sha256').update(bytes).digest('hex');
	const provenance = {
		schema: 'sibambo-research-provenance-v1', engine: 'e4',
		artifact: { sha256: artifactSha256, bytes: bytes.length, format: 'bomc-1.2', profile: 'exact' },
		producer: { label: 'Synthetic browser capture fixture', sourceTreeSha256: E4_PROVENANCE_POLICY_V1.producer.sourceTreeSha256![0] },
		model: { id: modelId },
		capture: { id: `${modelId}-capture`, exportedAt: new Date().toISOString(), evidence: 'Generated structural test fixture; not an exporter capture.', method: 'operator-attested' }
	};
	if (navigate) await page.goto('/capture');
	await page.getByLabel('BOMC 1.2 file').setInputFiles({ name: `${modelId}.bomc`, mimeType: 'application/octet-stream', buffer: bytes });
	await page.getByLabel('Provenance sidecar').setInputFiles({ name: `${modelId}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(provenance)) });
	await page.getByRole('button', { name: 'Verify and load' }).click();
	await expect(page.locator('.run-bar strong')).toHaveText(modelId, { timeout: 30000 });
	await expect(page.locator('.run-bar')).toContainText('Renderer ready', { timeout: 30000 });
}

test('mobile E4 capture keeps the primary save and viewport recovery controls in reach', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/capture');
	const initialChunks = await page.evaluate(() => performance.getEntriesByType('resource')
		.filter((resource) => resource.name.includes('/_app/immutable/chunks/') && resource.name.endsWith('.js'))
		.map((resource) => resource.name));
	await loadTinyE4(page, 'mobile-e4-controls', false);
	const loadedViewportChunks = await page.evaluate((initial) => performance.getEntriesByType('resource')
		.filter((resource) => resource.name.includes('/_app/immutable/chunks/') && resource.name.endsWith('.js'))
		.filter((resource) => !initial.includes(resource.name))
		.map((resource) => resource.name), initialChunks);
	expect(loadedViewportChunks.length, 'the viewport code should load only after the artifact is admitted').toBeGreaterThan(0);
	await expect(page.getByText('Touch controls: one finger rotates · two fingers pan and zoom.')).toBeVisible();
	for (const label of ['Capture and save', 'Fit']) {
		const control = page.getByRole('button', { name: label, exact: true });
		const box = await control.boundingBox();
		expect(box?.height).toBeGreaterThanOrEqual(44);
	}
	const more = page.locator('.toolbar-more');
	await more.locator(':scope > summary').click();
	for (const label of ['Top', 'Front', 'Iso', 'Download JSON', 'Unload']) {
		const control = more.getByRole('button', { name: label, exact: true });
		await expect(control).toBeVisible();
		const box = await control.boundingBox();
		expect(box?.height).toBeGreaterThanOrEqual(44);
	}
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	expect(overflow).toBeLessThanOrEqual(1);

	for (const viewportSize of [
		{ width: 320, height: 720 },
		{ width: 390, height: 844 },
		{ width: 430, height: 932 },
		{ width: 768, height: 1024 },
		{ width: 844, height: 390 }
	]) {
		await page.setViewportSize(viewportSize);
		await expect(page.locator('.viewport canvas')).toBeVisible();
		const currentOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
		expect(currentOverflow, `${viewportSize.width}×${viewportSize.height} loaded E4 page overflow`).toBeLessThanOrEqual(1);
		for (const label of ['Capture and save', 'Fit']) {
			const box = await page.getByRole('button', { name: label, exact: true }).boundingBox();
			expect(box?.width, `${label} width at ${viewportSize.width}×${viewportSize.height}`).toBeGreaterThanOrEqual(44);
			expect(box?.height, `${label} height at ${viewportSize.width}×${viewportSize.height}`).toBeGreaterThanOrEqual(44);
		}
	}
});

test('unsaved mobile E4 capture is preserved when route navigation is cancelled', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await loadTinyE4(page, 'mobile-unsaved-route-run');
	await page.evaluate(() => {
		window.sessionStorage.removeItem('mobile-route-guard-message');
		Object.defineProperty(window, 'confirm', { configurable: true, value: (message: string) => {
			window.sessionStorage.setItem('mobile-route-guard-message', message);
			return false;
		} });
	});
	await page.getByRole('navigation', { name: 'Benchmark mobile navigation' }).getByRole('link', { name: 'Dataset', exact: true }).click();
	await expect(page).toHaveURL(/\/capture$/);
	await expect.poll(() => page.evaluate(() => window.sessionStorage.getItem('mobile-route-guard-message'))).toContain('unsaved observation');
	await expect(page.locator('.run-bar strong')).toHaveText('mobile-unsaved-route-run');
	await expect(page.getByRole('button', { name: 'Capture and save', exact: true })).toBeVisible();

	await page.getByRole('button', { name: 'Capture and save', exact: true }).click();
	await expect(page.locator('.notice')).toContainText('Saved observation');
	await page.getByRole('navigation', { name: 'Benchmark mobile navigation' }).getByRole('link', { name: 'Dataset', exact: true }).click();
	await expect(page).toHaveURL('/');
});

test('loaded Benchmark viewport responds to touch orbit, pan, pinch, and page scroll outside the canvas', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await loadTinyE4(page, 'mobile-touch-gestures');
	const canvas = page.locator('.viewport canvas');
	await expect(canvas).toBeVisible();
	await expect.poll(() => canvas.evaluate((element) => getComputedStyle(element).touchAction)).toBe('none');
	const touch = await page.context().newCDPSession(page);
	const bounds = await canvas.boundingBox();
	expect(bounds).not.toBeNull();
	const imageHash = async () => createHash('sha256').update(await canvas.screenshot()).digest('hex');
	const orbitBefore = await imageHash();
	const centerX = bounds!.x + bounds!.width * 0.5;
	const centerY = bounds!.y + bounds!.height * 0.5;
	const orbitStart = { x: bounds!.x + bounds!.width * 0.7, y: centerY, id: 0 };
	await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [orbitStart] });
	await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...orbitStart, x: orbitStart.x + 48, y: orbitStart.y - 20 }] });
	await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	await expect.poll(imageHash).not.toBe(orbitBefore);
	const panBefore = await imageHash();
	await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: centerX - 28, y: centerY, id: 0 }, { x: centerX + 28, y: centerY, id: 1 }] });
	await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: centerX - 4, y: centerY + 16, id: 0 }, { x: centerX + 52, y: centerY + 16, id: 1 }] });
	await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	await expect.poll(imageHash).not.toBe(panBefore);
	const pinchBefore = await imageHash();
	await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: centerX - 30, y: centerY, id: 0 }, { x: centerX + 30, y: centerY, id: 1 }] });
	await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: centerX - 55, y: centerY, id: 0 }, { x: centerX + 55, y: centerY, id: 1 }] });
	await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	await expect.poll(imageHash).not.toBe(pinchBefore);

	await page.evaluate(() => window.scrollTo(0, 0));
	const runBar = await page.locator('.run-bar').boundingBox();
	expect(runBar).not.toBeNull();
	const scrollBefore = await page.evaluate(() => window.scrollY);
	const viewportWidth = await page.evaluate(() => window.innerWidth);
	const scrollX = viewportWidth - 12;
	const scrollY = runBar!.y + Math.min(20, runBar!.height / 2);
	await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: scrollX, y: scrollY, id: 0 }] });
	await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: scrollX, y: scrollY - 80, id: 0 }] });
	await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrollBefore);
	await touch.detach();
});

async function downloadObservation(page: Page) {
	const pending = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Download JSON' }).click();
	const download = await pending;
	return JSON.parse((await readFile((await download.path())!, 'utf8')).toString()) as {
		id: string; loadAttemptId?: string; screenshot: string | null; renderer: { camera: unknown } | null;
		measurements: Record<string, number | string | boolean | null>;
		diagnostics: { measurementDefinitions?: Record<string, string> };
	};
}

test('admits a hash-bound E4 artifact and parses it in the app worker', async ({ page }) => {
	const bytes = Buffer.from(makeTinyBomc12());
	const artifactSha256 = createHash('sha256').update(bytes).digest('hex');
	const sourceTreeSha256 = E4_PROVENANCE_POLICY_V1.producer.sourceTreeSha256![0];
	const provenance = {
		schema: 'sibambo-research-provenance-v1', engine: 'e4',
		artifact: { sha256: artifactSha256, bytes: bytes.length, format: 'bomc-1.2', profile: 'exact' },
		producer: { label: 'Synthetic browser worker fixture', sourceTreeSha256 },
		model: { id: 'tiny-browser-test' },
		capture: { id: 'tiny-browser-worker-flow', exportedAt: new Date().toISOString(), evidence: 'Generated structural test fixture; not an exporter capture.', method: 'operator-attested' }
	};

	await page.goto('/capture');
	await page.getByLabel('BOMC 1.2 file').setInputFiles({ name: 'tiny-browser-test.bomc', mimeType: 'application/octet-stream', buffer: bytes });
	await page.getByLabel('Provenance sidecar').setInputFiles({ name: 'tiny-browser-test.provenance.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(provenance)) });
	await page.getByRole('button', { name: 'Verify and load' }).click();
	await expect(page.getByText('tiny-browser-test', { exact: true })).toBeVisible({ timeout: 30000 });
	await expect(page.getByText(/1 faces/)).toBeVisible();
	await expect(page.getByRole('alert')).toHaveCount(0);
});

test('rejects another engine before dispatching the E4 worker', async ({ page }) => {
	const bytes = Buffer.from(makeTinyBomc12());
	const artifactSha256 = createHash('sha256').update(bytes).digest('hex');
	const provenance = {
		schema: 'sibambo-research-provenance-v1', engine: 'e3',
		artifact: { sha256: artifactSha256, bytes: bytes.length, format: 'cleanpkg', profile: 'cleanpkg' },
		producer: { label: 'Wrong-engine test input', commitSha: 'd245b6873a992c87f7647c6b816c13e6ab7815e0' },
		model: { id: 'wrong-engine' },
		capture: { id: 'wrong-engine-capture', exportedAt: new Date().toISOString(), evidence: 'Structural rejection test.', method: 'operator-attested' }
	};

	await page.goto('/capture');
	await page.getByLabel('BOMC 1.2 file').setInputFiles({ name: 'mislabelled.bomc', mimeType: 'application/octet-stream', buffer: bytes });
	await page.getByLabel('Provenance sidecar').setInputFiles({ name: 'mislabelled.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(provenance)) });
	await page.getByRole('button', { name: 'Verify and load' }).click();
	await expect(page.getByRole('alert')).toContainText('Wrong engine: this route accepts E4 only');
	await expect(page.getByText('wrong-engine', { exact: true })).toHaveCount(0);
});

test('keeps the loaded model when a bounded sidecar read or replacement artifact fails', async ({ page }) => {
	const modelId = 'preserved-e4-after-replacement-failure';
	await loadTinyE4(page, modelId);
	const oversizedSidecar = Buffer.alloc(4 * 1024 * 1024 + 1, 0x20);
	await page.getByLabel('BOMC 1.2 file').setInputFiles({ name: 'replacement.bomc', mimeType: 'application/octet-stream', buffer: Buffer.from('invalid') });
	await page.getByLabel('Provenance sidecar').setInputFiles({ name: 'oversized.provenance.json', mimeType: 'application/json', buffer: oversizedSidecar });
	await page.getByRole('button', { name: 'Verify and load' }).click();
	await expect(page.getByRole('alert')).toContainText('4 MiB');
	await expect(page.locator('.run-bar strong')).toHaveText(modelId);

	const invalidBytes = Buffer.from('not a BOMC artifact');
	const invalidProvenance = {
		schema: 'sibambo-research-provenance-v1', engine: 'e4',
		artifact: { sha256: createHash('sha256').update(invalidBytes).digest('hex'), bytes: invalidBytes.length, format: 'bomc-1.2', profile: 'exact' },
		producer: { label: 'Synthetic invalid replacement fixture', sourceTreeSha256: E4_PROVENANCE_POLICY_V1.producer.sourceTreeSha256![0] },
		model: { id: 'invalid-replacement' },
		capture: { id: 'invalid-replacement', exportedAt: new Date().toISOString(), evidence: 'Generated structural rejection fixture.', method: 'operator-attested' }
	};
	await page.getByLabel('BOMC 1.2 file').setInputFiles({ name: 'invalid-replacement.bomc', mimeType: 'application/octet-stream', buffer: invalidBytes });
	await page.getByLabel('Provenance sidecar').setInputFiles({ name: 'invalid-replacement.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(invalidProvenance)) });
	await page.getByRole('button', { name: 'Verify and load' }).click();
	await expect(page.getByRole('alert')).toContainText('BOMC 1.2');
	await expect(page.locator('.run-bar strong')).toHaveText(modelId);
	await expect(page.locator('.viewport canvas')).toHaveCount(1);
});

test('cancelling a delayed E4 viewport clears the run and allows a later load', async ({ page }) => {
	await delayViewportMount(page);
	const bytes = Buffer.from(makeTinyBomc12());
	const artifactSha256 = createHash('sha256').update(bytes).digest('hex');
	const modelId = 'delayed-e4-cancel-test';
	const provenance = {
		schema: 'sibambo-research-provenance-v1', engine: 'e4',
		artifact: { sha256: artifactSha256, bytes: bytes.length, format: 'bomc-1.2', profile: 'exact' },
		producer: { label: 'Synthetic delayed-mount fixture', sourceTreeSha256: E4_PROVENANCE_POLICY_V1.producer.sourceTreeSha256![0] },
		model: { id: modelId },
		capture: { id: `${modelId}-capture`, exportedAt: new Date().toISOString(), evidence: 'Generated structural test fixture; not an exporter capture.', method: 'operator-attested' }
	};

	await page.goto('/capture?renderer=webgpu');
	await page.getByLabel('BOMC 1.2 file').setInputFiles({ name: `${modelId}.bomc`, mimeType: 'application/octet-stream', buffer: bytes });
	await page.getByLabel('Provenance sidecar').setInputFiles({ name: `${modelId}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(provenance)) });
	await page.getByRole('button', { name: 'Verify and load' }).click();
	await waitForViewportMount(page);
	await expect(page.locator('.run-bar strong')).toHaveText(modelId);
	await expect(page.locator('.run-bar')).toContainText('Preparing viewport');

	await page.getByRole('button', { name: 'Cancel' }).click();
	await expect(page.getByRole('alert')).toContainText('Model load cancelled.');
	await expect(page.locator('.run-bar')).toHaveCount(0);
	await expect(page.locator('.workspace')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Capture and save' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Verify and load' })).toBeEnabled();

	await page.getByRole('button', { name: 'Verify and load' }).click();
	await expect(page.locator('.run-bar strong')).toHaveText(modelId);
	await expect(page.locator('.run-bar')).toContainText('Preparing viewport');
	await expect.poll(() => viewportAdapterRequestCount(page)).toBe(1);
	await releaseViewportAdapter(page, 0);
	await expect.poll(() => viewportAdapterRequestCount(page)).toBe(2);
	await expect(page.locator('.viewport canvas')).toHaveCount(0);
	await releaseViewportAdapter(page, 1);
	await expect(page.locator('.run-bar')).toContainText('Renderer ready', { timeout: 30000 });
	await expect(page.locator('.viewport canvas')).toHaveCount(1);
});

test('loads a registered local E4 capture after the artifact route verifies its hash', async ({ page, request }) => {
	test.setTimeout(150000);
	const catalogResponse = await request.get('/api/research/catalog?engine=e4');
	expect(catalogResponse.ok()).toBeTruthy();
	const captures = await catalogResponse.json() as Array<{
		id: string;
		label: string;
		provenance: { artifact: { bytes: number; sha256: string }; model: { id: string } };
		url: string;
	}>;
	if (!captures.length) test.skip(true, 'No configured local E4 capture corpus is available in this environment.');

	const capture = [...captures].sort((a, b) => a.provenance.artifact.bytes - b.provenance.artifact.bytes)[0]!;
	const artifactResponse = await request.get(capture.url);
	expect(artifactResponse.ok()).toBeTruthy();
	const artifactBytes = await artifactResponse.body();
	expect(artifactBytes.byteLength).toBe(capture.provenance.artifact.bytes);
	expect(createHash('sha256').update(artifactBytes).digest('hex')).toBe(capture.provenance.artifact.sha256);

	await page.goto('/capture');
	await page.getByLabel('Registered E4 capture').selectOption(capture.id);
	await expect(page.locator('.notice')).toContainText('staged', { timeout: 10000 });
	await page.getByRole('button', { name: 'Verify and load' }).click();
	await expect(page.locator('.run-bar strong')).toHaveText(capture.provenance.model.id, { timeout: 120000 });
	await expect(page.locator('.run-bar')).toContainText(/\d+ faces/);
	await expect(page.locator('.run-bar')).toContainText('Renderer ready', { timeout: 90000 });
	await page.getByRole('button', { name: 'Capture and save' }).click();
	await expect(page.locator('.notice')).toContainText('Saved observation');
});

test('saves a rendered E4 run, links a review, and roundtrips portable records', async ({ page }) => {
	test.setTimeout(60000);
	const bytes = Buffer.from(makeTinyBomc12());
	const artifactSha256 = createHash('sha256').update(bytes).digest('hex');
	const provenance = {
		schema: 'sibambo-research-provenance-v1', engine: 'e4',
		artifact: { sha256: artifactSha256, bytes: bytes.length, format: 'bomc-1.2', profile: 'exact' },
		producer: { label: 'Synthetic browser worker fixture', sourceTreeSha256: E4_PROVENANCE_POLICY_V1.producer.sourceTreeSha256![0] },
		model: { id: 'tiny-roundtrip-test' },
		capture: { id: 'tiny-roundtrip-flow', exportedAt: new Date().toISOString(), evidence: 'Generated structural test fixture; not an exporter capture.', method: 'operator-attested' }
	};

	await page.goto('/capture');
	await page.getByLabel('BOMC 1.2 file').setInputFiles({ name: 'tiny-roundtrip-test.bomc', mimeType: 'application/octet-stream', buffer: bytes });
	await page.getByLabel('Provenance sidecar').setInputFiles({ name: 'tiny-roundtrip-test.provenance.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(provenance)) });
	await page.getByRole('button', { name: 'Verify and load' }).click();
	await expect(page.locator('.run-bar')).toContainText('Renderer ready', { timeout: 30000 });
	await page.getByRole('button', { name: 'Capture and save' }).click();
	await expect(page.locator('.notice')).toContainText('Saved observation');
	await page.getByRole('link', { name: /Evaluate this run/ }).click();
	await expect(page.locator('.count')).toContainText('1');
	await expect(page.getByText(/self-comparison/)).toBeVisible();

	await page.getByLabel('Evaluator pseudonym').fill('reviewer-test');
	await page.getByLabel('Session ID').fill('session-test');
	await page.getByLabel('Original reference ID').fill('reference-test');
	await page.getByLabel('Geometry / surface completeness rating').selectOption('5');
	await page.getByLabel('Overall rendering quality rating').selectOption('4');
	await page.getByLabel('Evaluator notes').fill('Synthetic app flow only.');
	await page.getByRole('button', { name: 'Save evaluation' }).click();
	await expect(page.locator('.evaluation-list')).toContainText('reviewer-test');

	const jsonDownloadPromise = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Export dataset JSON' }).click();
	const jsonDownload = await jsonDownloadPromise;
	const jsonBytes = await readFile((await jsonDownload.path())!);
	const exportedDataset = JSON.parse(jsonBytes.toString('utf8')) as { runs: Array<{ diagnostics: { instrumentManifest?: Record<string, unknown> } }>; evaluations: Array<{ evaluatorId: string }> };
	expect(exportedDataset.runs).toHaveLength(1);
	expect(exportedDataset.evaluations[0]?.evaluatorId).toBe('reviewer-test');
	expect(exportedDataset.runs[0]?.diagnostics.instrumentManifest).toMatchObject({
		schema: 'sibambo-app-build-identity-v2', app: 'benchmark', version: expect.any(String),
		commit: expect.stringMatching(/^[a-f0-9]{40}$/), dirty: expect.any(Boolean),
		fingerprintScheme: 'sibambo-app-closure-sha256-v1',
		sourceSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
		buildConfigSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
		lockfileSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
		policySha256: expect.stringMatching(/^[a-f0-9]{64}$/),
		dataManifestSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
		packageClosure: expect.arrayContaining([
			expect.objectContaining({ name: '@sibambo/contracts', version: expect.any(String), manifestSha256: expect.stringMatching(/^[a-f0-9]{64}$/) }),
			expect.objectContaining({ name: '@sibambo/scene-runtime', version: expect.any(String), manifestSha256: expect.stringMatching(/^[a-f0-9]{64}$/) })
		]),
		capturedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/)
	});

	const runsCsvPromise = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Export run metrics CSV' }).click();
	const runsCsv = await readFile((await (await runsCsvPromise).path())!, 'utf8');
	expect(runsCsv).toContain('tiny-roundtrip-test');
	const evaluationsCsvPromise = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Export evaluations CSV' }).click();
	const evaluationsCsv = await readFile((await (await evaluationsCsvPromise).path())!, 'utf8');
	expect(evaluationsCsv).toContain('reviewer-test');

	await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles({
		name: 'portable-dataset.json', mimeType: 'application/json', buffer: jsonBytes
	});
	await expect(page.locator('.message.success')).toContainText('Imported and merged portable-dataset.json');
	await expect(page.locator('.count')).toContainText('1');
});

test('captures direct exports and retains repeated screenshots when browser storage fails', async ({ page }) => {
	test.setTimeout(60000);
	await loadTinyE4(page, 'tiny-storage-fallback-test');
	await page.evaluate(() => {
		Storage.prototype.setItem = () => { throw new DOMException('storage quota blocked by test', 'QuotaExceededError'); };
	});
	await page.getByRole('button', { name: 'Capture and save' }).click();
	await expect(page.getByRole('alert')).toContainText('browser storage could not save');
	const first = await downloadObservation(page);
	expect(first.screenshot).toMatch(/^data:image\/png;base64,/);
	expect(first.loadAttemptId).toBeTruthy();

	await page.getByRole('button', { name: 'Capture and save' }).click();
	await expect(page.getByRole('alert')).toContainText('browser storage could not save');
	const second = await downloadObservation(page);
	expect(second.id).not.toBe(first.id);
	expect(second.loadAttemptId).toBe(first.loadAttemptId);
	expect(second.screenshot).toMatch(/^data:image\/png;base64,/);
});

test('creates a screenshot-backed observation for direct export before Capture', async ({ page }) => {
	test.setTimeout(60000);
	await loadTinyE4(page, 'tiny-direct-export-test');
	const observation = await downloadObservation(page);
	expect(observation.screenshot).toMatch(/^data:image\/png;base64,/);
	expect(observation.loadAttemptId).toBeTruthy();
	expect(observation.renderer?.camera).toBeTruthy();
	expect(observation.measurements.entities).toBeNull();
	expect(observation.measurements.instances).toBe(1);
	expect(observation.diagnostics.measurementDefinitions).toMatchObject({
		entities: 'Unavailable: BOMC 1.2 does not record a native source entity total.',
		instances: 'Native BOMC instance-section count; distinct from material draw instances.'
	});
});
