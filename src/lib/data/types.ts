import type { Feature, FeatureCollection, LineString, MultiLineString, MultiPolygon, Point, Polygon } from 'geojson';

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
	railLines: FeatureCollection<LineString | MultiLineString, RailLineProps>;
	stations: FeatureCollection<Point, StationProps>;
	booths: Booth[];
	/** Keyed `${slug}|${suburb_id}` */
	pieceResults: Map<string, PieceResult>;
};

// ---- Rail ---------------------------------------------------------------------------
export type RailLineProps = { line: string; kind: 'metro' | 'regional' };
export type StationProps = { name: string; kind: 'metro' | 'regional' | 'both' };

// ---- Booths (election-day voting centres) ------------------------------------------
export type BoothDistrictResult = {
	slug: string;
	/** Two-candidate-preferred votes keyed by candidate id (the pair VEC counted at booths) */
	tcp: Record<string, number>;
	/** First preferences keyed by candidate id (null for Narracan's supplementary election) */
	fp: Record<string, number> | null;
	informal: number;
	total: number;
	/** false when the venue sits just outside this district (shared booths) */
	inDistrict: boolean;
};

export type Booth = {
	name: string;
	venue: string;
	lon: number;
	lat: number;
	suburb_id: string | null;
	suburb_name: string | null;
	results: BoothDistrictResult[];
};

/** Election-day booth results summed over the booths inside one suburb piece (suburb ∩ district) */
export type PieceResult = {
	slug: string;
	suburb_id: string;
	booths: { booth: Booth; result: BoothDistrictResult }[];
	tcp: Record<string, number>;
	fp: Record<string, number> | null;
	formal: number;
};
