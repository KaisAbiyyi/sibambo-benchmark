import { plugin } from 'bun';

/**
 * Loads the BOMC reader without its image step. Decoding colorized and JPEG-mapped textures needs browser image APIs that Bun does not have,
 * and it only fills texture assets. Every other step, including the encoded texture hash check, runs unchanged. The exact call sites are
 * replaced in memory; if the loader changes, this fails instead of silently reading something else.
 */
const REPLACEMENTS: Array<[string, string]> = [
	['await hydrateSemanticMaterials(materials, textures, { isCancelled: callbacks?.isCancelled })', 'await hydrateSemanticMaterials([], [], {})'],
	['await decodeBomcJcmToPng(encodedBytes, widths[index], heights[index], options)', '{ bytes: encodedBytes, sha256: await digestSha256(encodedBytes) }']
];

export function withoutImageDecoding(source: string) {
	return REPLACEMENTS.reduce((text, [from, to]) => {
		if (text.split(from).length !== 2) throw new Error(`bomc-loader.ts changed: expected one "${from}".`);
		return text.replace(from, () => to);
	}, source);
}

let registered = false;
export function importGeometryLoader() {
	if (!registered) {
		registered = true;
		plugin({ name: 'bomc-geometry-only', setup(build) {
			build.onLoad({ filter: /[\\/]e4-import[\\/]src[\\/]bomc-loader\.ts$/ }, async ({ path }) => ({ contents: withoutImageDecoding(await Bun.file(path).text()), loader: 'ts' }));
		} });
	}
	return import('../../../packages/e4-import/src/bomc-loader');
}
