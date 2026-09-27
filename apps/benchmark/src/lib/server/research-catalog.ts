import rawCatalog from './research-catalog.json';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import type { ResearchProvenance } from '@sibambo/contracts';
import { resolveCaptureRoot } from './capture-root';

export type RegisteredCapture = {
	id: string;
	label: string;
	path: string;
	provenance: ResearchProvenance;
	url: string;
};

const catalog = rawCatalog as RegisteredCapture[];
const CAPTURE_PATH_PREFIX = 'skps/model-eval-exports/';

function roots() {
	const repoRoot = resolve(process.env.SIBAMBO_REPO_ROOT || resolve(process.cwd(), '../..'));
	const dataRoot = resolve(repoRoot, process.env.SIBAMBO_DATA_ROOT || 'skps');
	const captureRoot = resolveCaptureRoot(repoRoot, dataRoot, process.env.SIBAMBO_CAPTURE_ROOT);
	return { repoRoot, captureRoot };
}

function resolveCapturePath(row: RegisteredCapture) {
	const { captureRoot } = roots();
	const storedPath = row.path.replaceAll('\\', '/');
	if (!storedPath.startsWith(CAPTURE_PATH_PREFIX)) throw new Error('Registered capture path is outside the capture root.');
	const path = resolve(captureRoot, storedPath.slice(CAPTURE_PATH_PREFIX.length));
	if (!path.startsWith(captureRoot + sep)) throw new Error('Registered capture path is outside the capture root.');
	return path;
}

export async function availableCaptures() {
	const rows = await Promise.all(catalog.map(async (row) => {
		try {
			const info = await stat(resolveCapturePath(row));
			return info.isFile() && info.size === row.provenance.artifact.bytes ? { ...row, url: `/api/research/artifacts/${encodeURIComponent(row.id)}` } : null;
		} catch { return null; }
	}));
	return rows.filter((row): row is RegisteredCapture => row !== null);
}

export async function readRegisteredCapture(id: string) {
	const row = catalog.find((item) => item.id === id);
	if (!row) throw new Error('Capture is not registered.');
	const bytes = await readFile(resolveCapturePath(row));
	const digest = createHash('sha256').update(bytes).digest('hex');
	if (bytes.length !== row.provenance.artifact.bytes || digest !== row.provenance.artifact.sha256) {
		throw new Error('Registered capture content changed.');
	}
	return { row, bytes };
}
