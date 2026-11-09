import { expect, test } from '@playwright/test';

test('mobile Benchmark navigation, dataset shortcuts, and import controls stay reachable', async ({ page }) => {
	for (const width of [320, 390, 430]) {
		await page.setViewportSize({ width, height: 844 });
		for (const route of ['/benchmark', '/dataset', '/capture', '/historical/e2']) {
			await page.goto(route);
			const navigation = page.getByRole('navigation', { name: 'Benchmark mobile navigation' });
			await expect(navigation).toBeVisible();
			const appsMenu = page.locator('.mobile-app-menu');
			const appsSummary = appsMenu.locator(':scope > summary');
			const appsBox = await appsSummary.boundingBox();
			expect(appsBox?.height).toBeGreaterThanOrEqual(44);
			await appsSummary.click();
			await expect(appsMenu.getByRole('link', { name: 'Rooms workspace' })).toBeVisible();
			await expect(appsMenu.getByRole('link', { name: 'Editor workspace' })).toBeVisible();
			// Research tools stay one tap away in the menu; the bar itself only carries the two primary destinations.
			for (const label of ['Five-way study', 'E4 capture']) await expect(appsMenu.getByRole('link', { name: label })).toBeVisible();
			await appsSummary.click();
			for (const label of ['New benchmark', 'Saved results']) {
				const link = navigation.getByRole('link', { name: label, exact: true });
				await expect(link).toBeVisible();
				const box = await link.boundingBox();
				expect(box?.height).toBeGreaterThanOrEqual(44);
			}
			const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
			expect(overflow).toBeLessThanOrEqual(1);

			if (route === '/capture' || route === '/historical/e2') {
				for (const label of ['Choose model file']) {
					const button = page.getByRole('button', { name: label });
					const box = await button.boundingBox();
					expect(box?.height).toBeGreaterThanOrEqual(44);
				}
				const sourceDetails = page.locator('.optional-source-record');
				const sourceSummary = sourceDetails.locator(':scope > summary');
				const sourceSummaryBox = await sourceSummary.boundingBox();
				expect(sourceSummaryBox?.height).toBeGreaterThanOrEqual(44);
				await sourceSummary.click();
				await expect(sourceDetails.getByRole('button', { name: 'Choose provenance JSON' })).toBeVisible();
			}
		}
	}
});

test('dataset section shortcuts lead to readable single-column engine workspaces on a phone', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/dataset');
	const shortcuts = page.getByRole('navigation', { name: 'Dataset sections' });
	await expect(shortcuts).toBeVisible();
	const compare = shortcuts.getByRole('link', { name: 'Compare runs' });
	const box = await compare.boundingBox();
	expect(box?.height).toBeGreaterThanOrEqual(44);
	await compare.click();
	await expect(page).toHaveURL(/#run-comparison$/);
	await expect(page.locator('#run-comparison')).toBeInViewport();

	const cards = page.locator('.engine');
	const first = await cards.nth(0).boundingBox();
	const second = await cards.nth(1).boundingBox();
	expect(first).not.toBeNull();
	expect(second).not.toBeNull();
	expect(Math.abs((first?.x ?? 0) - (second?.x ?? 0))).toBeLessThanOrEqual(1);
	expect((second?.y ?? 0)).toBeGreaterThan((first?.y ?? 0));
});

test('historical navigation stays on the selected engine across E1, E2, and E3', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	for (const engine of ['e1', 'e2', 'e3']) {
		await page.goto(`/historical/${engine}`);
		const menu = page.locator('.mobile-app-menu');
		await menu.locator(':scope > summary').click();
		const historicalLink = menu.getByRole('link', { name: `${engine.toUpperCase()} historical import` });
		await expect(historicalLink).toHaveAttribute('href', `/historical/${engine}`);
		await expect(historicalLink).toHaveAttribute('aria-current', 'page');
	}
});

test('unsaved historical source selection is preserved when route navigation is cancelled', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/historical/e2');
	const stagedName = 'unsaved-e2-source.json';
	await page.getByLabel('Artifact').setInputFiles({ name: stagedName, mimeType: 'application/json', buffer: Buffer.from('{}') });
	await page.evaluate(() => {
		window.sessionStorage.removeItem('mobile-route-guard-message');
		Object.defineProperty(window, 'confirm', { configurable: true, value: (message: string) => {
			window.sessionStorage.setItem('mobile-route-guard-message', message);
			return false;
		} });
	});
	await page.getByRole('navigation', { name: 'Benchmark mobile navigation' }).getByRole('link', { name: 'Saved results', exact: true }).click();
	await expect(page).toHaveURL(/\/historical\/e2$/);
	await expect.poll(() => page.evaluate(() => window.sessionStorage.getItem('mobile-route-guard-message'))).toContain('staged files');
	await expect.poll(() => page.getByLabel('Artifact').evaluate((element) => (element as HTMLInputElement).files?.[0]?.name)).toBe(stagedName);
});

test('viewport code is deferred until a model is admitted', async ({ page }) => {
	for (const route of ['/benchmark', '/dataset', '/capture', '/historical/e2']) {
		await page.goto(route);
		const largeInitialChunks = await page.evaluate(() => performance.getEntriesByType('resource')
			.filter((resource) => resource.name.includes('/_app/immutable/') && resource.name.endsWith('.js'))
			.filter((resource) => (resource as PerformanceResourceTiming).decodedBodySize > 500_000)
			.map((resource) => ({ name: resource.name, bytes: (resource as PerformanceResourceTiming).decodedBodySize })));
		expect(largeInitialChunks, `${route} should not download a viewport chunk before admission`).toEqual([]);
	}
});
