// Builds static/data/results-2026.json and static/data/booths-2026.json from the live VEC pages
// fetched by fetch-results-2026.mjs.
//
// The 2026 count is provisional: VEC publishes first preferences and an indicative 2CP count, but no
// distribution of preferences until after election night. So each district has one "round" (first
// preferences), a 2CP that may cover only part of the count, and `live` status. Until VEC declares a
// winner, `winner` is the candidate leading on 2CP (or on first preferences if no 2CP is in yet).
//
// Booths: first preferences by voting centre come from the "results by voting centre" pages. Booth
// 2CP comes from VEC's 2CP spreadsheet where it has been filled in. 2026 voting locations have no
// coordinates, so booths are placed using the 2022 voting-centre locations (matched by name, then by
// venue), falling back to the centre of the suburb in the booth's address.
import { readFile, readdir, writeFile, access } from 'node:fs/promises';
import * as XLSX from 'xlsx';
import { geoBounds, geoCentroid, geoContains } from 'd3-geo';

const RAW = 'data/raw';
const exists = (p) =>
	access(p).then(
		() => true,
		() => false
	);
const clean = (s) =>
	String(s ?? '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/&amp;/g, '&')
		.replace(/&#39;|&rsquo;/g, "'")
		.replace(/&nbsp;/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
const num = (s) => {
	const n = Number(String(s ?? '').replace(/[^0-9.-]/g, ''));
	return Number.isFinite(n) && String(s ?? '').trim() !== '' ? n : null;
};
const slugify = (s) =>
	s
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '');
const nameKey = (s) =>
	clean(s)
		.toLowerCase()
		.replace(/[^a-z ]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
// "Brunswick East (HJVC)" → "Brunswick East" (VEC marks joint/host voting centres in the locations file)
const boothKey = (s) =>
	clean(s)
		.replace(/\s*\((?:H?J?E?VC|HJEVC|JEVC)\)\s*$/i, '')
		.toLowerCase();

const PARTY_CODES = [
	[/labor/i, 'ALP'],
	[/liberal democrat/i, 'LDP'],
	[/liberal/i, 'LIB'],
	[/national/i, 'NAT'],
	[/green/i, 'GRN'],
	[/one nation/i, 'ONP'],
	[/^independent$|^$/i, 'IND']
];
const partyCode = (party) => PARTY_CODES.find(([re]) => re.test(party))?.[1] ?? 'OTH';

function resolver(candidates) {
	const exact = new Map(candidates.map((c) => [nameKey(c.name), c.id]));
	const split = (s) => {
		const [surname, given = ''] = clean(s).split(',');
		return { surname: nameKey(surname), given: nameKey(given) };
	};
	const parts = candidates.map((c) => ({ id: c.id, ...split(c.name) }));
	return (name) => {
		const hit = exact.get(nameKey(name));
		if (hit) return hit;
		const q = split(name);
		// Booth tables cut hyphenated surnames at the hyphen with no given name ("MURPHY" for
		// "MURPHY-GINGER, Faith"): accept a unique surname prefix then
		const fuzzy = q.given
			? parts.filter((p) => p.surname === q.surname && p.given.slice(0, 3) === q.given.slice(0, 3))
			: parts.filter((p) => p.surname === q.surname || p.surname.startsWith(q.surname + ' '));
		return fuzzy.length === 1 ? fuzzy[0].id : undefined;
	};
}

// ---- District page ---------------------------------------------------------------
function tableAfter(html, marker) {
	const start = html.indexOf(marker);
	if (start < 0) return [];
	const table = html.slice(start, html.indexOf('</table>', start));
	const body = table.slice(table.indexOf('<tbody'));
	return [...body.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((r) =>
		[...r[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => clean(m[1]))
	);
}

function parseDistrictPage(html) {
	const stat = (label) => {
		const m = html.match(new RegExp(`${label}[\\s\\S]*?list-item-body">([^<]+)<`, 'i'));
		return m ? num(m[1].split('(')[0]) : null;
	};
	const updated = clean(html.match(/Last updated:\s*([^<]+)</i)?.[1]);
	const successful = clean(html.match(/<h3>\s*Successful candidate\s*<\/h3>\s*<p>([\s\S]*?)<\/p>/i)?.[1]);
	const declared = successful && !/will display here/i.test(successful) ? successful : null;
	const firstPrefs = tableAfter(html, 'First preference results</h2>')
		.filter((c) => c.length >= 3)
		.map((c) => ({ name: c[0], party: c[1], votes: num(c[2]) ?? 0 }));
	const tcp = tableAfter(html, 'Two candidate preferred results</h2>')
		.filter((c) => c.length >= 3)
		.map((c) => ({ party: c[0], name: c[1], votes: num(c[2]) ?? 0 }));
	return {
		updated,
		declared,
		enrolment: stat('Total enrolled voters'),
		formal: stat('Formal votes'),
		informal: stat('Informal votes'),
		total: stat('Total votes'),
		firstPrefs,
		tcp
	};
}

// ---- First preferences by voting centre ---------------------------------------------
const AGGREGATE = /^(ordinary votes|ordinary votes total|early voting centres|early votes total|other early votes|declaration votes|declaration votes total|absent votes|marked as voted votes|postal votes|provisional votes|informal votes|total votes polled|total first preference votes|percentage of formal vote.*|first preference results)$/i;

function parseFpvPage(html, resolve, slug) {
	const table = html.slice(html.indexOf('<table'), html.indexOf('</table>'));
	const head = table.slice(0, table.indexOf('</thead>'));
	const cols = [...head.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)]
		.map((m) => clean(m[1].match(/<a[^>]*>([\s\S]*?)<\/a>/)?.[1]))
		.slice(1); // first header cell is the booth-name column
	const ids = cols.map((n) => (n && !/informal|total/i.test(n) ? resolve(n) : null));
	cols.forEach((n, i) => {
		if (n && !/informal|total/i.test(n) && !ids[i]) throw new Error(`${slug}: booth column "${n}" not matched`);
	});
	const informalCol = cols.findIndex((n) => /informal/i.test(n));
	const totalCol = cols.findIndex((n) => /total/i.test(n));

	const booths = [];
	let section = null;
	const body = table.slice(table.indexOf('<tbody'));
	for (const tr of body.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
		const cells = [...tr[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => clean(m[1]));
		const label = cells[0];
		const values = cells.slice(1).map(num);
		if (/^ordinary votes$/i.test(label)) section = 'ordinary';
		else if (/^early voting centres$/i.test(label)) section = 'early';
		else if (/^declaration votes$/i.test(label)) section = 'declaration';
		if (!label || AGGREGATE.test(label) || section !== 'ordinary') continue;
		const total = totalCol >= 0 ? (values[totalCol] ?? 0) : 0;
		if (!total) continue; // booth not counted yet
		const fp = {};
		ids.forEach((id, i) => id && (fp[id] = values[i] ?? 0));
		booths.push({ name: label, fp, informal: informalCol >= 0 ? (values[informalCol] ?? 0) : 0, total });
	}
	return booths;
}

// ---- 2CP by voting centre (spreadsheet) -----------------------------------------------
function parseTcpSheet(buf, resolve) {
	const wb = XLSX.read(buf);
	const grid = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, blankrows: false, defval: '' });
	const h = grid.findIndex((r) => r.some((v) => /^total$/i.test(clean(v))) && r.some((v) => /informal/i.test(clean(v))));
	if (h < 0) return new Map();
	const header = grid[h].map(clean);
	const misCol = header.findIndex((v) => /mis-?sorts/i.test(v));
	const cand = [];
	for (let i = 0; i < (misCol > 0 ? misCol : header.length); i++) {
		if (!header[i] || /informal|total|latest/i.test(header[i])) continue;
		const id = resolve(header[i]);
		if (id) cand.push({ i, id });
	}
	if (cand.length !== 2) return new Map();
	const out = new Map();
	for (const r of grid.slice(h + 1)) {
		const label = clean(r[1]);
		if (/^total ordinary votes/i.test(label)) break;
		if (!label) continue;
		const tcp = Object.fromEntries(cand.map((c) => [c.id, num(r[c.i]) ?? 0]));
		if (Object.values(tcp).some((v) => v > 0)) out.set(boothKey(label), tcp);
	}
	return out;
}

// ---- Main: districts ----------------------------------------------------------------
const index = JSON.parse(await readFile('static/data/districts-index.json', 'utf8'));
const geo = new Map(index.map((d) => [d.slug, d]));
const results = {};
const boothRows = []; // { slug, name, fp, informal, total, tcp }
const problems = [];
const notes = [];

for (const file of (await readdir(`${RAW}/vec-2026-district`)).sort()) {
	const slug = file.replace('.html', '');
	try {
		const page = parseDistrictPage(await readFile(`${RAW}/vec-2026-district/${file}`, 'utf8'));
		const candidates = page.firstPrefs.map((c, i) => ({
			id: `c${i + 1}`,
			name: c.name,
			party: c.party || 'Independent',
			partyCode: partyCode(c.party)
		}));
		if (!candidates.length) throw new Error('no candidates on the district page');
		const resolve = resolver(candidates);
		const fp = Object.fromEntries(page.firstPrefs.map((c, i) => [`c${i + 1}`, c.votes]));

		const tcpTotal = page.tcp.reduce((a, t) => a + t.votes, 0);
		const tcp = tcpTotal
			? page.tcp
					.map((t) => {
						const id = resolve(t.name);
						if (!id) throw new Error(`2CP candidate "${t.name}" not matched`);
						return { id, votes: t.votes, pct: Math.round((t.votes / tcpTotal) * 10000) / 100 };
					})
					.sort((a, b) => b.votes - a.votes)
			: [];

		const fpLeader = Object.entries(fp).sort((a, b) => b[1] - a[1])[0]?.[0];
		const declaredId = page.declared
			? candidates.find((c) => nameKey(page.declared).includes(nameKey(c.name.split(',')[0])) && resolve(c.name))?.id
			: undefined;
		const winner = declaredId ?? tcp[0]?.id ?? fpLeader;
		const formal = page.formal ?? Object.values(fp).reduce((a, b) => a + b, 0);

		if (!geo.has(slug)) problems.push(`${slug}: no matching district in the geometry`);
		if (page.declared && !declaredId) problems.push(`${slug}: declared winner "${page.declared}" not matched`);

		results[slug] = {
			slug,
			name: geo.get(slug)?.name ?? slug,
			enrolment: page.enrolment,
			formal,
			informal: page.informal,
			candidates,
			rounds: [{ excluded: null, transfers: null, totals: fp }],
			tcp,
			winner,
			majorityOnPrimaries: !!winner && fp[winner] > formal / 2,
			source: 'provisional',
			live: {
				updated: page.updated,
				declared: !!declaredId,
				turnoutPct: page.enrolment ? Math.round(((page.total ?? formal) / page.enrolment) * 1000) / 10 : null,
				tcpVotes: tcpTotal
			}
		};

		// Booths
		const fpvFile = `${RAW}/vec-2026-fpv/${slug}.html`;
		if (await exists(fpvFile)) {
			const tcpFile = `${RAW}/vec-2026-2cp-booth/${slug}.xlsx`;
			const tcpBooths = (await exists(tcpFile)) ? parseTcpSheet(await readFile(tcpFile), resolve) : new Map();
			for (const b of parseFpvPage(await readFile(fpvFile, 'utf8'), resolve, slug)) {
				boothRows.push({ slug, ...b, tcp: tcpBooths.get(boothKey(b.name)) ?? {} });
			}
		} else notes.push(`${slug}: no results-by-voting-centre page`);
	} catch (err) {
		problems.push(`${slug}: ${err.message}`);
	}
}
for (const slug of geo.keys()) if (!results[slug]) problems.push(`${slug}: no results`);

// ---- Booth locations ------------------------------------------------------------------
const loc2022 = new Map(); // `${slug}|${name}` → row ; `venue|${venue}` → row
{
	const wb = XLSX.read(await readFile(`${RAW}/vec-2022-voting-centres.xlsx`));
	for (const r of XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]])) {
		if (!r.Lat || !r.Long) continue;
		for (const e of String(r.Electorates).split(',')) {
			loc2022.set(`${slugify(e.replace(/ District$/i, '').trim())}|${boothKey(r.VotingLocationName)}`, r);
		}
		loc2022.set(`venue|${nameKey(r.VenueName)}`, r);
	}
}
const vc2026 = new Map(); // `${slug}|${name}` → { venue, suburb }
if (await exists(`${RAW}/vec-2026-voting-locations.xlsx`)) {
	const wb = XLSX.read(await readFile(`${RAW}/vec-2026-voting-locations.xlsx`));
	const sheet = wb.Sheets['VCs'];
	if (sheet) {
		for (const r of XLSX.utils.sheet_to_json(sheet)) {
			const slug = slugify(String(r.District ?? '').replace(/ District$/i, ''));
			vc2026.set(`${slug}|${boothKey(r['Voting Location Name'])}`, {
				venue: clean(r['Venue Name']),
				suburb: clean(r.Suburb)
			});
		}
	}
}

const localities = JSON.parse(await readFile(`${RAW}/localities.geojson`, 'utf8')).features.map((f) => ({
	f,
	id: String(f.properties.pfi),
	name: nameKey(f.properties.gazetted_locality_name || f.properties.locality_name),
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
const piecesByDistrict = new Map(index.map((d) => [d.slug, new Set(d.suburbs.map((s) => s.id))]));
// A suburb named in an address: prefer the locality of that name inside the booth's district
function suburbByName(name, slug) {
	const hits = localities.filter((l) => l.name === nameKey(name));
	return hits.find((l) => piecesByDistrict.get(slug)?.has(l.id)) ?? hits[0] ?? null;
}

const booths = new Map();
const stats = { rows: boothRows.length, byName: 0, byVenue: 0, bySuburb: 0, unplaced: 0, inDistrict: 0, tcp: 0 };
for (const row of boothRows) {
	const meta = vc2026.get(`${row.slug}|${boothKey(row.name)}`);
	let lon, lat, approx = false, suburb = null;
	const known = loc2022.get(`${row.slug}|${boothKey(row.name)}`) ?? (meta?.venue ? loc2022.get(`venue|${nameKey(meta.venue)}`) : undefined);
	if (known) {
		lon = known.Long;
		lat = known.Lat;
		suburb = suburbAt(lon, lat);
		if (loc2022.has(`${row.slug}|${boothKey(row.name)}`)) stats.byName++;
		else stats.byVenue++;
	} else if (meta?.suburb && suburbByName(meta.suburb, row.slug)) {
		const l = suburbByName(meta.suburb, row.slug);
		[lon, lat] = geoCentroid(l.f);
		suburb = l.id;
		approx = true;
		stats.bySuburb++;
	} else {
		stats.unplaced++;
		notes.push(`${row.slug}: booth "${row.name}" has no location`);
		continue;
	}
	lon = Math.round(lon * 1e5) / 1e5;
	lat = Math.round(lat * 1e5) / 1e5;
	const key = `${boothKey(row.name)}|${lon}|${lat}`;
	if (!booths.has(key)) {
		booths.set(key, {
			name: row.name,
			venue: meta?.venue ?? known?.VenueName ?? '',
			lon,
			lat,
			...(approx ? { approx: true } : {}),
			suburb_id: suburb,
			suburb_name: suburb ? (suburbNames.get(suburb) ?? null) : null,
			results: []
		});
	}
	const b = booths.get(key);
	const inDistrict = !!b.suburb_id && !!piecesByDistrict.get(row.slug)?.has(b.suburb_id);
	if (inDistrict) stats.inDistrict++;
	if (Object.keys(row.tcp).length) stats.tcp++;
	b.results.push({ slug: row.slug, tcp: row.tcp, fp: row.fp, informal: row.informal, total: row.total, inDistrict });
}

const updatedTimes = Object.values(results)
	.map((r) => r.live.updated)
	.filter(Boolean);
const meta = { generated: new Date().toISOString(), latestUpdate: updatedTimes.sort().at(-1) ?? null };
await writeFile('static/data/results-2026.json', JSON.stringify({ meta, results }));
await writeFile('static/data/booths-2026.json', JSON.stringify({ booths: [...booths.values()] }));

const leading = {};
let declared = 0;
for (const r of Object.values(results)) {
	const code = r.candidates.find((c) => c.id === r.winner)?.partyCode ?? '?';
	leading[code] = (leading[code] ?? 0) + 1;
	if (r.live.declared) declared++;
}
console.log(`districts with results: ${Object.keys(results).length} (${declared} declared)`);
console.log('leading/won:', leading);
console.log(
	`booths reporting: ${stats.rows} rows → ${booths.size} venues; located by 2022 name ${stats.byName}, by venue ${stats.byVenue}, ` +
		`at suburb centre ${stats.bySuburb}, unplaced ${stats.unplaced}; with booth 2CP ${stats.tcp}; inside own district ${stats.inDistrict}`
);
for (const n of notes.slice(0, 15)) console.warn('  note: ' + n);
if (notes.length > 15) console.warn(`  … ${notes.length - 15} more notes`);
if (problems.length) {
	console.error(`\n${problems.length} problem(s):`);
	for (const p of problems) console.error('  - ' + p);
	process.exit(1);
}
console.log('Validation passed.');
