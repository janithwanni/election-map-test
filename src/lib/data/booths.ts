import type { Booth, DistrictResult, PieceResult } from './types.ts';

export const pieceKey = (slug: string, suburbId: string) => `${slug}|${suburbId}`;

/**
 * Sum election-day booth results into suburb pieces (suburb ∩ district). Grouping by piece rather
 * than by whole suburb keeps one set of candidates per group, so 2CP figures stay meaningful even
 * for suburbs split between districts with different final pairs.
 * Booths whose venue lies outside their district (shared booths) aren't attributed to a suburb.
 */
export function aggregateBooths(booths: Booth[]): Map<string, PieceResult> {
	const out = new Map<string, PieceResult>();
	for (const booth of booths) {
		if (!booth.suburb_id) continue;
		for (const result of booth.results) {
			if (!result.inDistrict) continue;
			const key = pieceKey(result.slug, booth.suburb_id);
			let p = out.get(key);
			if (!p) {
				p = { slug: result.slug, suburb_id: booth.suburb_id, booths: [], tcp: {}, fp: result.fp ? {} : null, formal: 0 };
				out.set(key, p);
			}
			p.booths.push({ booth, result });
			for (const [id, v] of Object.entries(result.tcp)) {
				p.tcp[id] = (p.tcp[id] ?? 0) + v;
				p.formal += v;
			}
			if (result.fp && p.fp) for (const [id, v] of Object.entries(result.fp)) p.fp[id] = (p.fp[id] ?? 0) + v;
		}
	}
	return out;
}

/** 2CP as sorted [{id, votes, pct}] (leader first) */
export function tcpShares(tcp: Record<string, number>) {
	const total = Object.values(tcp).reduce((a, b) => a + b, 0);
	return Object.entries(tcp)
		.map(([id, votes]) => ({ id, votes, pct: total ? (votes / total) * 100 : 0 }))
		.sort((a, b) => b.votes - a.votes);
}

/** Total election-day 2CP votes in a district (all its booths, including ones outside its boundary) */
export function districtBoothTotal(booths: Booth[], slug: string) {
	let n = 0;
	for (const b of booths) for (const r of b.results) if (r.slug === slug) n += Object.values(r.tcp).reduce((a, c) => a + c, 0);
	return n;
}

/** Does the booth 2CP pair differ from the final distribution's pair? (Hawthorn, Kew, Mulgrave, Shepparton) */
export function boothPairDiffers(result: DistrictResult, tcp: Record<string, number>) {
	const a = Object.keys(tcp).sort().join();
	const b = result.tcp.map((t) => t.id).sort().join();
	return a !== b;
}
