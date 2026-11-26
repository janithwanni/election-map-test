import { interpolateRgb } from 'd3-interpolate';
import type { DistrictResult, PartyCode, PieceResult } from './types.ts';
import { tcpShares } from './booths.ts';

// Conventional Australian party hues. Nationals and Greens are both green by convention, so they
// are separated by lightness, and every use of these colours is paired with the party code text.
export const PARTY_COLORS: Record<PartyCode, string> = {
	ALP: '#D7263D',
	LIB: '#1F4E9E',
	NAT: '#0E6B52',
	GRN: '#5DB548',
	IND: '#00A3B4',
	LDP: '#E08A00',
	OTH: '#8A8A8A'
};

export const PARTY_LABELS: Record<PartyCode, string> = {
	ALP: 'Labor',
	LIB: 'Liberal',
	NAT: 'Nationals',
	GRN: 'Greens',
	IND: 'Independent',
	LDP: 'Liberal Democrats',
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

/**
 * Choropleth fill: hue = winner's party, depth = 2CP margin.
 * 50% 2CP → pale tint, 75%+ → full party colour.
 */
export function marginFill(result: DistrictResult | undefined): string {
	if (!result) return NEUTRAL;
	const winner = result.candidates.find((c) => c.id === result.winner);
	if (!winner) return NEUTRAL;
	return interpolateRgb(NEUTRAL, partyColor(winner.partyCode))(mix(result.tcp[0]?.pct ?? 50));
}

/** Choropleth fill for a suburb piece from its election-day booths (same scale as marginFill) */
export function pieceFill(piece: PieceResult | undefined, result: DistrictResult | undefined): string {
	if (!piece || !result || piece.formal === 0) return NO_DATA;
	const [lead] = tcpShares(piece.tcp);
	const cand = result.candidates.find((c) => c.id === lead.id);
	if (!cand) return NO_DATA;
	return interpolateRgb(NEUTRAL, partyColor(cand.partyCode))(mix(lead.pct));
}

/** Party colour shaded by a 2CP share (50% → pale, 75%+ → full), as used for booths */
export function shareFill(code: PartyCode, pct: number): string {
	return interpolateRgb(NEUTRAL, partyColor(code))(mix(pct));
}

/** Fill for suburb pieces without a booth */
export const NO_DATA = 'var(--no-data)';

export function winnerOf(result: DistrictResult | undefined) {
	return result?.candidates.find((c) => c.id === result.winner);
}

export const fmt = new Intl.NumberFormat('en-AU');
