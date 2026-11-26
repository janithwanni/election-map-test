import { interpolateRgb } from 'd3-interpolate';
import type { DistrictResult, PartyCode } from './types';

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

/**
 * Choropleth fill: hue = winner's party, depth = 2CP margin.
 * 50% 2CP → pale tint, 75%+ → full party colour.
 */
export function marginFill(result: DistrictResult | undefined): string {
	if (!result) return NEUTRAL;
	const winner = result.candidates.find((c) => c.id === result.winner);
	if (!winner) return NEUTRAL;
	const pct = result.tcp[0]?.pct ?? 50;
	const t = 0.25 + 0.75 * Math.min(1, Math.max(0, (pct - 50) / 25));
	return interpolateRgb(NEUTRAL, partyColor(winner.partyCode))(t);
}

export function winnerOf(result: DistrictResult | undefined) {
	return result?.candidates.find((c) => c.id === result.winner);
}

export const fmt = new Intl.NumberFormat('en-AU');
