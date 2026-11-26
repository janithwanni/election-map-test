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

	const [topo, index, results, rail, boothData] = await Promise.all([
		get<Topology<{ districts: GeometryCollection<DistrictProps>; suburbPieces: GeometryCollection<SuburbPieceProps> }>>(
			'vic-2022.topo.json'
		),
		get<IndexEntry[]>('districts-index.json'),
		get<Record<string, DistrictResult>>('results-2022.json'),
		get<Topology<{ lines: GeometryCollection<RailLineProps>; stations: GeometryCollection<StationProps> }>>(
			'rail.topo.json'
		),
		get<{ booths: Booth[] }>('booths-2022.json')
	]);

	return {
		districts: fixWinding(feature(topo, topo.objects.districts) as ElectionData['districts']),
		pieces: fixWinding(feature(topo, topo.objects.suburbPieces) as ElectionData['pieces']),
		index,
		indexBySlug: new Map(index.map((d) => [d.slug, d])),
		results,
		railLines: feature(rail, rail.objects.lines) as ElectionData['railLines'],
		stations: feature(rail, rail.objects.stations) as ElectionData['stations'],
		booths: boothData.booths,
		pieceResults: aggregateBooths(boothData.booths)
	};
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
