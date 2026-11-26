import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';

export type DistrictProps = {
	district_id: number;
	district_name: string;
	slug: string;
	region: string;
};

export type SuburbPieceProps = {
	district_id: number;
	suburb_id: string;
	suburb_name: string;
	/** Fraction (0–1) of the whole suburb's area that lies in this district */
	area_share: number;
};

export type DistrictFeature = Feature<Polygon | MultiPolygon, DistrictProps>;
export type SuburbPieceFeature = Feature<Polygon | MultiPolygon, SuburbPieceProps>;

export type IndexEntry = {
	id: number;
	name: string;
	slug: string;
	region: string;
	suburbs: { id: string; name: string; share: number }[];
};

export type PartyCode = 'ALP' | 'LIB' | 'NAT' | 'GRN' | 'IND' | 'LDP' | 'OTH';

export type Candidate = {
	id: string;
	name: string;
	party: string;
	partyCode: PartyCode;
};

export type Round = {
	/** Candidate excluded in this round (null for first preferences) */
	excluded: string | null;
	/** Votes the excluded candidate's ballots transferred to each remaining candidate */
	transfers: Record<string, number> | null;
	/** Progressive totals after this round */
	totals: Record<string, number>;
};

export type DistrictResult = {
	slug: string;
	name: string;
	enrolment: number | null;
	formal: number;
	informal: number | null;
	candidates: Candidate[];
	rounds: Round[];
	/** Final two candidates, winner first */
	tcp: { id: string; votes: number; pct: number }[];
	winner: string;
	majorityOnPrimaries: boolean;
	/** 'indicative' = VEC's post-election full distribution, used where the official count stopped early */
	source: 'official' | 'indicative';
};

export type ElectionData = {
	districts: FeatureCollection<Polygon | MultiPolygon, DistrictProps>;
	pieces: FeatureCollection<Polygon | MultiPolygon, SuburbPieceProps>;
	index: IndexEntry[];
	indexBySlug: Map<string, IndexEntry>;
	results: Record<string, DistrictResult>;
};
