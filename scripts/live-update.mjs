// Keeps the deployed site in step with VEC's live 2026 count.
//
// Every few minutes: re-downloads the count (`npm run data:live`), and if any result changed,
// rebuilds and redeploys (`npm run deploy`). Open pages pick the new results up within a minute
// (+layout.svelte re-checks results-2026.json every 60 s). Stops once all 88 seats are declared.
//
//   npm run live                    # every 10 minutes
//   npm run live -- --every=5       # every 5 minutes
//   npm run live -- --no-deploy     # refresh static/data only (e.g. with `npm run dev`)
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}`));
const minutes = Math.max(2, Number(arg('every')?.split('=')[1] ?? 10));
const deploy = !arg('no-deploy');
const FILES = ['static/data/results-2026.json', 'static/data/booths-2026.json'];

const stamp = () => new Date().toLocaleTimeString('en-AU', { hour12: false });
const log = (msg) => console.log(`[${stamp()}] ${msg}`);
const run = (script) => spawnSync('npm', ['run', script], { stdio: 'inherit' }).status === 0;

/** Hash of the results, ignoring the build time (which changes on every rebuild) */
async function fingerprint() {
	const h = createHash('sha256');
	for (const f of FILES) {
		try {
			const json = JSON.parse(await readFile(f, 'utf8'));
			if (json.meta) delete json.meta.generated;
			h.update(JSON.stringify(json));
		} catch {
			h.update('missing');
		}
	}
	return h.digest('hex');
}

async function allDeclared() {
	const { results } = JSON.parse(await readFile(FILES[0], 'utf8'));
	return Object.values(results).every((r) => r.live?.declared);
}

let deployed = deploy ? null : await fingerprint(); // null: deploy on the first successful fetch
log(`Checking VEC every ${minutes} min${deploy ? ', deploying on change' : ''}. Ctrl-C to stop.`);
for (;;) {
	log('Fetching the latest count…');
	if (!run('data:live')) {
		log('Fetch/build failed; will retry.');
	} else {
		const now = await fingerprint();
		if (now === deployed) {
			log('No change since the last update.');
		} else if (!deploy) {
			log('Results updated in static/data.');
			deployed = now;
		} else if (run('deploy')) {
			log('Deployed new results.');
			deployed = now;
		} else {
			log('Deploy failed; will retry.');
		}
		if (await allDeclared()) {
			log('All 88 seats declared. Done.');
			break;
		}
	}
	await new Promise((r) => setTimeout(r, minutes * 60_000));
}
