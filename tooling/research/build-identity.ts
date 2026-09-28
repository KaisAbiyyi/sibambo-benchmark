import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

export type AppBuildIdentity = {
	schema: 'sibambo-app-build-identity-v2';
	app: string;
	version: string;
	commit: string;
	dirty: boolean;
	workingTree: {
		buildInputModifiedPaths: string[];
		buildInputUntrackedPaths: string[];
		otherModifiedPaths: string[];
		otherUntrackedPaths: string[];
		generatedOutputPaths: string[];
	};
	fingerprintScheme: 'sibambo-app-closure-sha256-v1';
	sourceSha256: string;
	buildConfigSha256: string;
	lockfileSha256: string | null;
	policySha256: string | null;
	dataManifestSha256: string | null;
	packageClosure: Array<{ name: string; version: string; manifestSha256: string }>;
	capturedAt: string;
};

const isSourceTest = (file: string) => /(?:^|\/)[^/]+\.(?:test|spec)\.[^/]+$/i.test(file);

const generatedOutputDirectoryNames = new Set([
	'.svelte-kit', '.vercel', 'build', 'coverage', 'dist', 'node_modules', 'playwright-report', 'test-results'
]);

function parsePorcelainStatus(output: string): Array<{ status: string; file: string }> {
	const records = output.split('\0');
	const entries: Array<{ status: string; file: string }> = [];
	for (let index = 0; index < records.length; index += 1) {
		const record = records[index];
		if (record.length < 4) continue;
		const status = record.slice(0, 2);
		entries.push({ status, file: record.slice(3) });
		if (status.includes('R') || status.includes('C')) {
			const originalFile = records[index + 1];
			if (originalFile) entries.push({ status, file: originalFile });
			index += 1;
		}
	}
	return entries;
}

function getGeneratedOutputRoot(file: string, knownRoots: readonly string[]): string | null {
	const normalized = file.replaceAll('\\', '/').replace(/\/+$/, '');
	return knownRoots.find((root) => normalized === root || normalized.startsWith(`${root}/`)) ?? null;
}

/** Hash shared workspace TypeScript configs that affect package compilation. */
export function fingerprintWorkspaceTypeScriptConfigs(repoRoot: string): string {
	const root = path.resolve(repoRoot);
	const fingerprint = createHash('sha256');
	for (const relative of ['tsconfig.json', 'packages/tsconfig.json']) {
		fingerprint.update(relative).update('\0').update(readFileSync(path.join(root, relative))).update('\0');
	}
	return fingerprint.digest('hex');
}

/** Fingerprint one app and its declared internal package closure without hashing unrelated domains. */
export function getAppBuildIdentity(options: {
	appName: string;
	appRoot: string;
	repoRoot: string;
	packageNames: string[];
}): AppBuildIdentity {
	const appRoot = path.resolve(options.appRoot);
	const repoRoot = path.resolve(options.repoRoot);
	const appManifest = JSON.parse(readFileSync(path.join(appRoot, 'package.json'), 'utf8')) as { version: string };
	const closure: Array<{ name: string; version: string; manifestSha256: string }> = [];
	const buildInputFiles = new Set<string>();
	const roots: Array<{ label: string; path: string; manifest: string }> = [{
		label: path.relative(repoRoot, appRoot).replaceAll('\\', '/'),
		path: path.join(appRoot, 'src'),
		manifest: path.join(appRoot, 'package.json')
	}];
	for (const name of [...new Set(options.packageNames)].sort()) {
		const packageRoot = path.join(repoRoot, 'packages', name.replace(/^@sibambo\//, ''));
		const manifestPath = path.join(packageRoot, 'package.json');
		const manifestBytes = readFileSync(manifestPath);
		const manifest = JSON.parse(manifestBytes.toString('utf8')) as { name: string; version: string };
		closure.push({ name: manifest.name, version: manifest.version, manifestSha256: createHash('sha256').update(manifestBytes).digest('hex') });
		roots.push({ label: path.relative(repoRoot, packageRoot).replaceAll('\\', '/'), path: path.join(packageRoot, 'src'), manifest: manifestPath });
	}
	const fingerprint = createHash('sha256');
	const buildConfigFingerprint = createHash('sha256');
	const addFile = (file: string, label: string) => {
		buildInputFiles.add(path.resolve(file));
		fingerprint.update(label.replaceAll('\\', '/')).update('\0').update(readFileSync(file)).update('\0');
	};
	const addBuildConfig = (file: string, label: string) => {
		buildInputFiles.add(path.resolve(file));
		buildConfigFingerprint.update(label.replaceAll('\\', '/')).update('\0').update(readFileSync(file)).update('\0');
	};
	const configNames = ['svelte.config.js', 'vite.config.ts', 'tsconfig.json', 'playwright.config.ts'];
	for (const root of roots) {
		addFile(root.manifest, path.relative(repoRoot, root.manifest));
		if (path.resolve(root.manifest) === path.join(appRoot, 'package.json')) {
			addBuildConfig(root.manifest, path.relative(repoRoot, root.manifest));
		}
		if (statSync(root.path).isDirectory()) {
			buildInputFiles.add(path.resolve(root.path));
			const walk = (directory: string) => {
				for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
					const absolute = path.join(directory, entry.name);
					if (entry.isDirectory()) walk(absolute);
					else if (entry.isFile()) {
						const relative = path.relative(root.path, absolute).replaceAll('\\', '/');
						if (!isSourceTest(relative)) addFile(absolute, `${root.label}/src/${relative}`);
					}
				}
			};
			walk(root.path);
		}
		for (const name of configNames) {
			const file = path.join(path.dirname(root.manifest), name);
			try {
				const label = path.relative(repoRoot, file);
				addFile(file, label);
				if (path.dirname(root.manifest) === appRoot) addBuildConfig(file, label);
			} catch { /* package configs are optional */ }
		}
	}
	const workspaceManifest = path.join(repoRoot, 'package.json');
	const lockfile = path.join(repoRoot, 'bun.lock');
	const buildIdentitySource = path.join(repoRoot, 'tooling/research/build-identity.ts');
	addFile(workspaceManifest, 'package.json');
	addFile(lockfile, 'bun.lock');
	addFile(buildIdentitySource, 'tooling/research/build-identity.ts');
	addBuildConfig(workspaceManifest, 'package.json');
	addBuildConfig(lockfile, 'bun.lock');
	addBuildConfig(buildIdentitySource, 'tooling/research/build-identity.ts');
	const workspaceTypeScriptConfigsSha256 = fingerprintWorkspaceTypeScriptConfigs(repoRoot);
	for (const relative of ['tsconfig.json', 'packages/tsconfig.json']) buildInputFiles.add(path.resolve(repoRoot, relative));
	fingerprint.update('workspace-typescript-configs-sha256').update('\0').update(workspaceTypeScriptConfigsSha256).update('\0');
	buildConfigFingerprint.update('workspace-typescript-configs-sha256').update('\0').update(workspaceTypeScriptConfigsSha256).update('\0');
	const policyPath = path.join(repoRoot, 'packages/provenance/src/policies/e4-v1.ts');
	const dataManifestPath = path.join(appRoot, 'src/lib/server/research-catalog.json');
	const policySha256 = statSync(policyPath, { throwIfNoEntry: false })?.isFile()
		? createHash('sha256').update(readFileSync(policyPath)).digest('hex') : null;
	const dataManifestSha256 = statSync(dataManifestPath, { throwIfNoEntry: false })?.isFile()
		? createHash('sha256').update(readFileSync(dataManifestPath)).digest('hex') : null;
	if (policySha256) buildInputFiles.add(path.resolve(policyPath));
	if (dataManifestSha256) buildInputFiles.add(path.resolve(dataManifestPath));
	const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim();
	const statusEntries = parsePorcelainStatus(execFileSync('git', ['status', '--porcelain=v1', '-z', '--untracked-files=all'], { cwd: repoRoot, encoding: 'utf8' }));
	const isBuildInput = (file: string) => {
		const absolute = path.resolve(repoRoot, file);
		if (buildInputFiles.has(absolute)) return true;
		for (const sourceRoot of roots.map((root) => path.resolve(root.path))) {
			const relative = path.relative(sourceRoot, absolute).replaceAll('\\', '/');
			if (relative && !relative.startsWith('../') && relative !== '..' && !path.isAbsolute(relative) && !isSourceTest(relative)) return true;
		}
		return false;
	};
	const ignoredEntries = parsePorcelainStatus(execFileSync('git', ['status', '--porcelain=v1', '-z', '--ignored=matching'], { cwd: repoRoot, encoding: 'utf8' }));
	const appRelative = path.relative(repoRoot, appRoot).replaceAll('\\', '/');
	const packageRelativeRoots = roots.slice(1).map((root) => path.relative(repoRoot, path.dirname(root.path)).replaceAll('\\', '/'));
	const generatedOutputRoots = new Set(['.vercel', 'node_modules']);
	for (const name of ['.vercel', '.svelte-kit', 'build', 'coverage', 'dist', 'node_modules', 'playwright-report', 'test-results']) {
		generatedOutputRoots.add(`${appRelative}/${name}`);
	}
	for (const packageRoot of packageRelativeRoots) {
		for (const name of ['build', 'coverage', 'dist', 'node_modules']) generatedOutputRoots.add(`${packageRoot}/${name}`);
	}
	const knownOutputRoots = [...generatedOutputRoots].sort((a, b) => b.length - a.length || a.localeCompare(b));
	const normalizedPath = (file: string) => file.replaceAll('\\', '/');
	const buildInputModifiedPaths = [...new Set(statusEntries
		.filter(({ status, file }) => status !== '??' && isBuildInput(file))
		.map(({ file }) => normalizedPath(file)))].sort();
	const buildInputUntrackedPaths = [...new Set(statusEntries
		.filter(({ status, file }) => status === '??' && isBuildInput(file))
		.map(({ file }) => normalizedPath(file)))].sort();
	const otherModifiedPaths = [...new Set(statusEntries
		.filter(({ status, file }) => status !== '??' && !isBuildInput(file) && !getGeneratedOutputRoot(file, knownOutputRoots))
		.map(({ file }) => normalizedPath(file)))].sort();
	const otherUntrackedPaths = [...new Set(statusEntries
		.filter(({ status, file }) => status === '??' && !isBuildInput(file) && !getGeneratedOutputRoot(file, knownOutputRoots))
		.map(({ file }) => normalizedPath(file)))].sort();
	const generatedOutputPaths = [...new Set([...statusEntries, ...ignoredEntries]
		.map(({ file }) => getGeneratedOutputRoot(file, knownOutputRoots))
		.filter((file): file is string => file !== null))].sort();
	const workingTree = { buildInputModifiedPaths, buildInputUntrackedPaths, otherModifiedPaths, otherUntrackedPaths, generatedOutputPaths };
	const dirty = buildInputModifiedPaths.length > 0 || buildInputUntrackedPaths.length > 0;
	const lock = readFileSync(path.join(repoRoot, 'bun.lock'));
	return {
		schema: 'sibambo-app-build-identity-v2',
		app: options.appName,
		version: appManifest.version,
		commit,
		dirty,
		workingTree,
		fingerprintScheme: 'sibambo-app-closure-sha256-v1',
		sourceSha256: fingerprint.digest('hex'),
		buildConfigSha256: buildConfigFingerprint.digest('hex'),
		lockfileSha256: createHash('sha256').update(lock).digest('hex'),
		policySha256,
		dataManifestSha256,
		packageClosure: closure,
		capturedAt: new Date().toISOString()
	};
}
