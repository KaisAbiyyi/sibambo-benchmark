import { resolve } from 'node:path';

/** Resolve configured relative capture paths against the repository root from any launch directory. */
export function resolveCaptureRoot(repoRoot: string, dataRoot: string, override?: string) {
	return resolve(repoRoot, override || resolve(dataRoot, 'model-eval-exports'));
}
