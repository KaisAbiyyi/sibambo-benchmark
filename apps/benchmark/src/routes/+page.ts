import { redirect } from '@sveltejs/kit';

// The benchmark form is the front door; saved results live at /dataset.
export const load = () => { throw redirect(307, '/benchmark'); };
