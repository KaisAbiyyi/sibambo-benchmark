import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { expect, test, type Page } from '@playwright/test';
import { E4_PROVENANCE_POLICY_V1 } from '@sibambo/provenance/policies/e4-v1';
import { makeTinyBomc12 } from '../../../tooling/test-fixtures/tiny-bomc';
import { bytesFor } from '../unit/helpers/research-fixtures';
import { modernEvolutionFixture } from '../unit/helpers/modern-evolution-fixtures';
import { EVOLUTION_FIDELITY_V1_SOURCE_TREES } from '@sibambo/provenance/policies/evolution-fidelity-v1';

const sha256 = (buffer: Buffer) => createHash('sha256').update(buffer).digest('hex');
const file = (name: string, buffer: Buffer) => ({ name, mimeType: 'application/octet-stream', buffer });
const notesLabel = 'Visual Notes / Architect Review';
const profileLabel = 'Fidelity profile';

function profiledHistoricalFixture(engine: 'e2' | 'e3', profile: 'exact' | 'visual', declaredEngine = engine) {
	const evolution = {
		contract: 'sibambo-evolution-fidelity-v1', engine: declaredEngine, profile,
		source_tree_sha256: '1'.repeat(64), historical_baseline_sha: '2'.repeat(40)
	};
	const input = bytesFor(engine);
	if (engine === 'e2') return gzipSync(JSON.stringify({ ...JSON.parse(strFromU8(input)), evolution }));
	const entries = unzipSync(input);
	entries['manifest.json'] = strToU8(JSON.stringify({ ...JSON.parse(strFromU8(entries['manifest.json'])), evolution }));
	return Buffer.from(zipSync(entries));
}

async function upload(page: Page, name: string, bytes: Buffer) {
	await page.getByLabel('Model artifact').setInputFiles(file(name, bytes));
	await page.getByRole('button', { name: 'Load model' }).click();
}

async function download(page: Page, format: 'JSON' | 'CSV') {
	const pending = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Export ' + format }).click();
	const result = await pending;
	return readFile((await result.path())!, 'utf8');
}

test('server-rendered model controls wait for the client', async ({ browser }) => {
	const context = await browser.newContext({ javaScriptEnabled: false });
	try {
		const page = await context.newPage();
		await page.goto('/benchmark');
		await expect(page.getByRole('combobox', { name: 'Evolution', exact: true })).toBeDisabled();
		await expect(page.getByLabel('Model artifact')).toBeDisabled();
	} finally {
		await context.close();
	}
});

for (const engine of ['e2', 'e3'] as const) {
	test(engine + ' uses its own loader and saves file-only history', async ({ page }) => {
		await page.goto('/benchmark');
		await page.getByRole('combobox', { name: 'Evolution', exact: true }).selectOption(engine);
		const profile = engine === 'e2' ? 'canonical' : 'cleanpkg';
		await expect(page.getByLabel(profileLabel)).toHaveValue('auto');
		await expect(page.getByLabel(profileLabel).locator('option')).toHaveCount(4);
		const bytes = Buffer.from(bytesFor(engine));
		await upload(page, engine === 'e2' ? 'canonical.json.gz' : 'clean.cleanpkg', engine === 'e2' ? gzipSync(bytes) : bytes);
		await expect(page.getByRole('status')).toHaveText('Renderer ready');
		await page.getByLabel(notesLabel).fill('Historical observation');
		await page.getByRole('button', { name: 'Save Benchmark' }).click();
		const result = JSON.parse(await download(page, 'JSON'));
		expect(result.runs).toHaveLength(1);
		expect(result.runs[0]).toMatchObject({
			engine, profile, producerProfile: 'UNKNOWN', evidenceLevel: 'file-only',
			measurements: { workerTotalMs: null, producerWallClockMs: null, sizeReductionPercent: null, firstFrameFromLoadMs: expect.any(Number) },
			diagnostics: { simpleBenchmark: { version: 1, performance: null, review: { notes: 'Historical observation' } } }
		});
	});

	test(engine + ' separates Exact and Visual metadata from format in history and exports', async ({ page }) => {
		await page.goto('/benchmark');
		await page.getByRole('combobox', { name: 'Evolution', exact: true }).selectOption(engine);
		const extension = engine === 'e2' ? '.json.gz' : '.cleanpkg';
		await page.getByLabel(profileLabel).selectOption('visual');
		await upload(page, 'declared-exact' + extension, profiledHistoricalFixture(engine, 'exact'));
		await expect(page.getByRole('alert')).toContainText('does not match the selected profile');
		await page.getByLabel(profileLabel).selectOption('auto');
		await page.getByRole('button', { name: 'Load model' }).click();
		await expect(page.getByRole('status')).toHaveText('Renderer ready');
		await page.getByRole('button', { name: 'Save Benchmark' }).click();
		// A filename is not fidelity evidence. This artifact declares Visual internally.
		await upload(page, 'another-exact-name' + extension, profiledHistoricalFixture(engine, 'visual'));
		await expect(page.getByRole('status')).toHaveText('Renderer ready');
		await page.getByRole('button', { name: 'Save Benchmark' }).click();
		await expect(page.getByRole('status')).toHaveText('Benchmark saved on this browser.');
		await page.getByLabel('Filter profile').selectOption('exact');
		await expect(page.getByRole('button', { name: /declared-exact.* · exact ·/ })).toBeVisible();
		await expect(page.getByRole('button', { name: /another-exact-name.* · visual ·/ })).toHaveCount(0);
		await page.getByLabel('Filter profile').selectOption('visual');
		const data = JSON.parse(await download(page, 'JSON'));
		expect(data.runs).toHaveLength(1);
		expect(data.runs[0]).toMatchObject({
			engine, profile: engine === 'e2' ? 'canonical' : 'cleanpkg', producerProfile: 'visual',
			diagnostics: { artifactFormat: engine === 'e2' ? 'canonical-v3' : 'cleanpkg' }
		});
		const csv = await download(page, 'CSV');
		expect(csv).toContain('"producerProfile","artifactFormat"');
		expect(csv).toContain('"visual","' + (engine === 'e2' ? 'canonical-v3' : 'cleanpkg') + '"');
		await upload(page, 'bad-engine' + extension, profiledHistoricalFixture(engine, 'exact', engine === 'e2' ? 'e3' : 'e2'));
		await expect(page.getByRole('alert')).toContainText('Embedded Evolution fidelity metadata is invalid');
	});
}

for (const engine of ['e2', 'e3'] as const) {
	for (const profile of ['exact', 'visual'] as const) {
		test(engine + ' ' + profile + ' renders Ruby writer bytes and saves hash-bound modern provenance', async ({ page }) => {
			const fixture = modernEvolutionFixture(engine, profile);
			await page.goto('/benchmark');
			await page.getByRole('combobox', { name: 'Evolution', exact: true }).selectOption(engine);
			await page.getByLabel(profileLabel).selectOption(profile);
			await page.getByLabel('Provenance sidecar (optional)').setInputFiles(file('provenance.json', Buffer.from(JSON.stringify(fixture.provenance))));
			await page.getByLabel('Original SKP (optional)').setInputFiles(file('fixture-source.skp', fixture.original));
			await upload(page, fixture.name, fixture.artifact);
			await expect(page.getByRole('status')).toHaveText('Renderer ready');
			await expect(page.locator('.canvas canvas')).toBeVisible();
			await expect(page.getByRole('combobox', { name: 'Scene', exact: true }).locator('option')).toHaveCount(2);
			await page.getByRole('button', { name: 'Save Benchmark' }).click();
			await expect(page.getByRole('status')).toHaveText('Benchmark saved on this browser.');
			const data = JSON.parse(await download(page, 'JSON'));
			expect(data.runs).toHaveLength(1);
			const run = data.runs[0];
			expect(run).toMatchObject({
				engine, profile, producerProfile: profile, evidenceLevel: 'provenance-matched',
				artifactSha256: fixture.provenance.artifact.sha256, provenance: fixture.provenance,
				measurements: { fileBytes: fixture.artifact.length, sourceBytes: fixture.original.length, sizeReductionBytes: fixture.original.length - fixture.artifact.length, sceneCount: 2, clipPlaneCount: 1 },
				diagnostics: {
					fidelity: 'NOT_RUN',
					sourceFormat: { documentVersion: engine === 'e2' ? '3.1.0' : '1.1.0' },
					simpleBenchmark: { sourceBinding: 'provenance', original: { sha256: fixture.provenance.model.sourceSha256 } }
				},
				renderer: { ready: true }
			});
			expect(run.measurements.sizeReductionPercent).toBeCloseTo(100 * (fixture.original.length - fixture.artifact.length) / fixture.original.length);
			expect(run.renderer.viewport.width).toBeGreaterThan(0);
			const csv = await download(page, 'CSV');
			expect(csv).toContain(fixture.provenance.artifact.sha256);
			expect(csv).toContain(fixture.provenance.model.sourceSha256!);
		});
	}
}

test('modern evidence cannot bind a different allowed producer, profile, or source file', async ({ page }) => {
	const fixture = modernEvolutionFixture('e3', 'exact');
	await page.goto('/benchmark');
	await page.getByRole('combobox', { name: 'Evolution', exact: true }).selectOption('e3');
	for (const mismatch of ['producer', 'profile', 'source'] as const) {
		const receipt = structuredClone(fixture.provenance);
		const source = Buffer.from(fixture.original);
		if (mismatch === 'producer') receipt.producer.sourceTreeSha256 = EVOLUTION_FIDELITY_V1_SOURCE_TREES[1];
		if (mismatch === 'profile') receipt.artifact.profile = 'visual';
		if (mismatch === 'source') source[0] ^= 0xff;
		await page.getByLabel('Model artifact').setInputFiles(file(mismatch + '.cleanpkg', fixture.artifact));
		await page.getByLabel('Provenance sidecar (optional)').setInputFiles(file('provenance.json', Buffer.from(JSON.stringify(receipt))));
		await page.getByLabel('Original SKP (optional)').setInputFiles(file('fixture-source.skp', source));
		await page.getByRole('button', { name: 'Load model' }).click();
		await expect(page.getByRole('status')).toHaveText('Renderer ready');
		await page.getByRole('button', { name: 'Save Benchmark' }).click();
		await expect(page.getByRole('status')).toHaveText('Benchmark saved on this browser.');
	}
	const { runs } = JSON.parse(await download(page, 'JSON'));
	expect(runs).toHaveLength(3);
	for (const run of runs) {
		expect(run).toMatchObject({ producerProfile: 'exact', measurements: { sizeReductionBytes: null, sizeReductionPercent: null }, diagnostics: { simpleBenchmark: { sourceBinding: 'NOT_RUN' } } });
		expect(run.evidenceLevel).toBe(run.fileName === 'source.cleanpkg' ? 'provenance-matched' : 'file-only');
	}
});

test('E4 saves verified size and raw performance evidence and round-trips through history', async ({ page, browser }) => {
	test.setTimeout(60_000);
	const artifact = Buffer.from(makeTinyBomc12());
	const original = Buffer.alloc(artifact.length * 2, 13);
	const provenance = {
		schema: 'sibambo-research-provenance-v1', engine: 'e4',
		artifact: { sha256: sha256(artifact), bytes: artifact.length, format: 'bomc-1.2', profile: 'exact' },
		producer: { label: 'Synthetic', sourceTreeSha256: E4_PROVENANCE_POLICY_V1.producer.sourceTreeSha256![0] },
		model: { id: 'Benchmark test model', sourceBytes: original.length, sourceSha256: sha256(original) },
		capture: { id: 'test-capture', exportedAt: '2026-11-08T00:00:00Z', evidence: 'Synthetic browser fixture', method: 'operator-attested' }
	};
	const receipt = '\uFEFF' + JSON.stringify({
		schema_version: 't8-runtime-capture-v1', profile: 'exact', actual_bomc_profile: 'exact',
		bomc_sha256: sha256(artifact), bomc_bytes: artifact.length, source_model_bytes: original.length, source_model_sha256: sha256(original),
		export_status: 'success', real_runtime_evidence: true, timings: { total_wall_clock_ms: 125, stage_timings: { WRITE: { duration_ms: 20 } } }
	}, null, 2) + '\r\n';
	await page.goto('/');
	await page.getByRole('link', { name: 'New benchmark' }).first().click();
	await page.getByLabel('Provenance sidecar (optional)').setInputFiles(file('provenance.json', Buffer.from(JSON.stringify(provenance))));
	await upload(page, 'exact.bomc', artifact);
	await expect(page.getByRole('status')).toHaveText('Renderer ready');
	await page.getByLabel('Original SKP (optional)').setInputFiles(file('source.skp', original));
	await page.getByLabel('performance.json (optional)').setInputFiles(file('performance.json', Buffer.from(receipt)));
	await page.getByLabel(notesLabel).fill('=Architect review\nSecond line');
	await page.getByRole('button', { name: 'Save Benchmark' }).dblclick();
	await expect(page.getByRole('status')).toHaveText('Benchmark saved on this browser.');
	await expect(page.getByRole('button', { name: 'Save Benchmark' })).toBeDisabled();
	const raw = await download(page, 'JSON');
	const data = JSON.parse(raw);
	expect(data.runs).toHaveLength(1);
	expect(data.runs[0]).toMatchObject({
		artifactSha256: sha256(artifact), evidenceLevel: 'provenance-matched',
		measurements: { sizeReductionPercent: 50, sizeReductionBytes: artifact.length, producerWallClockMs: 125, totalGpuMemoryBytes: null },
		diagnostics: { fidelity: 'NOT_RUN', simpleBenchmark: {
			sourceBinding: 'provenance', original: { sha256: sha256(original) },
			performance: { raw: receipt, sha256: sha256(Buffer.from(receipt)), status: 'MATCHED', producerStageMs: { WRITE: 20 } }
		} }
	});
	const csv = await download(page, 'CSV');
	expect(csv).toContain('"sizeReductionPercent"');
	expect(csv).toContain("'=Architect review\nSecond line");
	await page.reload();
	await page.getByLabel('Search model').fill('missing');
	await expect(page.getByText('No saved runs match these filters.')).toBeVisible();
	await page.getByLabel('Search model').fill('Benchmark test');
	await page.getByLabel('Filter evolution').selectOption('e4');
	await page.getByLabel('Filter profile').selectOption('exact');
	await page.getByRole('button', { name: /Benchmark test model · E4/ }).click();
	await expect(page.getByRole('article', { name: 'Saved benchmark' })).toContainText('Architect review');
	const other = await browser.newContext();
	try {
		const fresh = await other.newPage();
		await fresh.goto('/benchmark');
		await expect(fresh.getByText('No saved runs match these filters.')).toBeVisible();
		for (let i = 0; i < 2; i++) await fresh.getByLabel('Import dataset JSON').setInputFiles(file('dataset.json', Buffer.from(raw)));
		await expect(fresh.getByRole('button', { name: /Benchmark test model · E4/ })).toHaveCount(1);
		expect(JSON.parse(await download(fresh, 'JSON')).runs).toEqual(data.runs);
	} finally { await other.close(); }
});

test('rejects the wrong format and BOMC profile, and keeps unmatched evidence unqualified', async ({ page }) => {
	await page.goto('/benchmark');
	const artifact = Buffer.from(makeTinyBomc12());
	await upload(page, 'wrong.bomc', Buffer.from('{}'));
	await expect(page.getByRole('alert')).toContainText('BOMC 1.2 only');
	await page.getByLabel(profileLabel).selectOption('visual');
	await upload(page, 'exact.bomc', artifact);
	await expect(page.getByRole('alert')).toContainText('embedded BOMC profile');
	await page.getByLabel(profileLabel).selectOption('exact');
	await page.getByLabel('Provenance sidecar (optional)').setInputFiles(file('bad.json', Buffer.from('{')));
	await page.getByRole('button', { name: 'Load model' }).click();
	await expect(page.getByRole('status')).toHaveText('Renderer ready');
	await expect(page.getByText(/Provenance sidecar not matched/)).toBeVisible();
	await page.getByLabel('Original SKP (optional)').setInputFiles(file('source.skp', Buffer.from('not a bound source')));
	await page.getByLabel('performance.json (optional)').setInputFiles(file('performance.json', Buffer.from('{')));
	await page.getByRole('button', { name: 'Save Benchmark' }).click();
	await expect(page.getByRole('alert')).toContainText('valid JSON');
	const unrelated = JSON.stringify({ schema_version: 'adaptive-preview-runtime-v1', timings: { total_wall_clock_ms: 1 } });
	await page.getByLabel('performance.json (optional)').setInputFiles(file('performance.json', Buffer.from(unrelated)));
	await page.getByRole('button', { name: 'Save Benchmark' }).click();
	const result = JSON.parse(await download(page, 'JSON'));
	expect(result.runs[0]).toMatchObject({
		evidenceLevel: 'file-only', provenance: null,
		measurements: { sizeReductionPercent: null, producerWallClockMs: null },
		diagnostics: { simpleBenchmark: { sourceBinding: 'NOT_RUN', performance: { raw: unrelated, status: 'NOT_RUN' } } }
	});
});

test('opens a local exporter-produced E4 Exact artifact', async ({ page }) => {
	test.setTimeout(90_000);
	const path = process.env.SIBAMBO_BENCHMARK_REAL_E4;
	test.skip(!path, 'Set SIBAMBO_BENCHMARK_REAL_E4 to a local Exact BOMC export.');
	const bytes = await readFile(path!);
	await page.goto('/benchmark');
	await upload(page, 'local-export.bomc', bytes);
	await expect(page.getByRole('status').filter({ hasText: 'Renderer ready' }).or(page.getByRole('alert'))).toBeVisible({ timeout: 45_000 });
	await expect(page.getByRole('alert')).toHaveCount(0);
	await expect(page.getByRole('status')).toHaveText('Renderer ready', { timeout: 45_000 });
	await page.getByRole('button', { name: 'Save Benchmark' }).click();
	const result = JSON.parse(await download(page, 'JSON'));
	expect(result.runs[0]).toMatchObject({ engine: 'e4', profile: 'exact', artifactSha256: sha256(bytes), measurements: { fileBytes: bytes.length } });
});

test('legacy Capture observations remain available in Benchmark History', async ({ page }) => {
	await page.goto('/historical/e2');
	// The header sets the theme on mount. setInputFiles can otherwise run before the legacy handlers attach.
	await expect(page.locator('html')).toHaveAttribute('data-theme', /^(light|dark)$/);
	await page.getByLabel('Artifact').setInputFiles(file('legacy.json', Buffer.from(bytesFor('e2'))));
	await page.getByRole('button', { name: 'Open model file' }).click();
	await expect(page.locator('.run-bar')).toContainText('Renderer ready');
	await page.getByRole('button', { name: 'Capture and save' }).click();
	await expect(page.locator('.notice')).toContainText('Saved E2 observation');
	await page.goto('/benchmark');
	await page.getByLabel('Search model').fill('legacy.json');
	await page.getByRole('button', { name: /· E2 · UNKNOWN/ }).click();
	await expect(page.getByRole('article', { name: 'Saved benchmark' })).toContainText('No visual notes recorded.');
	const data = JSON.parse(await download(page, 'JSON'));
	expect(data.runs).toHaveLength(1);
	expect(data.runs[0].screenshot).toMatch(/^data:image\/png;base64,/);
	expect(data.runs[0].diagnostics.simpleBenchmark).toBeUndefined();
});

test('a second model and an evolution switch clear attachments and review fields', async ({ page }) => {
	await page.goto('/benchmark');
	const bytes = Buffer.from(makeTinyBomc12());
	const original = page.getByLabel('Original SKP (optional)');
	const sidecar = page.getByLabel('Provenance sidecar (optional)');
	const performance = page.getByLabel('performance.json (optional)');
	await sidecar.setInputFiles(file('first-provenance.json', Buffer.from('{}')));
	await upload(page, 'first-model.bomc', bytes);
	await expect(page.getByRole('status')).toHaveText('Renderer ready');
	await original.setInputFiles(file('first.skp', Buffer.from('original evidence')));
	await performance.setInputFiles(file('first-performance.json', Buffer.from('{"receipt":"first"}')));
	await page.getByLabel(notesLabel).fill('First model notes only');
	await page.getByText('Optional review details').click();
	await page.getByLabel('Reviewer role').fill('Architect');
	await page.getByLabel('Reviewer experience').fill('10 years');
	await page.getByLabel('Consent recorded').selectOption('yes');
	await page.getByRole('button', { name: 'Save Benchmark' }).click();
	await expect(page.getByRole('status')).toHaveText('Benchmark saved on this browser.');

	const expectCleared = async () => {
		for (const input of [original, sidecar, performance]) await expect(input).toHaveValue('');
		for (const name of [notesLabel, 'Reviewer role', 'Reviewer experience', 'Consent recorded']) await expect(page.getByLabel(name)).toHaveValue('');
	};
	await upload(page, 'second-model.bomc', bytes);
	await expect(page.getByRole('status')).toHaveText('Renderer ready');
	await expectCleared();
	await page.getByRole('button', { name: 'Save Benchmark' }).click();
	await expect(page.getByRole('status')).toHaveText('Benchmark saved on this browser.');
	const data = JSON.parse(await download(page, 'JSON'));
	const second = data.runs.find((run: { fileName: string }) => run.fileName === 'second-model.bomc');
	expect(second).toMatchObject({ provenance: null, warnings: [], diagnostics: { simpleBenchmark: {
		original: null, performance: null, review: { notes: '', role: null, experience: null, consentRecorded: null }
	} } });
	expect(data.runs.find((run: { fileName: string }) => run.fileName === 'first-model.bomc').diagnostics.simpleBenchmark.review.notes).toBe('First model notes only');
	await performance.setInputFiles(file('second-performance.json', Buffer.from('{}')));
	await page.getByRole('combobox', { name: 'Evolution', exact: true }).selectOption('e3');
	await expect(page.getByLabel('Model artifact')).toHaveValue('');
	await expectCleared();
});

test('clearing the artifact picker discards that model\'s evidence and keeps later evidence-first entry possible', async ({ page }) => {
	await page.goto('/benchmark');
	const bytes = Buffer.from(makeTinyBomc12());
	await upload(page, 'first-model.bomc', bytes);
	await expect(page.getByRole('status')).toHaveText('Renderer ready');
	await page.getByLabel('Original SKP (optional)').setInputFiles(file('first.skp', Buffer.from('original evidence')));
	await page.getByLabel('performance.json (optional)').setInputFiles(file('first-performance.json', Buffer.from('{"receipt":"first"}')));
	await page.getByLabel(notesLabel).fill('Notes for the first model');
	await page.getByLabel('Model artifact').setInputFiles([]);
	for (const name of ['Original SKP (optional)', 'performance.json (optional)', notesLabel]) await expect(page.getByLabel(name)).toHaveValue('');
	await page.getByLabel(notesLabel).fill('Notes written before choosing the next model');
	await upload(page, 'second-model.bomc', bytes);
	await expect(page.getByLabel(notesLabel)).toHaveValue('Notes written before choosing the next model');
	await expect(page.getByRole('status')).toHaveText('Renderer ready');
	await page.getByRole('button', { name: 'Save Benchmark' }).click();
	await expect(page.getByRole('status')).toHaveText('Benchmark saved on this browser.');
	const data = JSON.parse(await download(page, 'JSON'));
	expect(data.runs).toHaveLength(1);
	expect(data.runs[0].diagnostics.simpleBenchmark).toMatchObject({ original: null, performance: null, review: { notes: 'Notes written before choosing the next model' } });
});
