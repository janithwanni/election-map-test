// Builds static/data/vic-2022.topo.json + static/data/districts-index.json from data/raw/.
//
// Output TopoJSON layers (all share one arc table, so edges line up exactly):
//   districts     – 88 Legislative Assembly districts
//   suburbPieces  – each locality clipped to each district it overlaps
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import mapshaper from 'mapshaper';

const SLIVER_M2 = 2000; // pieces smaller than this are boundary-misalignment noise
const SIMPLIFY = process.env.SIMPLIFY ?? '8%';
const SNAP_DEG = 0.00005;

const titleCase = (s) =>
	s
		.toLowerCase()
		.replace(/(^|[\s\-'(])([a-z])/g, (_, p, c) => p + c.toUpperCase())
		.replace(/\bMc([a-z])/g, (_, c) => 'Mc' + c.toUpperCase());

const slugify = (s) =>
	s
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '');

async function readJson(path) {
	return JSON.parse(await readFile(path, 'utf8'));
}

// ---- 1. Normalise attributes -------------------------------------------------
const districtsRaw = await readJson('data/raw/districts.geojson');
const localitiesRaw = await readJson('data/raw/localities.geojson');

for (const f of districtsRaw.features) {
	const p = f.properties;
	const name = titleCase(p.district);
	f.properties = {
		district_id: p.district_code,
		district_name: name,
		slug: slugify(name),
		region: titleCase(p.region)
	};
}
for (const f of localitiesRaw.features) {
	const p = f.properties;
	f.properties = {
		suburb_id: String(p.pfi),
		suburb_name: titleCase(p.gazetted_locality_name || p.locality_name)
	};
}

// ---- 2. Clip with mapshaper --------------------------------------------------
const commands = [
	// Snap vertices within ~5 m so near-coincident boundaries in the two datasets merge
	`-i districts.json localities.json combine-files snap snap-interval=${SNAP_DEG}`,
	// Areas computed on the original (unsimplified) geometry, in m²
	'-each target=districts "district_area=this.area"',
	'-each target=localities "suburb_area=this.area"',
	// Flat mosaic: every piece carries both district and suburb attributes
	'-union target=districts,localities name=suburbPieces',
	`-filter "district_id != null && suburb_id != null && this.area > ${SLIVER_M2}"`,
	// Removed slivers leave small holes: absorb them into a neighbouring piece
	`-clean gap-fill-area=${SLIVER_M2 * 2}`,
	'-each "piece_area=this.area, area_share=Math.round(this.area / suburb_area * 1000) / 1000"',
	// District outlines are rebuilt from the pieces, so both layers share exactly the same arcs
	'-dissolve district_id copy-fields=district_name,slug,region,district_area name=districts +',
	'-filter-fields target=suburbPieces district_id,suburb_id,suburb_name,piece_area,area_share',
	`-simplify ${SIMPLIFY} keep-shapes target=*`,
	'-o vic-2022.topo.json target=* format=topojson quantization=1e6'
].join(' ');

console.log('Running mapshaper union (this takes a little while)...');
const out = await mapshaper.applyCommands(commands, {
	'districts.json': districtsRaw,
	'localities.json': localitiesRaw
});
const topo = JSON.parse(out['vic-2022.topo.json']);

// ---- 3. Validate -------------------------------------------------------------
const districts = topo.objects.districts.geometries;
const pieces = topo.objects.suburbPieces.geometries;
const problems = [];

if (districts.length !== 88) problems.push(`Expected 88 districts, got ${districts.length}`);

const pieceAreaByDistrict = new Map();
for (const g of pieces) {
	const p = g.properties;
	if (p.district_id == null) problems.push(`Piece of ${p.suburb_name} has no district`);
	pieceAreaByDistrict.set(p.district_id, (pieceAreaByDistrict.get(p.district_id) ?? 0) + p.piece_area);
}
for (const g of districts) {
	const p = g.properties;
	const covered = (pieceAreaByDistrict.get(p.district_id) ?? 0) / p.district_area;
	if (Math.abs(1 - covered) > 0.01) {
		problems.push(`${p.district_name}: suburb pieces cover ${(covered * 100).toFixed(2)}% of district area`);
	}
}

// ---- 4. Index file (sidebar lists, search, prerender entries) ----------------
const index = districts
	.map((g) => {
		const p = g.properties;
		const suburbs = pieces
			.filter((s) => s.properties.district_id === p.district_id)
			.map((s) => ({
				id: s.properties.suburb_id,
				name: s.properties.suburb_name,
				share: s.properties.area_share
			}))
			.sort((a, b) => a.name.localeCompare(b.name));
		return { id: p.district_id, name: p.district_name, slug: p.slug, region: p.region, suburbs };
	})
	.sort((a, b) => a.name.localeCompare(b.name));

// Trim properties that the client doesn't need
for (const g of districts) delete g.properties.district_area;
for (const g of pieces) {
	delete g.properties.piece_area;
	delete g.properties.suburb_area;
}

await mkdir('static/data', { recursive: true });
const topoStr = JSON.stringify(topo);
await writeFile('static/data/vic-2022.topo.json', topoStr);
await writeFile('static/data/districts-index.json', JSON.stringify(index));

console.log(`districts: ${districts.length}, suburb pieces: ${pieces.length}`);
console.log(`topojson size: ${(topoStr.length / 1e6).toFixed(2)} MB`);
const split = new Set();
const seen = new Set();
for (const g of pieces) {
	if (seen.has(g.properties.suburb_id)) split.add(g.properties.suburb_id);
	seen.add(g.properties.suburb_id);
}
console.log(`suburbs: ${seen.size}, split across >1 district: ${split.size}`);

if (problems.length) {
	console.warn(`\n${problems.length} validation warning(s):`);
	for (const p of problems.slice(0, 30)) console.warn('  - ' + p);
	if (districts.length !== 88) process.exit(1);
} else {
	console.log('Validation passed.');
}
