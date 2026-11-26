// Builds static/data/results-2022.json from the VEC pages/files fetched by fetch-results.mjs.
//
// For every district we keep the full distribution of preferences, round by round, down to the
// final two candidates. Where the official count stopped early, VEC's indicative full
// distribution is used instead (flagged with source: 'indicative').
import { readFile, readdir, writeFile } from 'node:fs/promises';
import * as XLSX from 'xlsx';

const RAW = 'data/raw';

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
// "HELOU, \nAnthony" and "Helou, Anthony" → "helou anthony"
const nameKey = (s) =>
	clean(s)
		.toLowerCase()
		.replace(/[^a-z ]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();

const PARTY_CODES = [
	[/labor/i, 'ALP'],
	[/liberal democrat/i, 'LDP'],
	[/liberal/i, 'LIB'],
	[/national/i, 'NAT'],
	[/green/i, 'GRN'],
	[/^independent$|^$/i, 'IND']
];
const partyCode = (party) => PARTY_CODES.find(([re]) => re.test(party))?.[1] ?? 'OTH';

// ---- District page: first preferences with party, enrolment, elected member ---
function parseDistrictPage(html) {
	const stat = (label) => {
		const m = html.match(new RegExp(`${label}[\\s\\S]*?list-item-body">([^<]+)<`, 'i'));
		return m ? num(m[1].split('(')[0]) : null;
	};
	const elected = clean(html.match(/Elected member<\/h3>\s*<p>\s*<b>([^<]+)<\/b>/i)?.[1]);

	const start = html.indexOf('First preference votes</h3>');
	const table = html.slice(start, html.indexOf('</table>', start));
	const candidates = [];
	for (const row of table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
		const cells = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => clean(m[1]));
		if (cells.length >= 3) candidates.push({ name: cells[0], party: cells[1], votes: num(cells[2]) });
	}
	return {
		enrolment: stat('Total enrolment'),
		formal: stat('Formal votes'),
		informal: stat('Informal votes'),
		elected,
		candidates
	};
}

// ---- Distribution tables (HTML or spreadsheet) → matrix -----------------------
// Returns { header: string[] (candidate names, one per column; null for blank columns),
//           rows: { label: string, values: (number|null)[] }[] }
function dopFromHtml(html) {
	const start = html.indexOf('Distribution of preference votes');
	if (start < 0) return null;
	const table = html.slice(start, html.indexOf('</table>', start));
	const thead = table.slice(table.indexOf('<thead'), table.indexOf('</thead>'));
	const header = [...thead.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => clean(m[1])).slice(1);
	const rows = [];
	const tbody = table.slice(table.indexOf('<tbody'));
	for (const tr of tbody.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
		const label = clean(tr[1].match(/<th[^>]*>([\s\S]*?)<\/th>/)?.[1]);
		const values = [...tr[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => num(clean(m[1])));
		rows.push({ label, values });
	}
	return { header, rows };
}

function dopFromSheet(buf) {
	const wb = XLSX.read(buf);
	const grid = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, blankrows: false });
	const h = grid.findIndex((r) => /^Candidates Names/i.test(String(r[0] ?? '')));
	if (h < 0) return null;
	const width = grid[h].length;
	const header = grid[h].slice(1).map((v) => (v == null ? null : clean(v)));
	const rows = [];
	for (const r of grid.slice(h + 1)) {
		const label = clean(r[0]);
		if (!label) continue;
		if (!/first preference|transfer of|progressive total|final total/i.test(label)) continue;
		rows.push({ label, values: Array.from({ length: width - 1 }, (_, i) => num(r[i + 1])) });
	}
	return { header, rows };
}

// Exact name match, else surname + first 3 letters of given name (VEC files contain typos,
// e.g. "STAFFORD, Kelly" vs "STAFFORD, Kellie").
function makeResolver(candidates) {
	const exact = new Map(candidates.map((c) => [nameKey(c.name), c.id]));
	const split = (s) => {
		const [surname, given = ''] = clean(s).split(',');
		return { surname: nameKey(surname), given: nameKey(given) };
	};
	const parts = candidates.map((c) => ({ id: c.id, ...split(c.name) }));
	return {
		get(name) {
			if (!name) return undefined;
			const hit = exact.get(nameKey(name));
			if (hit) return hit;
			const q = split(name);
			const fuzzy = parts.filter(
				(p) => p.surname === q.surname && p.given.slice(0, 3) === q.given.slice(0, 3)
			);
			return fuzzy.length === 1 ? fuzzy[0].id : undefined;
		}
	};
}

// Matrix → rounds keyed by candidate id
function toRounds({ header, rows }, idByName, district) {
	const cols = header
		.map((name, i) => ({ name, i }))
		.filter((c) => c.name && !/^total$/i.test(c.name))
		.map((c) => {
			const id = idByName.get(c.name);
			if (!id) throw new Error(`${district}: distribution column "${c.name}" not matched to a candidate`);
			return { ...c, id };
		});
	const pick = (values) => {
		const o = {};
		for (const c of cols) if (values[c.i] != null) o[c.id] = values[c.i];
		return o;
	};
	const rounds = [];
	let pending = null;
	for (const { label, values } of rows) {
		if (/first preference/i.test(label)) {
			rounds.push({ excluded: null, transfers: null, totals: pick(values) });
		} else if (/transfer of/i.test(label)) {
			const who = label.match(/ballot papers of\s*(.+?) \(/i)?.[1];
			const id = idByName.get(who);
			if (!id) throw new Error(`${district}: excluded candidate "${who}" not matched`);
			pending = { excluded: id, transfers: pick(values) };
		} else if (/progressive total|final total/i.test(label) && pending) {
			rounds.push({ ...pending, totals: pick(values) });
			pending = null;
		}
	}
	return rounds;
}

// ---- Main ---------------------------------------------------------------------
const index = JSON.parse(await readFile('static/data/districts-index.json', 'utf8'));
const geoSlugs = new Map(index.map((d) => [d.slug, d]));
const indicativeFiles = new Map(
	(await readdir(`${RAW}/vec-2022-indicative`)).map((f) => [f.replace(/\.xlsx?$/, ''), f])
);
const dopFiles = new Set((await readdir(`${RAW}/vec-2022-dop`)).map((f) => f.replace('.html', '')));

const results = {};
const problems = [];

for (const file of (await readdir(`${RAW}/vec-2022-district`)).sort()) {
	const slug = file.replace('.html', '');
	try {
		const page = parseDistrictPage(await readFile(`${RAW}/vec-2022-district/${file}`, 'utf8'));
		const candidates = page.candidates.map((c, i) => ({
			id: `c${i + 1}`,
			name: c.name,
			party: c.party || 'Independent',
			partyCode: partyCode(c.party)
		}));
		const idByName = makeResolver(candidates);

		let matrix = null;
		let source = 'official';
		if (indicativeFiles.has(slug)) {
			matrix = dopFromSheet(await readFile(`${RAW}/vec-2022-indicative/${indicativeFiles.get(slug)}`));
			source = 'indicative';
		}
		if (!matrix && dopFiles.has(slug)) {
			matrix = dopFromHtml(await readFile(`${RAW}/vec-2022-dop/${slug}.html`, 'utf8'));
			source = 'official';
		}
		if (!matrix) throw new Error('no distribution of preferences found');

		const rounds = toRounds(matrix, idByName, slug);
		const final = rounds.at(-1).totals;
		const finalIds = Object.keys(final);
		const finalTotal = finalIds.reduce((a, id) => a + final[id], 0);
		const tcp = finalIds
			.map((id) => ({ id, votes: final[id], pct: Math.round((final[id] / finalTotal) * 10000) / 100 }))
			.sort((a, b) => b.votes - a.votes);

		const electedId = idByName.get(page.elected) ?? tcp[0].id;
		const firstPrefs = rounds[0].totals;
		const majorityOnPrimaries = firstPrefs[electedId] > finalTotal / 2;

		// Sanity checks
		if (finalIds.length !== 2) problems.push(`${slug}: final round has ${finalIds.length} candidates`);
		if (tcp[0].id !== electedId) problems.push(`${slug}: 2CP leader is not the elected member`);
		for (const [i, r] of rounds.entries()) {
			const sum = Object.values(r.totals).reduce((a, b) => a + b, 0);
			if (Math.abs(sum - finalTotal) > 1) problems.push(`${slug}: round ${i} totals ${sum} ≠ ${finalTotal}`);
		}
		if (!geoSlugs.has(slug)) problems.push(`${slug}: no matching district in the geometry`);

		results[slug] = {
			slug,
			name: geoSlugs.get(slug)?.name ?? slug,
			enrolment: page.enrolment,
			formal: page.formal ?? finalTotal,
			informal: page.informal,
			candidates,
			rounds,
			tcp,
			winner: electedId,
			majorityOnPrimaries,
			source
		};
	} catch (err) {
		problems.push(`${slug}: ${err.message}`);
	}
}

for (const slug of geoSlugs.keys()) if (!results[slug]) problems.push(`${slug}: no results`);

await writeFile('static/data/results-2022.json', JSON.stringify(results));

const winners = {};
for (const r of Object.values(results)) {
	const code = r.candidates.find((c) => c.id === r.winner).partyCode;
	winners[code] = (winners[code] ?? 0) + 1;
}
console.log(`districts with results: ${Object.keys(results).length}`);
console.log('seats won:', winners);
if (problems.length) {
	console.error(`\n${problems.length} problem(s):`);
	for (const p of problems) console.error('  - ' + p);
	process.exit(1);
}
console.log('Validation passed.');
