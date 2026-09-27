import { error } from '@sveltejs/kit';
import { readRegisteredCapture } from '$lib/server/research-catalog';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params }) => {
	try {
		const { row, bytes } = await readRegisteredCapture(params.id);
		return new Response(bytes, {
			headers: {
				'content-type': 'application/octet-stream',
				'content-length': String(bytes.byteLength),
				'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(row.label)}`,
				'cache-control': 'no-store'
			}
		});
	} catch (cause) {
		if (cause instanceof Error && cause.message === 'Capture is not registered.') error(404, 'Capture is not registered.');
		console.error('Registered research capture could not be served.', cause);
		error(500, 'Registered capture unavailable or changed.');
	}
};
