import { interpolateRgb } from 'd3-interpolate';
import type { DistrictResult, PartyCode, PieceResult } from './types.ts';
import { leadOf } from './booths.ts';

// Conventional Australian party hues. Nationals and Greens are both green by convention, so they
// are separated by lightness, and every use of these colours is paired with the party code text.
export const PARTY_COLORS: Record<PartyCode, string> = {
	ALP: '#D7263D',
	LIB: '#1F4E9E',
	NAT: '#0E6B52',
	GRN: '#5DB548',
	ONP: '#F28C28',
	IND: '#00A3B4',
	LDP: '#8E5BB5',
	OTH: '#8A8A8A'
};

export const PARTY_LABELS: Record<PartyCode, string> = {
	ALP: 'Labor',
	LIB: 'Liberal',
	NAT: 'Nationals',
	GRN: 'Greens',
	ONP: 'One Nation',
	IND: 'Independent',
	LDP: 'Libertarian',
	OTH: 'Other'
};

export const partyColor = (code: PartyCode) => PARTY_COLORS[code] ?? PARTY_COLORS.OTH;

const NEUTRAL = '#eef0f2';
const STEPS = 12;
/** 2CP share → colour mix (50% → 0.25, 75%+ → 1), quantised to 13 steps: visually continuous, and
 *  lets the map merge same-coloured shapes into one path */
const mix = (pct: number) => {
	const t = 0.25 + 0.75 * Math.min(1, Math.max(0, (pct - 50) / 25));
	return Math.round(t * STEPS) / STEPS;
};
/** A first-preference lead is shown on the same scale by mapping 30–60% onto 50–75% */
const fpAsTcp = (pct: number) => 50 + ((Math.min(60, Math.max(30, pct)) - 30) * 25) / 30;

/**
 * Choropleth fill: hue = winner's party, depth = 2CP margin.
 * 50% 2CP → pale tint, 75%+ → full party colour. A provisional count with no 2CP yet is shaded by
 * the first-preference leader's share.
 */
export function marginFill(result: DistrictResult | undefined): string {
	if (!result) return NEUTRAL;
	const winner = result.candidates.find((c) => c.id === result.winner);
	if (!winner) return NEUTRAL;
	const pct = result.tcp[0]?.pct ?? fpAsTcp(fpShare(result, result.winner));
	return interpolateRgb(NEUTRAL, partyColor(winner.partyCode))(mix(pct));
}

/** A candidate's share (%) of first preferences */
export function fpShare(result: DistrictResult, id: string) {
	const totals = result.rounds[0]?.totals ?? {};
	const all = Object.values(totals).reduce((a, b) => a + b, 0);
	return all ? ((totals[id] ?? 0) / all) * 100 : 0;
}

/** Choropleth fill for a suburb piece from its election-day booths (same scale as marginFill) */
export function pieceFill(piece: PieceResult | undefined, result: DistrictResult | undefined): string {
	if (!piece || !result) return NO_DATA;
	const lead = leadOf(piece.tcp, piece.fp, piece.tcpComplete);
	if (!lead) return NO_DATA;
	return leadFill(lead, result);
}

/** Fill for a booth/piece lead: 2CP share, or first-preference share mapped onto the same scale */
export function leadFill(lead: NonNullable<ReturnType<typeof leadOf>>, result: DistrictResult | undefined) {
	const top = lead.shares[0];
	const cand = result?.candidates.find((c) => c.id === top.id);
	if (!cand) return NO_DATA;
	return shareFill(cand.partyCode, lead.kind === 'tcp' ? top.pct : fpAsTcp(top.pct));
}

/** Party colour shaded by a 2CP share (50% → pale, 75%+ → full), as used for booths */
export function shareFill(code: PartyCode, pct: number): string {
	return interpolateRgb(NEUTRAL, partyColor(code))(mix(pct));
}

/**
 * A provisional seat with less than `minCounted` % of its enrolment counted so far (declared seats never
 * are). Used by the "grey out early counts" option.
 */
export function underCounted(result: DistrictResult | undefined, minCounted: number | null | undefined) {
	const live = result?.live;
	if (!minCounted || !live || live.declared) return false;
	return (live.turnoutPct ?? 0) < minCounted;
}

/** Fill for suburb pieces without a booth */
export const NO_DATA = 'var(--no-data)';

export function winnerOf(result: DistrictResult | undefined) {
	return result?.candidates.find((c) => c.id === result.winner);
}

// ---- Comparing two elections ----------------------------------------------------------------

/** What the map shows when comparing elections: seats changing hands, or one party's swing */
export type CompareMetric = 'changed' | PartyCode;

/** Seats that changed hands in full colour of the new holder; seats retained as a pale tint */
export function changedFill(before: DistrictResult | undefined, after: DistrictResult | undefined): string {
	const a = winnerOf(after);
	const b = winnerOf(before);
	if (!a || !b) return NEUTRAL;
	return interpolateRgb(NEUTRAL, partyColor(a.partyCode))(a.partyCode === b.partyCode ? 0.22 : 1);
}

/** Default swing scale (points); the map fits it to the data (see swingScale) */
export const SWING_MAX = 15;
/** Steps per side of the diverging swing scale */
const SWING_STEPS = 6;
/**
 * "Swing against" pole: brown, a hue no party uses, so it never reads as a swing to another party
 * (or as the grey of "no data"). One Nation's orange is too close to brown, so it gets purple.
 */
export const swingAgainst = (code: PartyCode) => (code === 'ONP' ? '#6A3D9A' : '#8C510A');
/** Midpoint of the swing scale: near-white, distinct from the grey "no data" fill */
export const SWING_NEUTRAL = '#f7f6f2';

/**
 * Diverging fill for a first-preference swing (percentage points) to one party:
 * towards the party → its colour, against → brown (purple for One Nation), no change → near-white.
 */
export function swingFill(code: PartyCode, swing: number | null, max = SWING_MAX): string {
	if (swing == null || !Number.isFinite(swing)) return NO_DATA;
	const step = max / SWING_STEPS;
	const q = Math.round(Math.max(-max, Math.min(max, swing)) / step) * step;
	const t = Math.abs(q) / max;
	if (t === 0) return SWING_NEUTRAL;
	return interpolateRgb(SWING_NEUTRAL, q > 0 ? partyColor(code) : swingAgainst(code))(0.15 + 0.85 * t);
}

/**
 * Fit the swing scale to the data: the 95th-percentile absolute swing rounded up to 5 points
 * (min 5). A fixed scale would saturate for a party whose vote moved everywhere (e.g. One Nation).
 */
export function swingScale(swings: (number | null)[]) {
	const abs = swings.filter((x): x is number => x != null && Number.isFinite(x)).map(Math.abs).sort((a, b) => a - b);
	if (!abs.length) return SWING_MAX;
	const p95 = abs[Math.min(abs.length - 1, Math.floor(abs.length * 0.95))];
	return Math.max(5, Math.ceil(p95 / 5) * 5);
}

export const fmt = new Intl.NumberFormat('en-AU');
export const signed = (n: number, digits = 1) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(n).toFixed(digits)}`;
