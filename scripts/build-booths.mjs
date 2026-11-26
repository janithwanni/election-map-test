// Builds static/data/booths-2022.json: every election-day voting centre ("booth") with its
// location, the suburb it sits in, and its two-candidate-preferred (2CP) and first-preference
// counts for each district it served.
//
// Only *ordinary* (election-day) votes can be placed on a map. Early, postal and absent votes are
// reported by VEC as district-wide totals, so they're excluded here (and the app says so).
import { readFile, readdir, writeFile } from 'node:fs/promises';
import * as XLSX from 'xlsx';
import ExcelJS from 'exceljs';
import { geoBounds, geoContains } from 'd3-geo';

const RAW = 'data/raw';
const slugify = (s) =>
	s
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '');
const decode = (s) =>
	s
		.replace(/&amp;/g, '&')
		.replace(/&#39;|&rsquo;/g, "'")
		.replace(/&nbsp;/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
const num = (s) => Number(String(s).replace(/[^0-9.-]/g, '')) || 0;
// "Nina Taylor" and "TAYLOR, Nina" → "nina taylor"
const tokenKey = (s) =>
	decode(String(s))
		.toLowerCase()
		.replace(/[^a-z ,'-]/g, ' ')
		.split(/[\s,]+/)
		.filter(Boolean)
		.sort()
		.join(' ');

const results = JSON.parse(await readFile('static/data/results-2022.json', 'utf8'));
const index = JSON.parse(await readFile('static/data/districts-index.json', 'utf8'));
const piecesByDistrict = new Map(index.map((d) => [d.slug, new Set(d.suburbs.map((s) => s.id))]));

function resolver(slug) {
	const cands = results[slug].candidates;
	const map = new Map(cands.map((c) => [tokenKey(c.name), c.id]));
	return (name) => {
		const hit = map.get(tokenKey(name));
		if (hit) return hit;
		// VEC's spreadsheet truncates/concatenates some names ("Ian Christo", "Cameronmacpherson"):
		// accept a unique candidate whose "given surname" starts with the compacted name, or whose
		// name tokens are each prefixed by the query's tokens.
		const compact = (s) => s.toLowerCase().replace(/[^a-z]/g, '');
		const q = decode(String(name)).toLowerCase();
		const qTokens = q.split(/[\s,]+/).filter(Boolean);
		const hits = cands.filter((c) => {
			const [surname, given = ''] = c.name.split(',').map((p) => p.trim());
			if (compact(`${given}${surname}`).startsWith(compact(q))) return true;
			const tokens = `${given} ${surname}`.toLowerCase().split(/[\s-]+/).filter(Boolean);
			return qTokens.every((t) => tokens.some((ct) => ct.startsWith(t.replace(/[^a-z']/g, ''))));
		});
		return hits.length === 1 ? hits[0].id : undefined;
	};
}

// ---- 1. Voting centre locations ---------------------------------------------------
const vcWb = XLSX.read(await readFile(`${RAW}/vec-2022-voting-centres.xlsx`));
const vcRows = XLSX.utils.sheet_to_json(vcWb.Sheets[vcWb.SheetNames[0]]);
const locations = new Map(); // `${slug}|${name}` → row
for (const r of vcRows) {
	if (r.VotingLocationTypeDesc !== 'Voting Centre') continue;
	for (const e of String(r.Electorates).split(',')) {
		const slug = slugify(e.replace(/ District$/i, '').trim());
		locations.set(`${slug}|${decode(r.VotingLocationName)}`, r);
	}
}

// ---- 2. 2CP by booth (HTML) --------------------------------------------------------
const AGGREGATE_ROWS = /^(ordinary votes total|total|percentage of formal vote|absent votes|all votes votes|early votes|marked as voted votes|postal votes|provisional votes)/i;

function parseTcpPage(html, slug) {
	const table = html.slice(html.indexOf('<table'), html.indexOf('</table>'));
	const headRows = [...table.slice(0, table.indexOf('</thead>')).matchAll(/<tr>([\s\S]*?)<\/tr>/g)];
	const names = [...headRows[0][1].matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => decode(m[1]));
	const resolve = resolver(slug);
	const candCols = names
		.map((n, i) => ({ n, i }))
		.filter((c) => c.n)
		.map((c) => ({ ...c, id: resolve(c.n) }));
	for (const c of candCols) if (!c.id) throw new Error(`${slug}: 2CP candidate "${c.n}" not matched`);
	const informalCol = candCols.length + 2; // [label, cand…, mis-sorts, informal, total]

	const booths = new Map();
	let ordinaryTotal = null;
	const body = table.slice(table.indexOf('<tbody'));
	for (const tr of body.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
		const label = decode(tr[1].match(/<th[^>]*>([\s\S]*?)<\/th>/)?.[1] ?? '');
		const cells = [...tr[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => num(m[1]));
		const row = [null, ...cells];
		if (/^ordinary votes total/i.test(label)) ordinaryTotal = candCols.reduce((a, c) => a + row[c.i], 0);
		if (AGGREGATE_ROWS.test(label)) continue;
		const tcp = Object.fromEntries(candCols.map((c) => [c.id, row[c.i]]));
		booths.set(label, { tcp, informal: row[informalCol], total: row[informalCol + 1] });
	}
	return { booths, pair: candCols.map((c) => c.id), ordinaryTotal };
}

// ---- 3. First preferences by booth (ordinary votes) ------------------------------
const fpWb = new ExcelJS.Workbook();
await fpWb.xlsx.readFile(`${RAW}/vec-2022-district-results.xlsx`);
const firstPrefs = new Map(); // `${slug}|${booth}` → { candId: votes }
const fpResolvers = new Map();
const fpProblems = new Set();
fpWb.worksheets[0].eachRow((row, i) => {
	if (i === 1) return;
	const [, district, , , booth, candidate, , , voteType, votes] = row.values;
	if (voteType !== 'Ordinary' || /^(informal|total) votes$/i.test(candidate)) return;
	const slug = slugify(district);
	if (!results[slug]) return;
	if (!fpResolvers.has(slug)) fpResolvers.set(slug, resolver(slug));
	const id = fpResolvers.get(slug)(candidate);
	if (!id) {
		fpProblems.add(`${slug}: first-preference candidate "${candidate}" not matched`);
		return;
	}
	const key = `${slug}|${decode(booth)}`;
	const o = firstPrefs.get(key) ?? {};
	o[id] = (o[id] ?? 0) + Number(votes);
	firstPrefs.set(key, o);
});

// ---- 4. Suburb lookup (full-detail locality polygons) ------------------------------
const localities = JSON.parse(await readFile(`${RAW}/localities.geojson`, 'utf8')).features.map((f) => ({
	f,
	id: String(f.properties.pfi),
	b: geoBounds(f)
}));
function suburbAt(lon, lat) {
	for (const l of localities) {
		const [[x0, y0], [x1, y1]] = l.b;
		if (lon < x0 || lon > x1 || lat < y0 || lat > y1) continue;
		if (geoContains(l.f, [lon, lat])) return l.id;
	}
	return null;
}
const suburbNames = new Map(index.flatMap((d) => d.suburbs.map((s) => [s.id, s.name])));

// ---- 5. Join -----------------------------------------------------------------------
const booths = new Map(); // one entry per physical venue (shared booths serve several districts)
const problems = [...fpProblems];
const stats = { boothRows: 0, located: 0, inOwnDistrict: 0, pairDiffers: [] };

for (const file of (await readdir(`${RAW}/vec-2022-2cp-booth`)).sort()) {
	const slug = file.replace('.html', '');
	if (!results[slug]) continue;
	const page = parseTcpPage(await readFile(`${RAW}/vec-2022-2cp-booth/${file}`, 'utf8'), slug);
	const finalPair = results[slug].tcp.map((t) => t.id).sort().join();
	if (page.pair.slice().sort().join() !== finalPair) stats.pairDiffers.push(slug);

	let sum = 0;
	for (const [name, r] of page.booths) {
		stats.boothRows++;
		sum += Object.values(r.tcp).reduce((a, b) => a + b, 0);
		const loc = locations.get(`${slug}|${name}`);
		if (!loc) {
			problems.push(`${slug}: booth "${name}" has no location`);
			continue;
		}
		stats.located++;
		const lon = Math.round(loc.Long * 1e5) / 1e5;
		const lat = Math.round(loc.Lat * 1e5) / 1e5;
		const key = `${name}|${lon}|${lat}`;
		if (!booths.has(key)) {
			const suburb = suburbAt(loc.Long, loc.Lat);
			booths.set(key, {
				name,
				venue: decode(loc.VenueName ?? ''),
				lon,
				lat,
				suburb_id: suburb,
				suburb_name: suburb ? (suburbNames.get(suburb) ?? null) : null,
				results: []
			});
		}
		const b = booths.get(key);
		const inDistrict = !!b.suburb_id && piecesByDistrict.get(slug)?.has(b.suburb_id);
		if (inDistrict) stats.inOwnDistrict++;
		b.results.push({
			slug,
			tcp: r.tcp,
			fp: firstPrefs.get(`${slug}|${name}`) ?? null,
			informal: r.informal,
			total: r.total,
			// false when the venue sits just outside this district (common for shared booths)
			inDistrict
		});
	}
	if (page.ordinaryTotal != null && Math.abs(sum - page.ordinaryTotal) > 0) {
		problems.push(`${slug}: booth 2CP sum ${sum} ≠ ordinary total ${page.ordinaryTotal}`);
	}
}

const out = { booths: [...booths.values()] };
await writeFile('static/data/booths-2022.json', JSON.stringify(out));

console.log(`booth result rows: ${stats.boothRows}, located: ${stats.located}, venues: ${out.booths.length}`);
console.log(`rows whose venue is inside a suburb of its own district: ${stats.inOwnDistrict}`);
if (stats.pairDiffers.length) {
	console.log(`2CP booth count used a different pair than the final distribution in: ${stats.pairDiffers.join(', ')}`);
}
const fatal = problems.filter((p) => !/has no location/.test(p));
const unlocated = problems.length - fatal.length;
if (unlocated) console.warn(`${unlocated} booth row(s) without a location (skipped)`);
for (const p of problems.slice(0, 20)) console.warn('  - ' + p);
if (fatal.length) process.exit(1);
console.log('Validation passed.');
