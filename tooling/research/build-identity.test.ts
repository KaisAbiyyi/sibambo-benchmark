import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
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

	test('separates build inputs, unrelated files, and allowlisted generated outputs', () => {
		const root = mkdtempSync(path.join(repoRoot, '.tmp-build-identity-working-tree-'));
		const appRoot = path.join(root, 'apps/demo');
		const write = (relative: string, contents: string) => {
			const file = path.join(root, relative);
			mkdirSync(path.dirname(file), { recursive: true });
			writeFileSync(file, contents);
		};
		const git = (args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
		try {
			write('package.json', '{"name":"fixture","version":"1.0.0"}');
			write('bun.lock', 'fixture lockfile');
			write('tsconfig.json', '{"compilerOptions":{"strict":true}}');
			write('packages/tsconfig.json', '{"extends":"../tsconfig.json"}');
			write('tooling/research/build-identity.ts', 'export {};');
			write('apps/demo/package.json', '{"name":"demo","version":"1.0.0"}');
			write('apps/demo/src/index.ts', 'export const value = 1;');
			write('README.md', 'fixture');
			write('.gitignore', '/apps/demo/.svelte-kit/\n/apps/demo/.private-cache/\n');
			git(['init', '--quiet']);
			git(['config', 'user.name', 'Build Identity Test']);
			git(['config', 'user.email', 'build-identity-test@example.invalid']);
			git(['add', '--all']);
			git(['commit', '--quiet', '-m', 'fixture']);

			write('apps/demo/.svelte-kit/output.js', 'generated');
			write('apps/demo/dist/generated.js', 'untracked generated output');
			write('apps/demo/.private-cache/secret.txt', 'ignored but not a known output');
			const generatedOnly = getAppBuildIdentity({ appName: 'demo', appRoot, repoRoot: root, packageNames: [] });
			expect(generatedOnly.dirty).toBe(false);
			expect(generatedOnly.workingTree).toEqual({
				buildInputModifiedPaths: [], buildInputUntrackedPaths: [], otherModifiedPaths: [], otherUntrackedPaths: [],
				generatedOutputPaths: ['apps/demo/.svelte-kit', 'apps/demo/dist']
			});

			write('apps/demo/src/index.ts', 'export const value = 2;');
			write('apps/demo/src/new.ts', 'export const added = true;');
			write('README.md', 'unrelated modified file');
			write('notes.txt', 'unrelated untracked file');
			const identity = getAppBuildIdentity({ appName: 'demo', appRoot, repoRoot: root, packageNames: [] });
			expect(identity.dirty).toBe(true);
			expect(identity).not.toHaveProperty('buildInputChanges');
			expect(identity).not.toHaveProperty('generatedOutputPaths');
			expect(identity.workingTree).toEqual({
				buildInputModifiedPaths: ['apps/demo/src/index.ts'],
				buildInputUntrackedPaths: ['apps/demo/src/new.ts'],
				otherModifiedPaths: ['README.md'],
				otherUntrackedPaths: ['notes.txt'],
				generatedOutputPaths: ['apps/demo/.svelte-kit', 'apps/demo/dist']
			});
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});
