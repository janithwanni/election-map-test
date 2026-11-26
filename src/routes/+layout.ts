import { loadElectionData } from '#lib/data/load.ts';
import { asset } from '$app/paths';
import type { LayoutLoad } from './$types';

// Pure client-side app: all geometry/results are static JSON in /static/data
export const ssr = false;
export const prerender = false;

export const load: LayoutLoad = async ({ fetch }) => {
	return { election: await loadElectionData(fetch, (file) => asset(`data/${file}` as Parameters<typeof asset>[0])) };
};
