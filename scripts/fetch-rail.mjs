// Downloads the Department of Transport "Public Transport Lines and Stops" GeoJSON (CC BY 4.0)
// into data/raw/. The lines file is large (~500 MB, every mode); build-rail.mjs filters it to trains.
import { createWriteStream } from 'node:fs';
import { access } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const BASE = 'https://opendata.transport.vic.gov.au/dataset/6d36dfd9-8693-4552-8a03-05eb29a391fd/resource';
const FILES = [
	{ url: `${BASE}/57022dfa-9807-43a5-b070-673d069e2d6a/download/public_transport_stops.geojson`, out: 'data/raw/ptv-stops.geojson' },
	{ url: `${BASE}/0c139eab-f668-4bf6-bffa-473be59ff4bd/download/public_transport_lines.geojson`, out: 'data/raw/ptv-lines.geojson' }
];

for (const { url, out } of FILES) {
	const have = await access(out).then(() => true, () => false);
	if (have) continue;
	console.log(`Downloading ${out}…`);
	const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (election-map data build)' } });
	if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
	await pipeline(Readable.fromWeb(res.body), createWriteStream(out)); // stream: too big to buffer
}
console.log('Done.');
