import { feature } from 'topojson-client';
import { geoArea } from 'd3-geo';
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type { Topology, GeometryCollection } from 'topojson-specification';
import type {
	Booth,
	DistrictProps,
	DistrictResult,
	ElectionData,
	IndexEntry,
	YearData,
	RailLineProps,
	StationProps,
	SuburbPieceProps
} from './types.ts';
import { aggregateBooths } from './booths.ts';

type Fetch = typeof fetch;

/** `url` maps a file name in static/data/ to its served URL */
export async function loadElectionData(fetchFn: Fetch, url: (file: string) => string): Promise<ElectionData> {
	const get = async <T>(file: string): Promise<T> => {
		const res = await fetchFn(url(file));
		if (!res.ok) throw new Error(`Failed to load ${file} (HTTP ${res.status}). Did you run "npm run data"?`);
		return res.json();
	};

	const [topo, index, results2022, rail, booths2022, live2026, booths2026] = await Promise.all([
		get<Topology<{ districts: GeometryCollection<DistrictProps>; suburbPieces: GeometryCollection<SuburbPieceProps> }>>(
			'vic-2022.topo.json'
		),
		get<IndexEntry[]>('districts-index.json'),
		get<Record<string, DistrictResult>>('results-2022.json'),
		get<Topology<{ lines: GeometryCollection<RailLineProps>; stations: GeometryCollection<StationProps> }>>(
			'rail.topo.json'
		),
		get<{ booths: Booth[] }>('booths-2022.json'),
		get<LiveFile>('results-2026.json'),
		get<{ booths: Booth[] }>('booths-2026.json')
	]);

	const years: ElectionData['years'] = {
		2022: {
			year: 2022,
			results: results2022,
			booths: booths2022.booths,
			pieceResults: aggregateBooths(booths2022.booths)
		},
		2026: liveYear(live2026, booths2026)
	};

	return {
		districts: fixWinding(feature(topo, topo.objects.districts) as ElectionData['districts']),
		pieces: fixWinding(feature(topo, topo.objects.suburbPieces) as ElectionData['pieces']),
		index,
		indexBySlug: new Map(index.map((d) => [d.slug, d])),
		railLines: feature(rail, rail.objects.lines) as ElectionData['railLines'],
		stations: feature(rail, rail.objects.stations) as ElectionData['stations'],
		...years[2026],
		years
	};
}

type LiveFile = { meta: NonNullable<YearData['meta']>; results: Record<string, DistrictResult> };

function liveYear(live: LiveFile, booths: { booths: Booth[] }): YearData {
	return {
		year: 2026,
		results: live.results,
		booths: booths.booths,
		pieceResults: aggregateBooths(booths.booths),
		meta: live.meta
	};
}

/**
 * Re-checks the live 2026 count. Returns the new year data, or null if it hasn't changed since `current`
 * (compared by build time). Bypasses the browser cache so a fresh deploy is picked up within a minute.
 */
export async function refreshLive2026(
	fetchFn: Fetch,
	url: (file: string) => string,
	current: YearData['meta']
): Promise<YearData | null> {
	const get = async <T>(file: string): Promise<T> => {
		const res = await fetchFn(url(file), { cache: 'no-cache' });
		if (!res.ok) throw new Error(`Failed to load ${file} (HTTP ${res.status})`);
		return res.json();
	};
	const live = await get<LiveFile>('results-2026.json');
	if (current && live.meta.generated === current.generated) return null;
	return liveYear(live, await get<{ booths: Booth[] }>('booths-2026.json'));
}

/** The same data with a newer 2026 count swapped in */
export function withLive2026(data: ElectionData, live: YearData): ElectionData {
	const years = { ...data.years, 2026: live };
	return data.year === 2026 ? { ...data, ...live, years } : { ...data, years };
}

/** The same data, showing another year's results */
export function withYear(data: ElectionData, year: YearData['year']): ElectionData {
	return data.year === year ? data : { ...data, ...data.years[year] };
}

/**
 * d3-geo treats rings as spherical polygons: a ring with the "wrong" winding covers the whole
 * globe except itself. Reverse any feature whose area exceeds a hemisphere.
 */
function fixWinding<P>(fc: FeatureCollection<Polygon | MultiPolygon, P>) {
	for (const f of fc.features) {
		if (geoArea(f.geometry) <= 2 * Math.PI) continue;
		const g = f.geometry;
		if (g.type === 'Polygon') g.coordinates.forEach((r) => r.reverse());
		else g.coordinates.forEach((poly) => poly.forEach((r) => r.reverse()));
	}
	return fc;
}
