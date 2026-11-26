// Downloads district + locality polygons from the Vicmap Admin ArcGIS FeatureServer
// (Victorian Government open data, CC BY 4.0) into data/raw/*.geojson.
import { mkdir, writeFile } from 'node:fs/promises';

const BASE =
	'https://services-ap1.arcgis.com/P744lA0wf4LlBZ84/arcgis/rest/services/Vicmap_Admin/FeatureServer';

const LAYERS = [
	{ id: 15, file: 'districts.geojson', fields: 'district_code,district,region' },
	{ id: 11, file: 'localities.geojson', fields: 'pfi,locality_name,gazetted_locality_name' }
];

const PAGE = 200;

async function fetchLayer({ id, fields }) {
	const features = [];
	for (let offset = 0; ; offset += PAGE) {
		const params = new URLSearchParams({
			where: '1=1',
			outFields: fields,
			outSR: '4326',
			f: 'geojson',
			orderByFields: 'OBJECTID',
			resultOffset: String(offset),
			resultRecordCount: String(PAGE),
			geometryPrecision: '6',
			maxAllowableOffset: '0.00002' // ~2 m, removes redundant vertices only
		});
		const res = await fetch(`${BASE}/${id}/query?${params}`);
		if (!res.ok) throw new Error(`Layer ${id} offset ${offset}: HTTP ${res.status}`);
		const json = await res.json();
		if (json.error) throw new Error(`Layer ${id}: ${JSON.stringify(json.error)}`);
		features.push(...json.features);
		process.stdout.write(`\r  layer ${id}: ${features.length} features`);
		if (json.features.length < PAGE && !json.properties?.exceededTransferLimit) break;
	}
	process.stdout.write('\n');
	return { type: 'FeatureCollection', features };
}

await mkdir('data/raw', { recursive: true });
for (const layer of LAYERS) {
	const fc = await fetchLayer(layer);
	await writeFile(`data/raw/${layer.file}`, JSON.stringify(fc));
	console.log(`  wrote data/raw/${layer.file}`);
}
