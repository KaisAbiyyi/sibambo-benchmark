import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import type { EngineId, EngineFormat } from '@sibambo/contracts';
import { bytesFor } from '../unit/helpers/research-fixtures';
import { delayViewportMount, releaseViewportAdapter, viewportAdapterRequestCount, waitForViewportMount } from './helpers/delayed-viewport-mount';

const historical: Record<'e1' | 'e2' | 'e3', { format: EngineFormat; profile: string; producerCommit: string; fileName: string }> = {
	e1: { format: 'tiered-json', profile: 'standard', producerCommit: 'abdc70bbfd176c481be4a6a3e71f4a9944d4faee', fileName: 'synthetic-e1.json' },
	e2: { format: 'canonical-v3', profile: 'canonical', producerCommit: '657d8671a66a78d643935d891e5c8b07154b8948', fileName: 'synthetic-e2.json' },
	e3: { format: 'cleanpkg', profile: 'cleanpkg', producerCommit: 'd245b6873a992c87f7647c6b816c13e6ab7815e0', fileName: 'synthetic-e3.cleanpkg' }
};

type ExportedHistoricalRun = {
	id: string;
	loadAttemptId?: string;
	engine: string;
	modelId: string;
	profile: string;
	artifactSha256: string | null;
	evidenceLevel?: 'file-only' | 'provenance-matched';
	provenance: unknown;
	screenshot: string | null;
	renderer: { camera: unknown } | null;
	measurements: Record<string, number | string | boolean | null>;
	diagnostics: { instrumentManifest?: Record<string, unknown> };
};

async function downloadObservation(page: Page): Promise<ExportedHistoricalRun> {
	const pending = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Download JSON' }).click();
	const download = await pending;
	return JSON.parse(await readFile((await download.path())!, 'utf8')) as ExportedHistoricalRun;
}

function expectPortableBuildIdentity(identity?: Record<string, unknown>) {
	expect(identity).toMatchObject({
		schema: 'sibambo-app-build-identity-v2', app: 'benchmark', version: expect.any(String),
		commit: expect.stringMatching(/^[a-f0-9]{40}$/), dirty: expect.any(Boolean),
		fingerprintScheme: 'sibambo-app-closure-sha256-v1',
		sourceSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
		buildConfigSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
		lockfileSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
		policySha256: expect.stringMatching(/^[a-f0-9]{64}$/),
		dataManifestSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
		packageClosure: expect.arrayContaining([
			expect.objectContaining({ name: '@sibambo/contracts', version: expect.any(String), manifestSha256: expect.stringMatching(/^[a-f0-9]{64}$/) })
		]),
		capturedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/)
	});
}

for (const engine of ['e1', 'e2', 'e3'] as const) {
	test(`${engine.toUpperCase()} synthetic adapter imports, renders, and saves an app-owned observation`, async ({ page }) => {
		const bytes = Buffer.from(bytesFor(engine));
		const config = historical[engine];
		const provenance = {
			schema: 'sibambo-research-provenance-v1', engine: engine as EngineId,
			artifact: { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.byteLength, format: config.format, profile: config.profile },
			producer: { label: 'Synthetic adapter fixture — not an exporter capture', commitSha: config.producerCommit },
			model: { id: `synthetic-${engine}-browser` },
			capture: { id: `synthetic-${engine}-browser`, exportedAt: '2026-09-26T00:00:00Z', evidence: 'Generated structural fixture. It is not an exporter capture.', method: 'operator-attested' }
		};

		await page.goto(`/historical/${engine}`);
		await expect(page.locator('.empty h1')).toContainText(engine === 'e1' ? 'Tiered JSON 2.0' : engine === 'e2' ? 'Canonical JSON v3' : 'CleanPKG 1.0');
		await page.getByLabel('Artifact').setInputFiles({ name: config.fileName, mimeType: 'application/octet-stream', buffer: bytes });
		await page.getByLabel('Provenance sidecar').setInputFiles({ name: `${engine}.provenance.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(provenance)) });
		await page.getByRole('button', { name: 'Open model file' }).click();
		await expect(page.locator('.run-bar')).toContainText(`synthetic-${engine}-browser`, { timeout: 30000 });
		await expect(page.locator('.run-bar')).toContainText('Renderer ready', { timeout: 30000 });
		await expect(page.getByRole('alert')).toHaveCount(0);
		await page.getByRole('button', { name: 'Capture and save' }).click();
		await expect(page.locator('.notice')).toContainText(`Saved ${engine.toUpperCase()} observation`);
		const observation = await downloadObservation(page);
		expect(observation.screenshot).toMatch(/^data:image\/png;base64,/);
		expectPortableBuildIdentity(observation.diagnostics.instrumentManifest);
		if (engine === 'e1') {
			expect(observation.measurements.entities).toBeNull();
			expect(observation.measurements.instances).toBeNull();
		}
	});
}

for (const engine of ['e1', 'e2', 'e3'] as const) {
	test(`${engine.toUpperCase()} captures and exports from one artifact as file-only`, async ({ page }) => {
		const bytes = Buffer.from(bytesFor(engine));
		const config = historical[engine];
		await page.goto(`/historical/${engine}`);
		await page.getByLabel('Artifact').setInputFiles({ name: config.fileName, mimeType: 'application/octet-stream', buffer: bytes });
		if (engine === 'e1') {
			await page.getByLabel('Provenance sidecar').setInputFiles({ name: 'mismatched.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
		}
		await page.getByRole('button', { name: 'Open model file' }).click();
		await expect(page.locator('.evidence-label')).toHaveText('File-only', { timeout: 30000 });
		await expect(page.locator('.run-bar')).toContainText('Renderer ready', { timeout: 30000 });
		if (engine === 'e1') {
			await expect(page.getByRole('status')).toContainText('Provenance was not matched');
			await expect(page.getByRole('alert')).toHaveCount(0);
		}
		await page.getByRole('button', { name: 'Capture and save' }).click();
		const observation = await downloadObservation(page);
		expect(observation.engine).toBe(engine);
		expect(observation.profile).toBe(config.profile);
		expect(observation.artifactSha256).toMatch(/^[a-f0-9]{64}$/);
		expect(observation.evidenceLevel).toBe('file-only');
		expect(observation.provenance).toBeNull();
	});
}

test('matches optional E2 provenance after file-only load and keeps the saved profile canonical', async ({ page }) => {
	const engine = 'e2';
	const config = historical[engine];
	const bytes = Buffer.from(bytesFor(engine));
	const artifactSha256 = createHash('sha256').update(bytes).digest('hex');
	const provenance = {
		schema: 'sibambo-research-provenance-v1', engine,
		artifact: { sha256: artifactSha256, bytes: bytes.length, format: config.format, profile: config.profile },
		producer: { label: 'Synthetic E2 post-load upgrade fixture', commitSha: config.producerCommit },
		model: { id: 'upgraded-e2-after-load' },
		capture: { id: 'upgraded-e2-after-load', exportedAt: new Date().toISOString(), evidence: 'Generated structural fixture; not an exporter capture.', method: 'operator-attested' }
	};
	await page.goto('/historical/e2');
	await page.getByLabel('Artifact').setInputFiles({ name: config.fileName, mimeType: 'application/octet-stream', buffer: bytes });
	await page.getByRole('button', { name: 'Open model file' }).click();
	await expect(page.locator('.evidence-label')).toHaveText('File-only', { timeout: 30000 });
	const canvas = page.locator('.viewport canvas');
	await expect(canvas).toHaveCount(1);
	await canvas.evaluate((element) => element.setAttribute('data-preserved-before-evidence-upgrade', 'true'));

	const mismatched = { ...provenance, artifact: { ...provenance.artifact, sha256: '0'.repeat(64) } };
	await page.getByLabel('Provenance sidecar').setInputFiles({ name: 'mismatched-e2-upgrade.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(mismatched)) });
	await page.getByRole('button', { name: 'Match provenance to this observation' }).click();
	await expect(page.locator('.notice')).toContainText('File-only evidence is unchanged.');
	await expect(page.locator('.notice')).toContainText('SHA-256 mismatch');
	await expect(page.locator('.evidence-label')).toHaveText('File-only');
	await expect(canvas).toHaveAttribute('data-preserved-before-evidence-upgrade', 'true');

	await page.getByLabel('Provenance sidecar').setInputFiles({ name: 'matching-e2-upgrade.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(provenance)) });
	await page.getByRole('button', { name: 'Match provenance to this observation' }).click();
	await expect(page.locator('.run-context-primary span')).toHaveText('upgraded-e2-after-load');
	await expect(page.locator('.run-bar')).toContainText('Provenance matched');
	await expect(page.locator('.run-bar')).toContainText('CANONICAL · E2');
	await expect(canvas).toHaveAttribute('data-preserved-before-evidence-upgrade', 'true');

	await page.getByRole('button', { name: 'Capture and save' }).click();
	await expect(page.locator('.notice')).toContainText('Saved E2 observation');
	const observation = await downloadObservation(page);
	expect(observation.profile).toBe('canonical');
	expect(observation.evidenceLevel).toBe('provenance-matched');
	const afterSave = { ...provenance, model: { id: 'must-not-rewrite-saved-run' } };
	await page.getByLabel('Provenance sidecar').setInputFiles({ name: 'after-save-e2.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(afterSave)) });
	await expect(page.getByRole('button', { name: 'Match provenance to this observation' })).toBeDisabled();
	await expect(page.locator('.run-context-primary span')).toHaveText('upgraded-e2-after-load');
});

test('mobile historical capture keeps its engine, save action, and viewport controls reachable', async ({ page }) => {
	const viewports = [
		{ width: 320, height: 800 }, { width: 390, height: 844 }, { width: 430, height: 932 },
		{ width: 768, height: 1024 }, { width: 844, height: 390 }
	];
	await page.setViewportSize(viewports[0]!);
	for (const engine of ['e1', 'e2', 'e3'] as const) {
		const bytes = Buffer.from(bytesFor(engine));
		const config = historical[engine];
		const modelId = `mobile-${engine}-controls`;
		const provenance = {
			schema: 'sibambo-research-provenance-v1', engine,
			artifact: { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.byteLength, format: config.format, profile: config.profile },
			producer: { label: 'Synthetic mobile fixture — not an exporter capture', commitSha: config.producerCommit },
			model: { id: modelId },
			capture: { id: `${modelId}-capture`, exportedAt: '2026-09-28T00:00:00Z', evidence: 'Generated structural test fixture; not an exporter capture.', method: 'operator-attested' }
		};
		await page.goto(`/historical/${engine}`);
		const engineSelect = page.getByLabel('Historical engine');
		const engineBox = await engineSelect.boundingBox();
		expect(engineBox?.height).toBeGreaterThanOrEqual(44);
		await page.getByLabel('Artifact').setInputFiles({ name: config.fileName, mimeType: 'application/octet-stream', buffer: bytes });
		await page.getByLabel('Provenance sidecar').setInputFiles({ name: `${engine}-mobile.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(provenance)) });
		await page.getByRole('button', { name: 'Open model file' }).click();
		await expect(page.locator('.run-bar')).toContainText(modelId, { timeout: 30000 });
		await expect(page.locator('.run-bar')).toContainText('Renderer ready', { timeout: 30000 });
		const more = page.locator('.toolbar-more');
		for (const viewport of viewports) {
			await page.setViewportSize(viewport);
			const touchHint = page.getByText('Touch controls: one finger rotates · two fingers pan and zoom.');
			if (viewport.width <= 700) await expect(touchHint).toBeVisible();
			else await expect(touchHint).toBeHidden();
			for (const label of ['Capture and save', 'Fit']) {
				const control = page.getByRole('button', { name: label, exact: true });
				await expect(control).toBeVisible();
				const box = await control.boundingBox();
				expect(box?.height).toBeGreaterThanOrEqual(44);
				expect(box?.width).toBeGreaterThanOrEqual(44);
				expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
			}
			const summary = more.locator(':scope > summary');
			const compactToolbar = await summary.isVisible();
			if (compactToolbar) await summary.click();
			for (const label of ['Top', 'Front', 'Iso', 'Download JSON', 'Unload']) {
				const control = more.getByRole('button', { name: label, exact: true });
				await expect(control).toBeVisible();
				const box = await control.boundingBox();
				expect(box?.height).toBeGreaterThanOrEqual(44);
				expect(box?.width).toBeGreaterThanOrEqual(44);
				expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
			}
			const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
			expect(overflow).toBeLessThanOrEqual(1);
			if (compactToolbar) await summary.click();
		}
	}
});

test('historical import opens a valid file-only model when the optional sidecar exceeds its JSON budget', async ({ page }) => {
	const engine = 'e1';
	const config = historical[engine];
	const bytes = Buffer.from(bytesFor(engine));
	const modelId = 'historical-preserved-after-sidecar-failure';
	const provenance = {
		schema: 'sibambo-research-provenance-v1', engine: engine as EngineId,
		artifact: { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.byteLength, format: config.format, profile: config.profile },
		producer: { label: 'Synthetic sidecar-boundary fixture', commitSha: config.producerCommit },
		model: { id: modelId },
		capture: { id: `${modelId}-capture`, exportedAt: '2026-09-26T00:00:00Z', evidence: 'Generated structural fixture. It is not an exporter capture.', method: 'operator-attested' }
	};
	await page.goto(`/historical/${engine}`);
	await page.getByLabel('Artifact').setInputFiles({ name: config.fileName, mimeType: 'application/octet-stream', buffer: bytes });
	await page.getByLabel('Provenance sidecar').setInputFiles({ name: `${engine}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(provenance)) });
	await page.getByRole('button', { name: 'Open model file' }).click();
	await expect(page.locator('.run-context-primary span')).toHaveText(modelId, { timeout: 30000 });
	page.on('dialog', (dialog) => dialog.accept());

	await page.getByLabel('Artifact').setInputFiles({ name: 'replacement.json', mimeType: 'application/json', buffer: bytes });
	await page.getByLabel('Provenance sidecar').setInputFiles({ name: 'oversized.provenance.json', mimeType: 'application/json', buffer: Buffer.alloc(4 * 1024 * 1024 + 1, 0x20) });
	await page.getByRole('button', { name: 'Open model file' }).click();
	await expect(page.locator('.notice')).toContainText('4 MiB');
	await expect(page.locator('.run-context-primary span')).toHaveText('Model ID unavailable');
	await expect(page.locator('.evidence-label')).toHaveText('File-only');
	await expect(page.getByRole('alert')).toHaveCount(0);
});

test('historical rollback re-arms readiness for a prior viewport whose first frame was pending', async ({ page }) => {
	const engine = 'e1';
	const config = historical[engine];
	const bytes = Buffer.from(bytesFor(engine));
	const modelId = 'historical-ready-rollback';
	const provenance = {
		schema: 'sibambo-research-provenance-v1', engine: engine as EngineId,
		artifact: { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.byteLength, format: config.format, profile: config.profile },
		producer: { label: 'Synthetic readiness rollback fixture', commitSha: config.producerCommit },
		model: { id: modelId },
		capture: { id: `${modelId}-capture`, exportedAt: '2026-09-28T00:00:00Z', evidence: 'Generated structural fixture; not an exporter capture.', method: 'operator-attested' }
	};
	await page.addInitScript(() => {
		const testWindow = window as Window & { __releaseHistoricalTexture?: () => void; __pendingHistoricalTextures?: number };
		const path = 'test/slow-texture.png';
		const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO5+KkAAAAAASUVORK5CYII='), (char) => char.charCodeAt(0));
		const nativeSrc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
		const pendingImages = new Map<HTMLImageElement, string>();
		Object.defineProperty(HTMLImageElement.prototype, 'src', {
			configurable: true,
			get() { return nativeSrc?.get?.call(this); },
			set(value: string) {
				if (value.startsWith('blob:')) { pendingImages.set(this, value); testWindow.__pendingHistoricalTextures = pendingImages.size; }
				else nativeSrc?.set?.call(this, value);
			}
		});
		testWindow.__releaseHistoricalTexture = () => {
			for (const [image, url] of pendingImages) nativeSrc?.set?.call(image, url);
			pendingImages.clear();
			testWindow.__pendingHistoricalTextures = 0;
		};
		const NativeWorker = window.Worker;
		class TextureWorker extends NativeWorker {
			constructor(scriptURL: string | URL, options?: WorkerOptions) {
				super(scriptURL, options);
				let handler: ((event: MessageEvent) => void) | null = null;
				Object.defineProperty(this, 'onmessage', { configurable: true, get: () => handler, set: (value) => { handler = value; } });
				this.addEventListener('message', (event) => {
					const reply = (event as MessageEvent).data;
					if (reply?.type === 'complete' && reply.result?.preparedRuntimeScene?.groups?.length) {
						reply.result.appearance.assets = [...(reply.result.appearance.assets ?? []), { path, bytes: png }];
						reply.result.preparedRuntimeScene.groups[0].textureAsset = path;
					}
					handler?.call(this, event as MessageEvent);
				});
			}
		}
		Object.defineProperty(window, 'Worker', { configurable: true, writable: true, value: TextureWorker });
	});

	await page.goto(`/historical/${engine}?renderer=webgl2`);
	await page.getByLabel('Artifact').setInputFiles({ name: config.fileName, mimeType: 'application/octet-stream', buffer: bytes });
	await page.getByLabel('Provenance sidecar').setInputFiles({ name: `${engine}.provenance.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(provenance)) });
	await page.getByRole('button', { name: 'Open model file' }).click();
	await expect(page.locator('.run-context-primary span')).toHaveText(modelId, { timeout: 30000 });
	await expect(page.locator('.run-bar')).toContainText('Preparing viewport');
	page.on('dialog', (dialog) => dialog.accept());
	await expect(page.locator('.viewport canvas')).toHaveCount(1);
	await expect.poll(() => page.evaluate(() => (window as Window & { __pendingHistoricalTextures?: number }).__pendingHistoricalTextures ?? 0)).toBeGreaterThan(0);

	await page.getByLabel('Artifact').setInputFiles({ name: 'invalid-replacement.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
	await page.getByLabel('Provenance sidecar').setInputFiles({ name: 'oversized-replacement.json', mimeType: 'application/json', buffer: Buffer.alloc(4 * 1024 * 1024 + 1, 0x20) });
	await page.getByRole('button', { name: 'Open model file' }).click();
	await expect(page.getByRole('alert')).toContainText('E1 requires its historical tiered JSON schema 2.0');
	await expect(page.locator('.run-context-primary span')).toHaveText(modelId);
	await expect(page.locator('.run-bar')).toContainText('Preparing viewport');
	await page.evaluate(() => (window as Window & { __releaseHistoricalTexture?: () => void }).__releaseHistoricalTexture?.());
	await expect(page.locator('.run-bar')).toContainText('Renderer ready', { timeout: 30000 });
});

test('historical direct and repeated exports retain camera observations when browser storage fails', async ({ page }) => {
	const engine = 'e1';
	const config = historical[engine];
	const bytes = Buffer.from(bytesFor(engine));
	const modelId = 'historical-observation-fallback-test';
	const provenance = {
		schema: 'sibambo-research-provenance-v1', engine: engine as EngineId,
		artifact: { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.byteLength, format: config.format, profile: config.profile },
		producer: { label: 'Synthetic historical observation fixture', commitSha: config.producerCommit },
		model: { id: modelId },
		capture: { id: `${modelId}-capture`, exportedAt: '2026-09-28T00:00:00Z', evidence: 'Generated structural fixture; not an exporter capture.', method: 'operator-attested' }
	};

	await page.goto(`/historical/${engine}`);
	await page.getByLabel('Artifact').setInputFiles({ name: config.fileName, mimeType: 'application/octet-stream', buffer: bytes });
	await page.getByLabel('Provenance sidecar').setInputFiles({ name: `${engine}.provenance.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(provenance)) });
	await page.getByRole('button', { name: 'Open model file' }).click();
	await expect(page.locator('.run-bar')).toContainText(modelId, { timeout: 30000 });
	await expect(page.locator('.run-bar')).toContainText('Renderer ready', { timeout: 30000 });

	// Download before Capture must create a screenshot-backed observation with the live camera.
	const direct = await downloadObservation(page);
	expect(direct.id).toBeTruthy();
	expect(direct.loadAttemptId).toBeTruthy();
	expect(direct.id).not.toBe(direct.loadAttemptId);
	expect(direct.screenshot).toMatch(/^data:image\/png;base64,/);
	expect(direct.renderer?.camera).toBeTruthy();

	await page.evaluate(() => {
		Storage.prototype.setItem = () => { throw new DOMException('storage quota blocked by test', 'QuotaExceededError'); };
	});
	await page.getByRole('button', { name: 'Top', exact: true }).click();
	await page.getByRole('button', { name: 'Capture and save' }).click();
	await expect(page.getByRole('alert')).toContainText('browser storage could not save');
	const top = await downloadObservation(page);
	expect(top.id).not.toBe(direct.id);
	expect(top.loadAttemptId).toBe(direct.loadAttemptId);
	expect(top.screenshot).toMatch(/^data:image\/png;base64,/);
	expect(top.renderer?.camera).toBeTruthy();
	expect(top.renderer?.camera).not.toEqual(direct.renderer?.camera);

	await page.getByRole('button', { name: 'Front', exact: true }).click();
	await page.getByRole('button', { name: 'Capture and save' }).click();
	await expect(page.getByRole('alert')).toContainText('browser storage could not save');
	const front = await downloadObservation(page);
	expect(front.id).not.toBe(top.id);
	expect(front.loadAttemptId).toBe(direct.loadAttemptId);
	expect(front.screenshot).toMatch(/^data:image\/png;base64,/);
	expect(front.renderer?.camera).toBeTruthy();
	expect(front.renderer?.camera).not.toEqual(top.renderer?.camera);
	expect(new Set([direct.id, top.id, front.id]).size).toBe(3);
});

test('cancelling delayed historical viewport initialization clears the result and permits another load', async ({ page }) => {
	await delayViewportMount(page);
	const engine = 'e1';
	const config = historical[engine];
	const bytes = Buffer.from(bytesFor(engine));
	const modelId = 'delayed-e1-cancel-test';
	const provenance = {
		schema: 'sibambo-research-provenance-v1', engine: engine as EngineId,
		artifact: { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.byteLength, format: config.format, profile: config.profile },
		producer: { label: 'Synthetic delayed-mount fixture', commitSha: config.producerCommit },
		model: { id: modelId },
		capture: { id: `${modelId}-capture`, exportedAt: '2026-09-27T00:00:00Z', evidence: 'Generated structural fixture. It is not an exporter capture.', method: 'operator-attested' }
	};

	await page.goto(`/historical/${engine}?renderer=webgpu`);
	await page.getByLabel('Artifact').setInputFiles({ name: config.fileName, mimeType: 'application/octet-stream', buffer: bytes });
	await page.getByLabel('Provenance sidecar').setInputFiles({ name: `${engine}.provenance.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(provenance)) });
	await page.getByRole('button', { name: 'Open model file' }).click();
	await waitForViewportMount(page);
	await expect(page.locator('.run-context-primary span')).toHaveText(modelId);
	await expect(page.locator('.run-bar')).toContainText('Preparing viewport');

	await page.getByRole('button', { name: 'Cancel' }).click();
	await expect(page.getByRole('alert')).toContainText('Model load cancelled.');
	await expect(page.locator('.run-bar')).toHaveCount(0);
	await expect(page.locator('.workspace')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Capture and save' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Open model file' })).toBeEnabled();

	await page.getByRole('button', { name: 'Open model file' }).click();
	await expect(page.locator('.run-context-primary span')).toHaveText(modelId);
	await expect(page.locator('.run-bar')).toContainText('Preparing viewport');
	await expect.poll(() => viewportAdapterRequestCount(page)).toBe(1);
	await releaseViewportAdapter(page, 0);
	await expect.poll(() => viewportAdapterRequestCount(page)).toBe(2);
	await expect(page.locator('.viewport canvas')).toHaveCount(0);
	await releaseViewportAdapter(page, 1);
	await expect(page.locator('.run-bar')).toContainText('Renderer ready', { timeout: 30000 });
	await expect(page.locator('.viewport canvas')).toHaveCount(1);
});
