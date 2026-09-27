import type { Page } from '@playwright/test';

type DelayedViewportWindow = Window & {
	__benchmarkAdapterRequestCount?: number;
	__benchmarkFirstAdapterStarted?: () => Promise<void>;
	__benchmarkReleaseAdapter?: (index: number) => void;
};

/** Hold renderer initialization so route cancellation can be exercised during mount. */
export async function delayViewportMount(page: Page) {
	await page.addInitScript(() => {
		const testWindow = window as DelayedViewportWindow;
		let firstAdapterStarted!: () => void;
		const firstStarted = new Promise<void>((resolve) => { firstAdapterStarted = resolve; });
		const adapterResolvers: Array<(adapter: null) => void> = [];
		testWindow.__benchmarkAdapterRequestCount = 0;
		testWindow.__benchmarkFirstAdapterStarted = () => firstStarted;
		testWindow.__benchmarkReleaseAdapter = (index) => adapterResolvers[index]?.(null);
		Object.defineProperty(navigator, 'gpu', {
			configurable: true,
			value: {
				requestAdapter: () => {
					const index = testWindow.__benchmarkAdapterRequestCount ?? 0;
					testWindow.__benchmarkAdapterRequestCount = index + 1;
					if (index === 0) firstAdapterStarted();
					return new Promise<null>((resolve) => { adapterResolvers[index] = resolve; });
				}
			}
		});
	});
}

export async function waitForViewportMount(page: Page) {
	await page.evaluate(async () => {
		const testWindow = window as DelayedViewportWindow;
		await testWindow.__benchmarkFirstAdapterStarted?.();
	});
}

export async function viewportAdapterRequestCount(page: Page) {
	return page.evaluate(() => (window as DelayedViewportWindow).__benchmarkAdapterRequestCount ?? 0);
}

export async function releaseViewportAdapter(page: Page, index: number) {
	await page.evaluate((adapterIndex) => {
		(window as DelayedViewportWindow).__benchmarkReleaseAdapter?.(adapterIndex);
	}, index);
}
