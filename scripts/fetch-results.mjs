// Downloads VEC 2022 state election results into data/raw/:
//   vec-2022-district/<slug>.html     – district results page (first preferences + parties, 2CP)
//   vec-2022-dop/<slug>.html          – official distribution-of-preferences page (if one exists)
//   vec-2022-indicative/<slug>.xls(x) – VEC's indicative *full* distribution, published for seats
//                                       where the official count stopped early (absolute majority,
//                                       or >2 candidates remaining)
//   vec-2022-2cp-booth/<slug>.html    – two-candidate-preferred count by voting centre
//   vec-2022-voting-centres.xlsx      – every 2022 voting centre with latitude/longitude
//   vec-2022-district-results.xlsx    – first preferences by polling place and vote type
//   vec-2022-tpp.xlsx                 – ALP v Coalition two-party-preferred by district
// Files already on disk are skipped, so re-running only fetches what is missing.
import { mkdir, writeFile, access } from 'node:fs/promises';

const SITE = 'https://www.vec.vic.gov.au';
const INDEX = `${SITE}/results/state-election-results/2022-state-election-results`;
const INDICATIVE = `${SITE}/results/electoral-statistics/state-election-statistics/full-preference-distributions`;
// Narracan's 2022 poll failed (a candidate died); a supplementary election was held in Jan 2023.
const EXTRA_DISTRICTS = {
	narracan: '/results/state-election-results/state-by-elections-timeline/narracan-district-supplementary-election-results'
};
const VOTING_CENTRES_PAGE = `${SITE}/electoral-boundaries/download-boundary-maps`;
const UA = { 'User-Agent': 'Mozilla/5.0 (election-map data build)' };
const DELAY_MS = 400;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exists = (p) =>
	access(p).then(
		() => true,
		() => false
	);
const slugify = (s) =>
	s
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '');

async function get(url, binary = false) {
	const res = await fetch(url, { headers: UA });
	if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
	return binary ? Buffer.from(await res.arrayBuffer()) : res.text();
}

for (const d of ['vec-2022-district', 'vec-2022-dop', 'vec-2022-indicative', 'vec-2022-2cp-booth']) {
	await mkdir(`data/raw/${d}`, { recursive: true });
}

// ---- District + distribution pages ------------------------------------------
const indexHtml = await get(INDEX);

// Spreadsheets linked from the results index page
const sheets = [
	{ label: 'Two-party-preferred results - all districts', file: 'vec-2022-tpp.xlsx' },
	{ label: 'spreadsheet of all 2022 district results', file: 'vec-2022-district-results.xlsx' } // first prefs by polling place
];
for (const { label, file } of sheets) {
	if (await exists(`data/raw/${file}`)) continue;
	const m = indexHtml.match(new RegExp(`href="([^"]+\\.xlsx)"[^>]*>\\s*${label}`, 'i'));
	if (!m) throw new Error(`Could not find link for "${label}"`);
	await writeFile(`data/raw/${file}`, await get(SITE + m[1], true));
	console.log(`  wrote data/raw/${file}`);
}
const links = new Map(
	[
		...indexHtml.matchAll(
			/href="(\/results\/state-election-results\/2022-state-election-results\/results-by-district\/([a-z0-9-]+)-district-results)"/g
		)
	].map((m) => [m[2], m[1]])
);
for (const [slug, path] of Object.entries(EXTRA_DISTRICTS)) links.set(slug, path);
console.log(`Found ${links.size} district result pages`);

let n = 0;
for (const [slug, path] of links) {
	n++;
	const districtFile = `data/raw/vec-2022-district/${slug}.html`;
	const dopFile = `data/raw/vec-2022-dop/${slug}.html`;
	const boothFile = `data/raw/vec-2022-2cp-booth/${slug}.html`;
	let districtHtml;
	if (!(await exists(districtFile))) {
		districtHtml = await get(SITE + path);
		await writeFile(districtFile, districtHtml);
		await sleep(DELAY_MS);
	}
	if (!(await exists(dopFile))) {
		districtHtml ??= await (await import('node:fs/promises')).readFile(districtFile, 'utf8');
		const dist = districtHtml.match(/id="DistributionsLink" href="([^"]+)"/);
		if (dist) {
			await writeFile(dopFile, await get(SITE + dist[1]));
			await sleep(DELAY_MS);
		}
	}
	if (!(await exists(boothFile))) {
		districtHtml ??= await (await import('node:fs/promises')).readFile(districtFile, 'utf8');
		const twoCp = districtHtml.match(/id="TwoCPLink" href="([^"]+)"/);
		if (twoCp) {
			await writeFile(boothFile, await get(SITE + twoCp[1]));
			await sleep(DELAY_MS);
		}
	}
	process.stdout.write(`\r  [${n}/${links.size}] ${slug.padEnd(24)}`);
}
process.stdout.write('\n');

// ---- Indicative full distributions ------------------------------------------
const indHtml = await get(INDICATIVE);
const indLinks = [
	...indHtml.matchAll(/<a [^>]*href="(\/-\/media\/[^"]+\.(xlsx?))"[^>]*>([\s\S]*?)<\/a>/g)
];
for (const [, href, ext, label] of indLinks) {
	const text = label.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
	if (/by-election/i.test(text)) continue; // e.g. 2023 Warrandyte by-election
	const m = text.match(/^(.+?) District/);
	if (!m) continue;
	const out = `data/raw/vec-2022-indicative/${slugify(m[1])}.${ext}`;
	if (await exists(out)) continue;
	await writeFile(out, await get(SITE + href, true));
	console.log(`  indicative: ${m[1]}`);
	await sleep(DELAY_MS);
}
// ---- Voting centre locations (2022) ------------------------------------------
if (!(await exists('data/raw/vec-2022-voting-centres.xlsx'))) {
	const html = await get(VOTING_CENTRES_PAGE);
	// The first "Voting centre locations" link follows the "2022 State election" heading
	const section = html.slice(html.indexOf('2022 State election'));
	const m = section.match(/href="(\/-\/media\/[^"]+\.xlsx)"[^>]*>\s*Voting centre locations/i);
	if (!m) throw new Error('Could not find the 2022 voting centre locations link');
	await writeFile('data/raw/vec-2022-voting-centres.xlsx', await get(SITE + m[1], true));
	console.log('  wrote data/raw/vec-2022-voting-centres.xlsx');
}
console.log('Done.');
