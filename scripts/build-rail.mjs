// Builds static/data/rail.topo.json (train lines + stations) from the Department of Transport
// "Public Transport Lines and Stops" GeoJSON (CC BY 4.0).
//
// The lines file is ~500 MB of GTFS shapes covering every mode, so GDAL's ogr2ogr filters it to
// trains first (Node can't JSON.parse a string that large).
import { execFileSync } from 'node:child_process';
import { readFile, writeFile, access } from 'node:fs/promises';
import mapshaper from 'mapshaper';

const RAW = 'data/raw';
const exists = (p) =>
	access(p).then(
		() => true,
		() => false
	);

// ---- 1. Filter to trains (ogr2ogr) -------------------------------------------------
if (!(await exists(`${RAW}/train-lines.geojson`))) {
	console.log('Filtering train lines with ogr2ogr…');
	execFileSync('ogr2ogr', [
		'-f', 'GeoJSON', `${RAW}/train-lines.geojson`, `${RAW}/ptv-lines.geojson`,
		'-dialect', 'sqlite',
		'-sql', `SELECT SHORT_NAME, LONG_NAME, "MODE" AS mode, geometry FROM public_transport_lines
		         WHERE "MODE" IN ('METRO TRAIN','REGIONAL TRAIN') AND SHORT_NAME <> 'Replacement Bus'`
	]);
}
if (!(await exists(`${RAW}/train-stops.geojson`))) {
	execFileSync('ogr2ogr', [
		'-f', 'GeoJSON', `${RAW}/train-stops.geojson`, `${RAW}/ptv-stops.geojson`,
		'-dialect', 'sqlite',
		'-sql', `SELECT STOP_ID, STOP_NAME, "MODE" AS mode, geometry FROM public_transport_stops
		         WHERE "MODE" IN ('METRO TRAIN','REGIONAL TRAIN')`
	]);
}

// ---- 2. Stations: platform stops → one point per station ------------------------------
const stops = JSON.parse(await readFile(`${RAW}/train-stops.geojson`, 'utf8'));
const stationName = (n) =>
	n
		.replace(/\s*\(.*\)\s*$/, '')
		.replace(/\s+(Railway\s+)?Station$/i, '')
		.trim();
const isStation = (n) =>
	!/Replacement|Bus|Coach/i.test(n) &&
	/\bStation\b/.test(n) &&
	!/^Station\b/.test(n) &&
	!/Station (St|Rd|Ave|Walk|Pl|Car Park|Brg)\b/.test(n);

const groups = new Map();
for (const f of stops.features) {
	const n = f.properties.STOP_NAME;
	if (!isStation(n)) continue;
	const key = stationName(n);
	const g = groups.get(key) ?? { name: key, coords: [], modes: new Set() };
	g.coords.push(f.geometry.coordinates);
	g.modes.add(f.properties.mode);
	groups.set(key, g);
}
const stations = {
	type: 'FeatureCollection',
	features: [...groups.values()].map((g) => ({
		type: 'Feature',
		properties: {
			name: g.name,
			// metro | regional | both
			kind: g.modes.size > 1 ? 'both' : g.modes.has('METRO TRAIN') ? 'metro' : 'regional'
		},
		geometry: {
			type: 'Point',
			coordinates: [
				g.coords.reduce((a, c) => a + c[0], 0) / g.coords.length,
				g.coords.reduce((a, c) => a + c[1], 0) / g.coords.length
			]
		}
	}))
};

// ---- 3. Lines: thousands of overlapping trip shapes → one simplified path per line ----
// Snapping + topology turns identical track into shared arcs; dissolving by line name then
// leaves one multi-line per line. "line" is the short name (e.g. "Frankston", "Geelong").
console.log('Dissolving and simplifying lines…');
const out = await mapshaper.applyCommands(
	[
		'-i lines.json stations.json combine-files snap snap-interval=0.0002',
		'-rename-layers lines,stations',
		'-each target=lines "line=SHORT_NAME, kind=mode===\'METRO TRAIN\'?\'metro\':\'regional\'"',
		'-dissolve line copy-fields=kind target=lines',
		'-simplify 3% keep-shapes target=lines',
		'-o rail.topo.json target=* format=topojson quantization=1e5'
	].join(' '),
	{
		'lines.json': await readFile(`${RAW}/train-lines.geojson`, 'utf8'),
		'stations.json': stations
	}
);
const topo = out['rail.topo.json'];
await writeFile('static/data/rail.topo.json', topo);

const t = JSON.parse(topo);
const lines = t.objects.lines.geometries;
console.log(
	`lines: ${lines.length} (${lines.filter((g) => g.properties.kind === 'metro').length} metro), stations: ${t.objects.stations.geometries.length}`
);
console.log(`rail.topo.json: ${(topo.length / 1e6).toFixed(2)} MB`);
if (t.objects.stations.geometries.length < 250) {
	console.error('Too few stations – has the stop naming changed?');
	process.exit(1);
}
