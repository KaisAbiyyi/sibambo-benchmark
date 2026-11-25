import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

export const XKT_RECIPE = 'xkt-1.3.2-tex4';
export const XKT_TIMEOUT_MS = 1_800_000;
export const PINNED_BASIS_PATH = 'dist/libs';
export const PINS = {
	'@gltf-transform/core': '4.5.1',
	'@gltf-transform/extensions': '4.5.1',
	'@loaders.gl/textures': '4.3.4',
	'@xeokit/xeokit-convert': '1.3.2',
	'@xeokit/xeokit-sdk': '2.6.114',
	pako: '2.1.0',
	sharp: '0.35.5'
} as const;
export const localRequire = createRequire(import.meta.url);

export function pinnedPackage(name: keyof typeof PINS, importer = localRequire, specifier: string = name) {
	const entry = importer.resolve(specifier);
	let directory = dirname(entry);
	for (;;) {
		const metadata = join(directory, 'package.json');
		if (existsSync(metadata)) {
			const { name: installed, version } = JSON.parse(readFileSync(metadata, 'utf8'));
			if (installed === name) {
				if (version !== PINS[name]) throw new Error(`${name} drift: expected ${PINS[name]}, got ${version}.`);
				return { directory, entry, version: PINS[name] };
			}
		}
		const parent = dirname(directory);
		if (parent === directory) throw new Error(`Package identity missing for ${name}.`);
		directory = parent;
	}
}
