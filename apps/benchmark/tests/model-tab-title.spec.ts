import { expect, test, type Page } from '@playwright/test';
import { makeTinyBomc12 } from '../../../tooling/test-fixtures/tiny-bomc';
import { bytesFor } from '../unit/helpers/research-fixtures';

async function holdFileRead(page: Page, fileName: string) {
	await page.addInitScript((heldName) => {
		const original = File.prototype.arrayBuffer;
		File.prototype.arrayBuffer = function () {
			const file = this;
			if (file.name !== heldName) return original.call(file);
			return new Promise<ArrayBuffer>((resolve, reject) => {
				Object.defineProperty(window, '__releaseModelTitleFile', {
					configurable: true,
					value: () => original.call(file).then(resolve, reject)
				});
			});
		};
	}, fileName);
}

async function releaseFileRead(page: Page) {
	await page.evaluate(() => (window as Window & { __releaseModelTitleFile?: () => void }).__releaseModelTitleFile?.());
}

test('Benchmark E4 capture tab follows successful model commits and restores its default on unload', async ({ page }) => {
	test.setTimeout(120000);
	await holdFileRead(page, 'staged-capture-two.bomc');
	await page.goto('/capture');
	await expect.poll(() => page.title()).toBe('Benchmark E4 capture');

	const first = Buffer.from(makeTinyBomc12({ modelName: '', sourceFileName: 'Capture Source One.skp' }));
	await page.getByLabel('BOMC 1.2 file').setInputFiles({ name: 'selected-one.bomc', mimeType: 'application/octet-stream', buffer: first });
	await page.getByRole('button', { name: 'Open model file' }).click();
	await expect.poll(() => page.title()).toBe('Capture Source One');
	await expect(page.locator('.viewport canvas')).toBeVisible();

	page.on('dialog', (dialog) => dialog.accept());
	const second = Buffer.from(makeTinyBomc12({ modelName: 'Capture Model Two', sourceFileName: 'other-source.skp' }));
	await page.getByLabel('BOMC 1.2 file').setInputFiles({ name: 'staged-capture-two.bomc', mimeType: 'application/octet-stream', buffer: second });
	await page.getByRole('button', { name: 'Open model file' }).click();
	await expect.poll(() => page.evaluate(() => typeof (window as Window & { __releaseModelTitleFile?: () => void }).__releaseModelTitleFile)).toBe('function');
	await expect.poll(() => page.title()).toBe('Capture Source One');
	await releaseFileRead(page);
	await expect.poll(() => page.title()).toBe('Capture Model Two');
	await expect(page.locator('.viewport canvas')).toBeVisible();

	await page.getByLabel('BOMC 1.2 file').setInputFiles({ name: 'broken-capture-replacement.bomc', mimeType: 'application/octet-stream', buffer: Buffer.from('broken BOMC') });
	await page.getByRole('button', { name: 'Open model file' }).click();
	await expect(page.getByRole('alert')).toBeVisible();
	await expect.poll(() => page.title()).toBe('Capture Model Two');
	await page.getByRole('button', { name: 'Unload', exact: true }).click();
	await expect.poll(() => page.title()).toBe('Benchmark E4 capture');
});

test('Benchmark historical tab uses the selected artifact name and restores the engine title on unload', async ({ page }) => {
	test.setTimeout(120000);
	await holdFileRead(page, 'staged-historical-two.json');
	const bytes = Buffer.from(bytesFor('e1'));
	await page.goto('/historical/e1');
	await expect.poll(() => page.title()).toBe('E1 historical capture · Benchmark');

	page.on('dialog', (dialog) => dialog.accept());
	await page.getByLabel('Artifact').setInputFiles({ name: 'historical model one.json', mimeType: 'application/json', buffer: bytes });
	await page.getByRole('button', { name: 'Open model file' }).click();
	await expect.poll(() => page.title()).toBe('historical model one');
	await expect(page.locator('.viewport canvas')).toBeVisible();

	await page.getByLabel('Artifact').setInputFiles({ name: 'staged-historical-two.json', mimeType: 'application/json', buffer: bytes });
	await page.getByRole('button', { name: 'Open model file' }).click();
	await expect.poll(() => page.evaluate(() => typeof (window as Window & { __releaseModelTitleFile?: () => void }).__releaseModelTitleFile)).toBe('function');
	await expect.poll(() => page.title()).toBe('historical model one');
	await releaseFileRead(page);
	await expect.poll(() => page.title()).toBe('staged-historical-two');
	await expect(page.locator('.viewport canvas')).toBeVisible();

	await page.getByLabel('Artifact').setInputFiles({ name: 'broken-historical.json', mimeType: 'application/json', buffer: Buffer.from('{') });
	await page.getByRole('button', { name: 'Open model file' }).click();
	await expect(page.getByRole('alert')).toBeVisible();
	await expect.poll(() => page.title()).toBe('staged-historical-two');
	await page.getByRole('button', { name: 'Unload', exact: true }).click();
	await expect.poll(() => page.title()).toBe('E1 historical capture · Benchmark');
});
