// Downloads the VEC's live 2026 state election results into data/raw/:
//   vec-2026-district/<slug>.html     – district results page (first preferences, 2CP, count status)
//   vec-2026-fpv/<slug>.html          – first preferences by voting centre
//   vec-2026-2cp-booth/<slug>.xlsx    – 2CP by voting centre report (empty until VEC fills it)
//   vec-2026-voting-locations.xlsx    – every 2026 voting location (no coordinates)
//
// The count is live, so every run re-downloads everything (pass --cached to keep files on disk).
// Re-run, then `npm run data:2026`, to pick up the latest count.
import { mkdir, writeFile, access } from 'node:fs/promises';

const SITE = 'https://www.vec.vic.gov.au';
const INDEX = `${SITE}/results/2026-results`;
const DOWNLOADS = `${SITE}/results/2026-results/election-downloads-page`;
const UA = { 'User-Agent': 'Mozilla/5.0 (election-map data build)' };
const WORKERS = 3;
const DELAY_MS = 150;
const cached = process.argv.includes('--cached');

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
	for (let attempt = 1; ; attempt++) {
		try {
			const res = await fetch(url, { headers: UA });
			if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
			return binary ? Buffer.from(await res.arrayBuffer()) : res.text();
		} catch (err) {
			if (attempt >= 3) throw err;
			await sleep(1000 * attempt);
		}
	}
}
const abs = (href) => (href.startsWith('http') ? href : `${SITE}/${href.replace(/^\//, '')}`);

for (const d of ['vec-2026-district', 'vec-2026-fpv', 'vec-2026-2cp-booth']) {
	await mkdir(`data/raw/${d}`, { recursive: true });
}

// ---- Voting locations ------------------------------------------------------------
const downloadsHtml = await get(DOWNLOADS);
const vl = downloadsHtml.match(/href="(\/-\/media\/[^"]+\.xlsx)"[^>]*>\s*Voting locations spreadsheet/i);
if (vl && !(cached && (await exists('data/raw/vec-2026-voting-locations.xlsx')))) {
	await writeFile('data/raw/vec-2026-voting-locations.xlsx', await get(SITE + vl[1], true));
	console.log('  wrote data/raw/vec-2026-voting-locations.xlsx');
}

// ---- District pages ----------------------------------------------------------------
const indexHtml = await get(INDEX);
const links = new Map(
	[
		...indexHtml.matchAll(
			/href="(\/results\/2026-results\/district-election-page\/results-by-district\/([A-Za-z0-9-]+)-District-results)"/g
		)
	].map((m) => [slugify(m[2]), m[1]])
);
console.log(`Found ${links.size} district result pages`);
if (links.size !== 88) console.warn(`  expected 88 districts`);

const queue = [...links];
let done = 0;
const failures = [];
const warnings = [];
async function worker() {
	for (let item; (item = queue.shift()); ) {
		const [slug, path] = item;
		try {
			const districtFile = `data/raw/vec-2026-district/${slug}.html`;
			if (cached && (await exists(districtFile))) continue;
			const html = await get(SITE + path);
			await writeFile(districtFile, html);
			await sleep(DELAY_MS);

			// Booth-level pages are optional: VEC's pages for some districts come and go during the count
			const optional = async (label, href, file, binary = false) => {
				try {
					await writeFile(file, await get(abs(href), binary));
				} catch (err) {
					warnings.push(`${slug}: ${label} unavailable (${err.message.replace(/^.*: /, '')})`);
				}
				await sleep(DELAY_MS);
			};
			const fpv = html.match(/id="FPVResultsLink"[^>]*href="([^"]+)"/);
			if (fpv) await optional('results by voting centre', fpv[1], `data/raw/vec-2026-fpv/${slug}.html`);
			const tcp = html.match(/href="([^"]+)"[^>]*>\s*Download 2CP results by voting centre report/i);
			if (tcp) await optional('2CP by voting centre', tcp[1], `data/raw/vec-2026-2cp-booth/${slug}.xlsx`, true);
		} catch (err) {
			failures.push(`${slug}: ${err.message}`);
		} finally {
			process.stdout.write(`\r  [${++done}/${links.size}] ${slug.padEnd(24)}`);
		}
	}
}
await Promise.all(Array.from({ length: WORKERS }, worker));
process.stdout.write('\n');
for (const w of warnings) console.warn('  warning: ' + w);
if (failures.length) {
	console.error(`${failures.length} download(s) failed:`);
	for (const f of failures) console.error('  - ' + f);
	process.exit(1);
}
console.log('Done.');
