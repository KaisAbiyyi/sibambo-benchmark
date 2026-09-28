import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'bun:test';
import { fingerprintWorkspaceTypeScriptConfigs, getAppBuildIdentity } from './build-identity';

const repoRoot = process.cwd();
const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

describe('independent app build identity', () => {
	test('includes both shared workspace TypeScript configs in its compilation fingerprint', () => {
		const root = mkdtempSync(path.join(repoRoot, '.tmp-tsconfig-fingerprint-'));
		const packages = path.join(root, 'packages');
		mkdirSync(packages);
		const rootConfig = path.join(root, 'tsconfig.json');
		const packagesConfig = path.join(packages, 'tsconfig.json');
		writeFileSync(rootConfig, '{"compilerOptions":{"strict":true}}');
		writeFileSync(packagesConfig, '{"extends":"../tsconfig.json"}');
		try {
			const initial = fingerprintWorkspaceTypeScriptConfigs(root);
			writeFileSync(rootConfig, '{"compilerOptions":{"strict":false}}');
			expect(fingerprintWorkspaceTypeScriptConfigs(root)).not.toBe(initial);
			writeFileSync(rootConfig, '{"compilerOptions":{"strict":true}}');
			writeFileSync(packagesConfig, '{"extends":"../tsconfig.json","include":[]}');
			expect(fingerprintWorkspaceTypeScriptConfigs(root)).not.toBe(initial);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	test('reports the research data manifest and E4 policy as named evidence', () => {
		const identity = getAppBuildIdentity({
			appName: 'benchmark', appRoot: path.join(repoRoot, 'apps/benchmark'), repoRoot,
			packageNames: ['@sibambo/contracts', '@sibambo/e4-import', '@sibambo/provenance', '@sibambo/scene-runtime', '@sibambo/viewport']
		});

		expect(identity).toMatchObject({
			dataManifestSha256: sha256(path.join(repoRoot, 'apps/benchmark/src/lib/server/research-catalog.json')),
			policySha256: sha256(path.join(repoRoot, 'packages/provenance/src/policies/e4-v1.ts'))
		});
		expect(identity.buildConfigSha256).toMatch(/^[a-f0-9]{64}$/);
	});

	test('records an unavailable data manifest explicitly for apps without capture catalogs', () => {
		const appRoot = mkdtempSync(path.join(repoRoot, 'tooling/research/.tmp-app-without-catalog-'));
		mkdirSync(path.join(appRoot, 'src'));
		writeFileSync(path.join(appRoot, 'package.json'), JSON.stringify({ version: '0.1.0' }));
		try {
			const identity = getAppBuildIdentity({
				appName: 'empty-app', appRoot, repoRoot,
				packageNames: ['@sibambo/contracts', '@sibambo/e4-import', '@sibambo/provenance', '@sibambo/scene-runtime', '@sibambo/viewport']
			});

			expect(identity.dataManifestSha256).toBeNull();
		} finally {
			rmSync(appRoot, { recursive: true, force: true });
		}
	});
});
