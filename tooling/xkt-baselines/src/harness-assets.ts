import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { identify, readBytes } from './prepare';
import { sha256Hex } from '../../glb-baselines/src/hash';
import { pinnedPackage, PINNED_BASIS_PATH } from './toolchain';

export function materializeHarness(destination: string) {
	const out = resolve(destination);
	const sdk = pinnedPackage('@xeokit/xeokit-sdk');
	const loaders = pinnedPackage('@loaders.gl/textures');
	mkdirSync(join(out, 'basis'), { recursive: true });
	const files = [
		[join(import.meta.dir, '../harness/index.html'), 'index.html'],
		[join(sdk.directory, 'dist/xeokit-sdk.es.js'), 'xeokit-sdk.es.js'],
		...['basis_transcoder.js', 'basis_transcoder.wasm'].map((name) => [join(loaders.directory, PINNED_BASIS_PATH, name), `basis/${name}`])
	];
	const assets = Object.fromEntries(files.map(([source, name]) => {
		const target = join(out, name);
		copyFileSync(source, target);
		return [name, identify(target, readBytes(target)).sha256];
	}));
	const build = { sdkVersion: sdk.version, loadersTexturesVersion: loaders.version, assets, buildId: sha256Hex(JSON.stringify(assets)) };
	writeFileSync(join(out, 'build.json'), JSON.stringify(build, null, 2) + '\n');
	return build;
}
