import type { Booth, BoothDistrictResult, DistrictResult, PartyCode, PieceResult } from './types.ts';

export const pieceKey = (slug: string, suburbId: string) => `${slug}|${suburbId}`;

const sum = (o: Record<string, number> | null | undefined) => (o ? Object.values(o).reduce((a, b) => a + b, 0) : 0);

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
				p = {
					slug: result.slug,
					suburb_id: booth.suburb_id,
					booths: [],
					tcp: {},
					fp: result.fp ? {} : null,
					formal: 0,
					fpFormal: 0,
					tcpComplete: true
				};
				out.set(key, p);
			}
			p.booths.push({ booth, result });
			if (!Object.keys(result.tcp).length) p.tcpComplete = false;
			for (const [id, v] of Object.entries(result.tcp)) {
				p.tcp[id] = (p.tcp[id] ?? 0) + v;
				p.formal += v;
			}
			if (result.fp && p.fp) {
				for (const [id, v] of Object.entries(result.fp)) p.fp[id] = (p.fp[id] ?? 0) + v;
				p.fpFormal += sum(result.fp);
			}
		}
	}
	return out;
}

export type Share = { id: string; votes: number; pct: number };

/** 2CP (or first preferences) as sorted [{id, votes, pct}] (leader first) */
export function tcpShares(tcp: Record<string, number>): Share[] {
	const total = sum(tcp);
	return Object.entries(tcp)
		.map(([id, votes]) => ({ id, votes, pct: total ? (votes / total) * 100 : 0 }))
		.sort((a, b) => b.votes - a.votes);
}

/**
 * Who leads a booth or suburb piece: on 2CP where it has been counted, otherwise on first preferences
 * (provisional booths often report first preferences hours before their 2CP count).
 */
export function leadOf(tcp: Record<string, number>, fp: Record<string, number> | null, tcpComplete = true) {
	if (tcpComplete && sum(tcp) > 0) return { kind: 'tcp' as const, shares: tcpShares(tcp) };
	if (fp && sum(fp) > 0) return { kind: 'fp' as const, shares: tcpShares(fp) };
	return null;
}

/** Formal votes at a booth (first preferences where available, else 2CP) */
export const boothFormal = (r: BoothDistrictResult) => (r.fp ? sum(r.fp) : sum(r.tcp));

/** Total election-day formal votes in a district (all its booths, including ones outside its boundary) */
export function districtBoothTotal(booths: Booth[], slug: string) {
	let n = 0;
	for (const b of booths) for (const r of b.results) if (r.slug === slug) n += boothFormal(r);
	return n;
}

/** Does the booth 2CP pair differ from the final distribution's pair? (Hawthorn, Kew, Mulgrave, Shepparton) */
export function boothPairDiffers(result: DistrictResult, tcp: Record<string, number>) {
	if (result.tcp.length !== 2 || !Object.keys(tcp).length) return false;
	const a = Object.keys(tcp).sort().join();
	const b = result.tcp.map((t) => t.id).sort().join();
	return a !== b;
}

// ---- Party totals and swings ------------------------------------------------------------

/** First-preference votes summed by party */
export function byParty(fp: Record<string, number> | null | undefined, result: DistrictResult | undefined) {
	const m = new Map<PartyCode, number>();
	if (!fp || !result) return m;
	for (const [id, v] of Object.entries(fp)) {
		const code = result.candidates.find((c) => c.id === id)?.partyCode ?? 'OTH';
		m.set(code, (m.get(code) ?? 0) + v);
	}
	return m;
}

/** Merge party maps (e.g. the pieces of a suburb in several districts) */
export function addParties(into: Map<PartyCode, number>, from: Map<PartyCode, number>) {
	for (const [k, v] of from) into.set(k, (into.get(k) ?? 0) + v);
	return into;
}

/** Share (%) of a party in a party map; null when the map is empty */
export function partyPct(m: Map<PartyCode, number>, code: PartyCode) {
	const total = [...m.values()].reduce((a, b) => a + b, 0);
	return total ? ((m.get(code) ?? 0) / total) * 100 : null;
}

export type SwingRow = { code: PartyCode; before: number | null; after: number | null; swing: number | null };

/** Per-party first-preference shares in two elections, and the swing between them */
export function partySwings(before: Map<PartyCode, number>, after: Map<PartyCode, number>): SwingRow[] {
	const codes = new Set<PartyCode>([...before.keys(), ...after.keys()]);
	const hasBefore = before.size > 0;
	const hasAfter = after.size > 0;
	return [...codes]
		.map((code) => {
			const b = hasBefore ? (partyPct(before, code) ?? 0) : null;
			const a = hasAfter ? (partyPct(after, code) ?? 0) : null;
			return { code, before: b, after: a, swing: a != null && b != null ? a - b : null };
		})
		.sort((x, y) => (y.after ?? y.before ?? 0) - (x.after ?? x.before ?? 0));
}

const boothNameKey = (s: string) => s.toLowerCase().replace(/\s*\([^)]*\)\s*$/, '').trim();

/**
 * Match a booth to the same voting centre in another election: same district and name, else the
 * nearest booth that served the same district within 300 m.
 */
export function matchBooth(booth: Booth, slug: string, others: Booth[]): { booth: Booth; result: BoothDistrictResult } | null {
	const key = boothNameKey(booth.name);
	let best: { booth: Booth; result: BoothDistrictResult; d: number } | null = null;
	for (const o of others) {
		const r = o.results.find((x) => x.slug === slug);
		if (!r) continue;
		if (boothNameKey(o.name) === key) return { booth: o, result: r };
		if (booth.approx || o.approx) continue;
		const dx = (o.lon - booth.lon) * Math.cos((booth.lat * Math.PI) / 180);
		const dy = o.lat - booth.lat;
		const d = Math.hypot(dx, dy) * 111_320;
		if (d < 300 && (!best || d < best.d)) best = { booth: o, result: r, d };
	}
	return best;
}
