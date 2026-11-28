// Builds static/data/vic-2022.topo.json + static/data/districts-index.json from data/raw/.
//
// Output TopoJSON layers (all share one arc table, so edges line up exactly):
//   districts     – 88 Legislative Assembly districts
//   suburbPieces  – each locality clipped to each district it overlaps
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import mapshaper from 'mapshaper';

const SLIVER_M2 = 2000; // pieces smaller than this are always boundary-misalignment noise
const SIMPLIFY = process.env.SIMPLIFY ?? '8%';
const SNAP_DEG = 0.00005;
// A piece is a boundary sliver (misalignment noise) if it is a thin strip holding a tiny share of
// its suburb: under 30 m wide and <5% of the suburb, or under 45 m wide and <1%. Wider strips are
// left alone: a ~40-50 m strip is often a real row of house lots (e.g. the Camberwell houses on the
// south side of Toorak Rd, which are in Ashwood district while the rest of Camberwell is in Hawthorn).
const SLIVER_RULES = [
	{ maxWidth: 30, maxShare: 0.05 },
	{ maxWidth: 45, maxShare: 0.01 }
];

function haversine([lon1, lat1], [lon2, lat2]) {
	const r = Math.PI / 180;
	const a =
		Math.sin(((lat2 - lat1) * r) / 2) ** 2 +
		Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
	return 2 * 6371008 * Math.asin(Math.sqrt(a));
}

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

// ---- 2. Overlay districts and localities -------------------------------------
// Flat mosaic: every piece carries both district and suburb attributes. No pieces are dropped yet.
console.log('Running mapshaper union (this takes a little while)...');
const unionOut = await mapshaper.applyCommands(
	[
		// Snap vertices within ~5 m so near-coincident boundaries in the two datasets merge
		`-i districts.json localities.json combine-files snap snap-interval=${SNAP_DEG}`,
		// Areas computed on the original (unsimplified) geometry, in m²
		'-each target=districts "district_area=this.area"',
		'-each target=localities "suburb_area=this.area"',
		'-union target=districts,localities name=mosaic',
		'-each "piece_area=this.area, perimeter=this.perimeter"',
		'-o mosaic.json format=topojson no-quantization'
	].join(' '),
	{ 'districts.json': districtsRaw, 'localities.json': localitiesRaw }
);
const mosaic = JSON.parse(unionOut['mosaic.json']);

// ---- 3. Merge slivers ----------------------------------------------------------
// The district and locality layers were digitised separately, so where a district boundary is
// meant to follow a suburb boundary (a road, a river) the two lines can sit tens of metres apart.
// The overlay then produces long thin strips: e.g. a 40 m strip of West Melbourne along the Yarra
// that falls "in" Albert Park. Each strip is merged into a neighbouring piece, preferring
// 1. the same suburb across the district line (the district edge snaps onto the suburb edge), else
// 2. the same district (the suburb edge snaps onto the district edge).
const geoms = mosaic.objects.mosaic.geometries;
const arcLength = mosaic.arcs.map((arc) => {
	let m = 0;
	for (let i = 1; i < arc.length; i++) m += haversine(arc[i - 1], arc[i]);
	return m;
});
const arcsOf = (g) => (g.type === 'Polygon' ? [g.arcs] : g.type === 'MultiPolygon' ? g.arcs : []).flat(2);
const arcPieces = new Map(); // arc index → piece indices using it
geoms.forEach((g, i) => {
	for (const a of arcsOf(g)) {
		const k = a < 0 ? ~a : a;
		if (!arcPieces.has(k)) arcPieces.set(k, new Set());
		arcPieces.get(k).add(i);
	}
});
// Shared border length (m) with each neighbouring piece
const neighbours = geoms.map((g, i) => {
	const m = new Map();
	for (const a of arcsOf(g)) {
		const k = a < 0 ? ~a : a;
		for (const j of arcPieces.get(k)) if (j !== i) m.set(j, (m.get(j) ?? 0) + arcLength[k]);
	}
	return m;
});

const props = geoms.map((g) => g.properties);
const isSliver = (p) => {
	if (p.district_id == null && p.suburb_id == null) return false;
	if (p.suburb_id == null) return true; // inside a district but in no locality
	const share = p.piece_area / p.suburb_area;
	const meanWidth = (2 * p.piece_area) / Math.max(1, p.perimeter); // ≈ width of a long strip
	return p.piece_area < SLIVER_M2 || SLIVER_RULES.some((r) => meanWidth < r.maxWidth && share < r.maxShare);
};
const pending = new Set(geoms.map((_, i) => i).filter((i) => isSliver(props[i])));
const mergeStats = { snappedDistrict: 0, snappedSuburb: 0, dropped: 0 };
const DISTRICT_FIELDS = ['district_id', 'district_name', 'slug', 'region', 'district_area'];
const SUBURB_FIELDS = ['suburb_id', 'suburb_name', 'suburb_area'];
// Slivers whose neighbours are all slivers wait for a later pass
for (let pass = 0; pass < 6 && pending.size; pass++) {
	for (const i of [...pending].sort((a, b) => props[a].piece_area - props[b].piece_area)) {
		const p = props[i];
		let best = null;
		for (const [j, len] of neighbours[i]) {
			if (pending.has(j)) continue;
			const q = props[j];
			if (q.district_id == null || q.suburb_id == null) continue;
			const rank = p.suburb_id != null && q.suburb_id === p.suburb_id ? 2 : q.district_id === p.district_id ? 1 : 0;
			if (!rank) continue;
			if (!best || rank > best.rank || (rank === best.rank && len > best.len)) best = { j, rank, len };
		}
		if (!best) continue;
		const q = props[best.j];
		if (best.rank === 2) {
			// Same suburb across the district line: take that piece's district
			if (p.district_id != null) {
				mergeStats.snappedDistrict++;
				if (process.env.DEBUG_SLIVERS && p.piece_area > 20000)
					console.log(`  moved ${p.suburb_name}: ${p.district_name} → ${q.district_name}`, Math.round(p.piece_area), 'm²', 'width', Math.round((2 * p.piece_area) / p.perimeter), 'm');
			}
			for (const f of DISTRICT_FIELDS) p[f] = q[f];
		} else {
			mergeStats.snappedSuburb++;
			for (const f of SUBURB_FIELDS) p[f] = q[f];
		}
		pending.delete(i);
	}
}
// Anything left (no usable neighbour, e.g. on the coast outside every district) is dropped
for (const i of pending) {
	props[i].district_id = null;
	mergeStats.dropped++;
}

// ---- 4. Dissolve, simplify, write --------------------------------------------
const out = await mapshaper.applyCommands(
	[
		'-i mosaic.json',
		'-filter "district_id != null && suburb_id != null"',
		'-dissolve fields=district_id,suburb_id copy-fields=suburb_name,suburb_area,district_name,slug,region,district_area name=suburbPieces',
		`-filter "this.area > ${SLIVER_M2 / 4}"`,
		// Any tiny holes left behind are absorbed into a neighbouring piece
		`-clean gap-fill-area=${SLIVER_M2 * 2}`,
		// Capped at 1: coastal pieces also absorb district land outside every locality (beaches, inlets)
		'-each "piece_area=this.area, area_share=Math.min(1, Math.round(this.area / suburb_area * 1000) / 1000)"',
		// District outlines are rebuilt from the pieces, so both layers share exactly the same arcs
		'-dissolve district_id copy-fields=district_name,slug,region,district_area name=districts +',
		'-filter-fields target=suburbPieces district_id,suburb_id,suburb_name,piece_area,area_share',
		`-simplify ${SIMPLIFY} keep-shapes target=*`,
		'-o vic-2022.topo.json target=* format=topojson quantization=1e6'
	].join(' '),
	{ 'mosaic.json': mosaic }
);
const topo = JSON.parse(out['vic-2022.topo.json']);
console.log(
	`slivers merged: ${mergeStats.snappedDistrict} onto suburb edges (district line moved), ` +
		`${mergeStats.snappedSuburb} into a neighbouring suburb, ${mergeStats.dropped} dropped`
);

// ---- 5. Validate -------------------------------------------------------------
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

// ---- 6. Index file (sidebar lists, search, prerender entries) ----------------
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
