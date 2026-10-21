import { error, json } from '@sveltejs/kit';
import { availableCaptures } from '$lib/server/research-catalog';
import { isCurrentProvenance } from '$lib/research/dual-profile';
import type { RequestHandler } from './$types';

const engines = new Set(['e1', 'e2', 'e3', 'e4']);

export const GET: RequestHandler = async ({ url }) => {
	const engine = url.searchParams.get('engine');
	const scope = url.searchParams.get('scope') ?? 'active';
	if (!['active', 'historical'].includes(scope)) error(400, 'Unknown catalog scope.');
	if (engine && !engines.has(engine)) error(400, 'Unknown engine.');
	const rows = await availableCaptures();
	return json(rows.filter((row) => (scope === 'historical' || isCurrentProvenance(row.provenance)) && (!engine || row.provenance.engine === engine)).map(({ path: _path, ...row }) => row), {
		headers: { 'cache-control': 'no-store' }
	});
};
