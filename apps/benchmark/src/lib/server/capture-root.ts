import { isAbsolute, resolve } from 'node:path';

/** Resolve configured relative capture paths against the repository root from any launch directory. */
export function resolveCaptureRoot(repoRoot: string, dataRoot: string, override?: string) {
	const configured = override || resolve(dataRoot, 'model-eval-exports');
	const windowsAbsolute = /^[a-zA-Z]:[\\/]/.test(configured) || /^\\\\/.test(configured);
	return isAbsolute(configured) || windowsAbsolute ? resolve(configured) : resolve(repoRoot, configured);
}
