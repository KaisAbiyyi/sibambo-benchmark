import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const workerPaths = [
	new URL('../src/lib/research/e4-import.worker.ts', import.meta.url),
	new URL('../../rooms/src/lib/e4-import.worker.ts', import.meta.url),
	new URL('../../editor/src/lib/e4-import.worker.ts', import.meta.url)
];

describe('app E4 worker preparation contract', () => {
	test.each(workerPaths)('%s requests Solid geometry and uses shared surface preparation', (path) => {
		const worker = readFileSync(fileURLToPath(path), 'utf8');
		expect(worker).toContain('prepareSolid: true');
		expect(worker).toContain('prepareApplicationRenderScene(');
		expect(worker).toContain('onSolidPreparationProgress');
		expect(worker).toContain('building-solid-edges');
		expect(worker).toContain('resolving-solid-surfaces');
	});
});
