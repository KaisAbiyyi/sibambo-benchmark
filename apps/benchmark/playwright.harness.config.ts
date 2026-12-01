import { defineConfig } from '@playwright/test';
import base from './playwright.config';

export default defineConfig({
	...base,
	testMatch: ['harness.spec.ts'],
	use: {
		...base.use,
		launchOptions: {
			args: ['--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist']
		}
	}
});
