import { expect, test, type Page } from '@playwright/test';
import type { HarnessTrialState } from '../src/lib/harness/contract';

async function waitTrial(page: Page, url: string, timeout = 45_000): Promise<HarnessTrialState> {
	await page.goto(url, { waitUntil: 'domcontentloaded' });
	await page.waitForFunction(
		() => {
			const w = window as unknown as { __trial?: { status?: string } };
			return Boolean(w.__trial && w.__trial.status && w.__trial.status !== 'loading');
		},
		undefined,
		{ timeout }
	);
	return page.evaluate(() => (window as unknown as { __trial: HarnessTrialState }).__trial);
}

test.describe('WP4 /harness browser route', () => {
	test('loads all BOMC and GLB conditions cleanly with valid E-TIMING and rendered canvas', async ({ page }) => {
		test.setTimeout(180_000);
		const cases: Array<[string, string]> = [
			['glb-standard', '/five-way-demo/standard.glb'],
			['glb-meshopt', '/five-way-demo/meshopt.glb'],
			['glb-meshopt-gt', '/five-way-demo/meshopt.glb'],
			['glb-draco', '/five-way-demo/draco.glb'],
			['bomc-exact', '/five-way-demo/bomc-exact.bomc'],
			['bomc-visual', '/five-way-demo/bomc-visual.bomc']
		];

		for (const [condition, src] of cases) {
			const trial = await waitTrial(page, `/harness?condition=${condition}&src=${encodeURIComponent(src)}&w=800&h=600`);
			expect(trial.status, `${condition} failed: ${trial.error}`).toBe('ready');
			expect(trial.schema).toBe('sibambo-load-trial-v2');
			expect(trial.condition).toBe(condition);
			expect(trial.bytes).toBeGreaterThan(0);
			expect(trial.fetchMs).not.toBeNull();
			expect(trial.fetchMs!).toBeGreaterThanOrEqual(0);
			expect(trial.fmfMs).not.toBeNull();
			expect(trial.fmfMs!).toBeGreaterThanOrEqual(0);
			expect(trial.readyMs).not.toBeNull();
			expect(trial.readyMs!).toBeGreaterThanOrEqual(trial.fmfMs!);
			expect(trial.totalMs).toBeGreaterThanOrEqual(trial.readyMs!);
			expect(trial.buildId).toMatch(/^[a-f0-9]{64}$/);
			expect(trial.renderer).toBeTruthy();
			const canvas = page.locator('[data-testid="harness-viewport"] canvas');
			await expect(canvas).toBeVisible();
			const dataUrlLen = await canvas.evaluate((el) => (el as HTMLCanvasElement).toDataURL('image/png').length);
			expect(dataUrlLen).toBeGreaterThan(1000);
		}
	});

	test('fails closed on invalid args, external URL, HTTP 404, corrupt GLB/BOMC, and timeout', async ({ page }) => {
		const invalidCond = await waitTrial(page, '/harness?condition=bad&src=/five-way-demo/standard.glb');
		expect(invalidCond.status).toBe('failed');
		expect(invalidCond.failureReason).toBe('INVALID_ARGS');
		expect(invalidCond.fmfMs).toBeNull();
		expect(invalidCond.readyMs).toBeNull();

		const externalSrc = await waitTrial(page, '/harness?condition=glb-standard&src=https://example.com/evil.glb');
		expect(externalSrc.status).toBe('failed');
		expect(externalSrc.failureReason).toBe('INVALID_ARGS');

		const missingSrc = await waitTrial(page, '/harness?condition=glb-standard&src=/five-way-demo/does-not-exist-404.glb');
		expect(missingSrc.status).toBe('failed');
		expect(missingSrc.failureReason).toBe('FETCH_ERROR');
		expect(missingSrc.error).toContain('404');
		expect(missingSrc.fmfMs).toBeNull();

		const isCorruptGlb = (url: URL) => url.pathname === '/five-way-demo/corrupt.glb';
		await page.route(isCorruptGlb, (route) =>
			route.fulfill({
				status: 200,
				contentType: 'application/octet-stream',
				body: Buffer.from('NOT-A-VALID-GLB-PAYLOAD')
			})
		);
		const corruptGlb = await waitTrial(page, '/harness?condition=glb-standard&src=/five-way-demo/corrupt.glb');
		expect(corruptGlb.status).toBe('failed');
		expect(corruptGlb.failureReason).toBe('DECODE_ERROR');
		expect(corruptGlb.fmfMs).toBeNull();
		await page.unroute(isCorruptGlb);

		const isCorruptBomc = (url: URL) => url.pathname === '/five-way-demo/corrupt.bomc';
		await page.route(isCorruptBomc, (route) =>
			route.fulfill({
				status: 200,
				contentType: 'application/octet-stream',
				body: Buffer.from('BAD-BOMC-BYTES')
			})
		);
		const corruptBomc = await waitTrial(page, '/harness?condition=bomc-exact&src=/five-way-demo/corrupt.bomc');
		expect(corruptBomc.status).toBe('failed');
		expect(corruptBomc.failureReason).not.toBeNull();
		expect(corruptBomc.fmfMs).toBeNull();
		await page.unroute(isCorruptBomc);

		const isSlowTimeout = (url: URL) => url.pathname === '/five-way-demo/slow-timeout.glb';
		await page.route(isSlowTimeout, async (route) => {
			await new Promise((r) => setTimeout(r, 800));
			await route.fulfill({ status: 404, body: 'late' });
		});
		const timedOut = await waitTrial(page, '/harness?condition=glb-standard&src=/five-way-demo/slow-timeout.glb&timeoutMs=50');
		expect(timedOut.status).toBe('failed');
		expect(timedOut.failureReason).toBe('TIMEOUT');
		expect(timedOut.fmfMs).toBeNull();
		expect(timedOut.readyMs).toBeNull();
		await page.unroute(isSlowTimeout);
	});
});
