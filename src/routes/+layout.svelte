<script lang="ts">
	import favicon from '#lib/assets/favicon.svg';
	import { goto } from '$app/navigation';
	import { asset, resolve } from '$app/paths';
	import { page } from '$app/state';
	import ElectionMap, { type ResultsView } from '#lib/map/ElectionMap.svelte';
	import DistrictPanel from '#lib/ui/DistrictPanel.svelte';
	import Search from '#lib/ui/Search.svelte';
	import Legend from '#lib/ui/Legend.svelte';
	import { refreshLive2026, withLive2026, withYear } from '#lib/data/load.ts';
	import { PARTY_LABELS, swingScale, type CompareMetric } from '#lib/data/parties.ts';
	import { byParty, partyPct } from '#lib/data/booths.ts';
	import type { PartyCode, YearData } from '#lib/data/types.ts';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	// ---- Live 2026 count: re-check every minute while the tab is visible and seats are undeclared ----
	const POLL_MS = 60_000;
	let live2026 = $state<YearData | null>(null);
	let justUpdated = $state(false);
	const election = $derived(live2026 ? withLive2026(data.election, live2026) : data.election);
	$effect(() => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		let busy = false;
		const allDeclared = () => Object.values(election.years[2026].results).every((r) => r.live?.declared);
		async function check() {
			clearTimeout(timer);
			if (document.visibilityState === 'visible' && !busy && !allDeclared()) {
				busy = true;
				try {
					const fresh = await refreshLive2026(
						fetch,
						(file) => asset(`data/${file}` as Parameters<typeof asset>[0]),
						election.years[2026].meta
					);
					if (fresh) applyLive(fresh);
				} catch {
					// Offline or mid-deploy: try again next time
				} finally {
					busy = false;
				}
			}
			timer = setTimeout(check, POLL_MS);
		}
		const onVisible = () => document.visibilityState === 'visible' && check();
		timer = setTimeout(check, POLL_MS);
		document.addEventListener('visibilitychange', onVisible);
		return () => {
			clearTimeout(timer);
			document.removeEventListener('visibilitychange', onVisible);
		};
	});
	function applyLive(fresh: YearData) {
		// Booth indices change as booths report: keep the selected booth by name
		if (selectedBooth != null && mode !== '2022') {
			const name = election.years[2026].booths[selectedBooth]?.name;
			const i = fresh.booths.findIndex((b) => b.name === name);
			selectedBooth = i >= 0 ? i : null;
		}
		live2026 = fresh;
		justUpdated = true;
		setTimeout(() => (justUpdated = false), 6000);
	}

	const VIEWS: { id: ResultsView; label: string; hint: string }[] = [
		{ id: 'districts', label: 'Districts', hint: 'Result in each electoral district' },
		{ id: 'suburbs', label: 'Suburbs', hint: 'Election-day booth votes added up by suburb' },
		{ id: 'booths', label: 'Booths', hint: 'Each election-day voting centre' }
	];

	type Mode = '2022' | '2026' | 'compare';
	const MODES: { id: Mode; label: string; hint: string }[] = [
		{ id: '2022', label: '2022', hint: '2022 state election: final results' },
		{ id: '2026', label: '2026', hint: '2026 state election: provisional count' },
		{ id: 'compare', label: 'Compare', hint: 'What changed between 2022 and 2026' }
	];
	// Parties offered for the swing map: the main parties, plus any other party leading a 2026 seat
	const SWING_PARTIES: PartyCode[] = ['ALP', 'LIB', 'NAT', 'GRN', 'ONP', 'IND'];

	// Selected district, view, election and compare metric all live in the URL
	// (/district/<slug>?view=booths&year=compare&swing=GRN) so any view can be linked or bookmarked
	const selectedSlug = $derived(page.params.slug ?? null);
	const selected = $derived(selectedSlug ? election.indexBySlug.get(selectedSlug) : undefined);
	const view = $derived.by<ResultsView>(() => {
		const v = page.url.searchParams.get('view');
		return v === 'suburbs' || v === 'booths' ? v : 'districts';
	});
	const mode = $derived.by<Mode>(() => {
		const y = page.url.searchParams.get('year');
		return y === '2022' || y === 'compare' ? y : '2026';
	});
	/** Requested compare metric (URL); 'changed' only applies to whole districts */
	const metricParam = $derived.by<CompareMetric>(() => {
		const m = page.url.searchParams.get('swing')?.toUpperCase();
		return m && (SWING_PARTIES as string[]).includes(m) ? (m as PartyCode) : 'changed';
	});
	/** "Grey out early counts": seats under this % counted are left uncoloured (`?counted=20`) */
	const COUNT_STEPS = [10, 20, 30, 40, 50, 60, 70];
	const minCountedParam = $derived.by<number | null>(() => {
		const n = Number(page.url.searchParams.get('counted'));
		return COUNT_STEPS.includes(n) ? n : null;
	});
	const minCounted = $derived(mode !== '2022' && view === 'districts' ? minCountedParam : null);
	let lastThreshold = $state(20);
	const metric = $derived<CompareMetric>(view !== 'districts' && metricParam === 'changed' ? 'ALP' : metricParam);

	// The results shown: 2022, or the 2026 count (also the "after" side of a comparison)
	const shown = $derived(withYear(election, mode === '2022' ? 2022 : 2026));
	// One swing scale for every view, fitted to the district-level swings of the chosen party
	const swingMax = $derived.by(() => {
		if (metric === 'changed') return undefined;
		const before = election.years[2022].results;
		const after = election.years[2026].results;
		return swingScale(
			Object.keys(after).map((slug) => {
				const a = partyPct(byParty(after[slug].rounds[0]?.totals, after[slug]), metric);
				const b = before[slug] ? partyPct(byParty(before[slug].rounds[0]?.totals, before[slug]), metric) : null;
				return a == null || b == null ? null : a - b;
			})
		);
	});
	const compare = $derived(mode === 'compare' ? { metric, prev: election.years[2022], max: swingMax } : null);
	const live = $derived(mode !== '2022' ? election.years[2026].meta : undefined);
	const liveTime = $derived.by(() => {
		const t = live?.latestUpdate?.match(/(\d{1,2}):(\d{2}):\d{2}$/);
		if (!t) return null;
		const h = Number(t[1]);
		return `${((h + 11) % 12) + 1}:${t[2]}${h < 12 ? 'am' : 'pm'}`;
	});
	const liveDay = $derived(live?.latestUpdate?.replace(/^\w+, /, '').replace(/ \d{1,2}:\d{2}:\d{2}$/, ''));

	let highlightSuburb = $state<string | null>(null);
	let selectedBooth = $state<number | null>(null);
	let showAllSuburbs = $state(false);
	let showRail = $state(true);
	let map: ElectionMap | undefined = $state();

	// Mobile UI state
	let optionsOpen = $state(false);
	let sheetExpanded = $state(false);
	// The collapsed bottom sheet is 45dvh tall (see .panel-area); the map centres the selected
	// district in the space above it
	const SHEET_FRACTION = 0.45;
	let innerHeight = $state(0);
	let isMobile = $state(false);
	$effect(() => {
		const mq = window.matchMedia('(max-width: 760px)');
		isMobile = mq.matches;
		const on = (e: MediaQueryListEvent) => (isMobile = e.matches);
		mq.addEventListener('change', on);
		return () => mq.removeEventListener('change', on);
	});

	function href(
		slug: string | null,
		v: ResultsView = view,
		m: Mode = mode,
		met: CompareMetric = metricParam,
		counted: number | null = minCountedParam
	) {
		const path = slug ? resolve('/district/[slug]', { slug }) : resolve('/');
		const q = new URLSearchParams();
		if (v !== 'districts') q.set('view', v);
		if (m !== '2026') q.set('year', m);
		if (m === 'compare' && met !== 'changed') q.set('swing', met);
		if (counted != null) q.set('counted', String(counted));
		const qs = q.toString();
		return qs ? `${path}?${qs}` : path;
	}

	function setView(v: ResultsView) {
		if (v === view) return;
		goto(href(selectedSlug, v), { reset: false, replace: true });
	}

	function setMode(m: Mode) {
		if (m === mode) return;
		// Booth indices differ between elections
		selectedBooth = null;
		goto(href(selectedSlug, view, m), { reset: false, replace: true });
	}

	function setMetric(met: CompareMetric) {
		goto(href(selectedSlug, view, mode, met), { reset: false, replace: true });
	}

	function setMinCounted(n: number | null) {
		lastThreshold = n ?? minCountedParam ?? lastThreshold;
		goto(href(selectedSlug, view, mode, metricParam, n), { reset: false, replace: true });
	}

	function selectDistrict(slug: string | null) {
		if (slug === selectedSlug) return;
		// Keep the highlight only if the suburb is (partly) in the newly selected district
		if (slug && highlightSuburb && !election.indexBySlug.get(slug)?.suburbs.some((s) => s.id === highlightSuburb)) {
			highlightSuburb = null;
		}
		if (selectedBooth != null && !shown.booths[selectedBooth]?.results.some((r) => r.slug === slug)) {
			selectedBooth = null;
		}
		if (!slug) {
			highlightSuburb = null;
			selectedBooth = null;
			sheetExpanded = false;
		}
		goto(href(slug), { reset: false });
	}

	function selectSuburb(suburbId: string, districtSlug: string) {
		highlightSuburb = suburbId;
		if (districtSlug !== selectedSlug) goto(href(districtSlug), { reset: false });
	}

	function selectBooth(index: number | null, districtSlug?: string) {
		selectedBooth = index;
		if (index != null && districtSlug && districtSlug !== selectedSlug) goto(href(districtSlug), { reset: false });
	}

	/** The only action that zooms the map back out: deselect everything and show the whole state */
	function resetView() {
		highlightSuburb = null;
		selectedBooth = null;
		sheetExpanded = false;
		optionsOpen = false;
		if (selectedSlug) goto(href(null), { reset: false });
		map?.resetZoom();
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Escape' && !(e.target instanceof HTMLInputElement)) selectDistrict(null);
	}
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<meta name="theme-color" content="#1d2733" />
	<meta
		name="description"
		content="Interactive map of the 2026 and 2022 Victorian state elections: districts, suburbs, booths, swings, preference flows and train lines."
	/>
</svelte:head>
<svelte:window {onkeydown} bind:innerHeight />

<div class="app" class:with-panel={!!selected}>
	<header class="toolbar">
		<div class="title-row">
			<h1>
				Victorian Election {mode === '2022' ? '2022' : mode === 'compare' ? '2022 → 2026' : '2026'}
				<span>Results map</span>
			</h1>
			{#if live}
				<span
					class="live"
					class:fresh={justUpdated}
					title="VEC's provisional count, last updated {live.latestUpdate}. This page checks for new results every minute."
				>
					<i></i>{justUpdated ? 'New results' : 'Provisional count'}{liveTime
						? ` · VEC ${liveTime}${liveDay ? ` ${liveDay}` : ''}`
						: ''}
				</span>
			{/if}
			<button
				class="options-toggle"
				aria-expanded={optionsOpen}
				aria-controls="map-options"
				onclick={() => (optionsOpen = !optionsOpen)}
			>
				{optionsOpen ? 'Done' : 'Options'}
			</button>
		</div>

		<div class="view-switch" role="radiogroup" aria-label="Election">
			<span class="view-label">Election</span>
			{#each MODES as m (m.id)}
				<button
					role="radio"
					aria-checked={mode === m.id}
					class:active={mode === m.id}
					title={m.hint}
					onclick={() => setMode(m.id)}
				>
					{m.label}
				</button>
			{/each}
		</div>

		{#if mode === 'compare'}
			<label class="metric">
				<span class="view-label">Colour by</span>
				<select value={metric} onchange={(e) => setMetric(e.currentTarget.value as CompareMetric)}>
					{#if view === 'districts'}<option value="changed">Seats changing hands</option>{/if}
					{#each SWING_PARTIES as code (code)}
						<option value={code}>Swing to {PARTY_LABELS[code]} (first preferences)</option>
					{/each}
				</select>
			</label>
		{/if}

		<div class="view-switch" role="radiogroup" aria-label="Show results by">
			<span class="view-label">Results by</span>
			{#each VIEWS as v (v.id)}
				<button
					role="radio"
					aria-checked={view === v.id}
					class:active={view === v.id}
					title={v.hint}
					onclick={() => setView(v.id)}
				>
					{v.label}
				</button>
			{/each}
		</div>

		<div class="search-wrap">
			<Search index={election.index} onselectdistrict={selectDistrict} onselectsuburb={selectSuburb} />
		</div>

		<div class="controls" id="map-options" class:open={optionsOpen}>
			<button
				onclick={() => {
					map?.zoomToMelbourne();
					optionsOpen = false;
				}}>Metro Melbourne</button
			>
			<button onclick={resetView}>Whole state</button>
			<label><input type="checkbox" bind:checked={showRail} /> Train lines &amp; stations</label>
			<label title={view === 'suburbs' ? 'Always on in the suburbs view' : ''}>
				<input type="checkbox" bind:checked={showAllSuburbs} disabled={view === 'suburbs'} /> All suburb boundaries
			</label>
			{#if mode !== '2022'}
				<span
					class="counted"
					title={view === 'districts'
						? 'Leave seats uncoloured until enough of the vote has been counted (declared seats are always coloured)'
						: 'Applies to the districts view'}
				>
					<label>
						<input
							type="checkbox"
							checked={minCountedParam != null}
							disabled={view !== 'districts'}
							onchange={(e) => setMinCounted(e.currentTarget.checked ? lastThreshold : null)}
						/>
						Grey out seats under
					</label>
					<select
						aria-label="Minimum share of enrolment counted"
						value={minCountedParam ?? lastThreshold}
						disabled={view !== 'districts'}
						onchange={(e) => setMinCounted(Number(e.currentTarget.value))}
					>
						{#each COUNT_STEPS as n (n)}<option value={n}>{n}%</option>{/each}
					</select>
					<span>counted</span>
				</span>
			{/if}
		</div>
	</header>

	<main class="map-area">
		<ElectionMap
			bind:this={map}
			data={shown}
			{compare}
			{minCounted}
			{selectedSlug}
			{highlightSuburb}
			{showAllSuburbs}
			{view}
			{showRail}
			{selectedBooth}
			bottomInset={selected && isMobile ? Math.round(innerHeight * SHEET_FRACTION) : 0}
			onselectdistrict={selectDistrict}
			onselectsuburb={selectSuburb}
			onselectbooth={selectBooth}
			onreset={resetView}
		/>
		<div class="legend-pos" class:raised={!!selected}>
			<Legend data={shown} {view} {showRail} {compare} {minCounted} collapsible={isMobile} />
		</div>
		{#if !selected}
			<p class="hint">
				{view === 'booths' ? 'Click a booth or district' : 'Click a district'} for details · scroll or pinch to zoom · drag
				to pan
			</p>
		{/if}
		<footer class="attribution">
			Boundaries: Vicmap Admin · Rail: Dept of Transport (current network) · Results: VEC · CC BY 4.0
		</footer>
	</main>

	{#if selected}
		<!-- Side panel on desktop; bottom sheet on mobile -->
		<div class="panel-area" class:expanded={sheetExpanded}>
			<button
				class="sheet-handle"
				aria-label={sheetExpanded ? 'Collapse details' : 'Expand details'}
				aria-expanded={sheetExpanded}
				onclick={() => (sheetExpanded = !sheetExpanded)}
			>
				<span></span>
			</button>
			<DistrictPanel
				district={selected}
				data={shown}
				result={shown.results[selected.slug]}
				{compare}
				{view}
				{highlightSuburb}
				{selectedBooth}
				onselectsuburb={(id) => (highlightSuburb = id)}
				onselectbooth={(i) => selectBooth(i)}
				onclose={() => selectDistrict(null)}
			/>
		</div>
	{/if}
</div>

{@render children()}

<style>
	:global(:root) {
		--surface: #ffffff;
		--ink: #1d2733;
		--ink-2: #5f6b78;
		--border: #dde2e7;
		--track: #eef1f4;
		--accent: #1f5fbf;
		--halo: rgba(255, 255, 255, 0.92);
		--map-water: #dfe9f1;
		--map-land: #f7f6f2;
		--district-stroke: #4a5866;
		--suburb-stroke: #8b98a5;
		--rail: #22252a;
		--no-data: #e4e6e9;
		--station-metro: #1d2733;
		--station-vline: #7b2c83;
		color-scheme: light;
	}
	@media (prefers-color-scheme: dark) {
		:global(:root) {
			--surface: #1b2129;
			--ink: #e6ebf0;
			--ink-2: #9aa6b2;
			--border: #313a45;
			--track: #262e38;
			--accent: #7fb0ff;
			--halo: rgba(20, 25, 31, 0.9);
			--map-water: #10161d;
			--map-land: #2a323c;
			--district-stroke: #aab6c2;
			--suburb-stroke: #6f7c89;
			--rail: #f1f3f5;
			--no-data: #333b45;
			--station-metro: #0b0f14;
			--station-vline: #9b46a4;
			color-scheme: dark;
		}
	}
	:global(html, body) {
		margin: 0;
		height: 100%;
		font-family:
			system-ui,
			-apple-system,
			'Segoe UI',
			Roboto,
			sans-serif;
		background: var(--surface);
		color: var(--ink);
		-webkit-text-size-adjust: 100%;
	}
	.app {
		display: grid;
		grid-template-rows: auto 1fr;
		grid-template-columns: 1fr;
		height: 100vh;
		height: 100dvh; /* excludes mobile browser chrome */
	}
	.app.with-panel {
		grid-template-columns: 1fr 400px;
	}

	/* ---- Toolbar ---- */
	.toolbar {
		grid-column: 1 / -1;
		display: flex;
		align-items: center;
		gap: 10px 16px;
		flex-wrap: wrap;
		padding: 8px 16px;
		padding-top: max(8px, env(safe-area-inset-top));
		border-bottom: 1px solid var(--border);
		background: var(--surface);
		z-index: 10;
	}
	.title-row {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	h1 {
		font-size: 16px;
		margin: 0;
		white-space: nowrap;
	}
	h1 span {
		font-weight: 400;
		color: var(--ink-2);
		margin-left: 6px;
	}
	.options-toggle {
		display: none;
	}
	.live {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 12px;
		color: var(--ink-2);
		white-space: nowrap;
	}
	.live i {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: #d7263d;
		box-shadow: 0 0 0 3px rgba(215, 38, 61, 0.18);
	}
	.live.fresh {
		color: var(--ink);
		font-weight: 600;
	}
	.live.fresh i {
		animation: pulse 1s ease-in-out 3;
	}
	@keyframes pulse {
		50% {
			box-shadow: 0 0 0 7px rgba(215, 38, 61, 0);
		}
	}
	.counted {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.counted select {
		font: inherit;
		font-size: 13px;
		padding: 3px 4px;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--surface);
		color: var(--ink);
	}
	.metric {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.metric select {
		font: inherit;
		font-size: 13px;
		padding: 5px 6px;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--surface);
		color: var(--ink);
	}
	.view-switch {
		display: flex;
		align-items: center;
		gap: 2px;
		padding: 3px;
		background: var(--track);
		border-radius: 8px;
	}
	.view-label {
		font-size: 12px;
		color: var(--ink-2);
		padding: 0 6px 0 4px;
	}
	.view-switch button {
		border: none;
		background: none;
		color: var(--ink);
		padding: 6px 12px;
		border-radius: 6px;
		font-size: 13px;
		font-weight: 500;
		cursor: pointer;
	}
	.view-switch button.active {
		background: var(--surface);
		box-shadow: 0 1px 3px rgba(0, 0, 0, 0.15);
		font-weight: 600;
	}
	.search-wrap {
		margin-left: auto;
	}
	.controls {
		display: flex;
		align-items: center;
		gap: 10px;
		font-size: 13px;
		flex-wrap: wrap;
	}
	.controls button,
	.options-toggle {
		padding: 6px 10px;
		border: 1px solid var(--border);
		background: var(--surface);
		color: var(--ink);
		border-radius: 6px;
		cursor: pointer;
		font-size: 13px;
	}
	.controls button:hover {
		border-color: var(--ink-2);
	}
	.controls label {
		display: flex;
		align-items: center;
		gap: 4px;
		cursor: pointer;
	}

	/* ---- Map area ---- */
	.map-area {
		position: relative;
		min-height: 0;
		min-width: 0;
	}
	.panel-area {
		min-height: 0;
		position: relative;
	}
	.sheet-handle {
		display: none;
	}
	.legend-pos {
		position: absolute;
		left: 12px;
		bottom: 30px;
		z-index: 2;
	}
	.hint {
		position: absolute;
		top: 10px;
		left: 50%;
		transform: translateX(-50%);
		margin: 0;
		padding: 6px 12px;
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: 999px;
		font-size: 12px;
		color: var(--ink-2);
		pointer-events: none;
		white-space: nowrap;
	}
	.attribution {
		position: absolute;
		right: 8px;
		bottom: 6px;
		font-size: 10px;
		color: var(--ink-2);
		background: var(--halo);
		padding: 2px 6px;
		border-radius: 4px;
	}

	/* ---- Tablet: narrower panel ---- */
	@media (max-width: 1100px) {
		.app.with-panel {
			grid-template-columns: 1fr 340px;
		}
		.view-label {
			display: none;
		}
	}

	/* ---- Mobile: stacked toolbar, full-bleed map, details in a bottom sheet ---- */
	@media (max-width: 760px) {
		.app,
		.app.with-panel {
			grid-template-columns: 1fr;
			grid-template-rows: auto 1fr;
		}
		.toolbar {
			padding: 8px 10px;
			padding-top: max(8px, env(safe-area-inset-top));
			gap: 8px;
		}
		.title-row {
			width: 100%;
			justify-content: space-between;
		}
		h1 {
			font-size: 15px;
		}
		h1 span {
			display: none;
		}
		.options-toggle {
			display: block;
			min-height: 36px;
		}
		.view-switch {
			width: 100%;
			box-sizing: border-box;
		}
		.view-switch button {
			flex: 1;
			min-height: 38px;
			font-size: 14px;
		}
		.live {
			display: none;
		}
		.metric {
			width: 100%;
		}
		.metric select {
			flex: 1;
			min-height: 38px;
			font-size: 16px;
		}
		.search-wrap {
			width: 100%;
			margin-left: 0;
		}
		.search-wrap :global(.search) {
			width: 100%;
		}
		.search-wrap :global(input) {
			font-size: 16px; /* stops iOS zooming into the field */
			min-height: 40px;
		}
		.controls {
			display: none;
			width: 100%;
			gap: 8px;
		}
		.controls.open {
			display: flex;
		}
		.controls button {
			min-height: 40px;
			flex: 1;
		}
		.controls label {
			width: 100%;
			min-height: 36px;
			font-size: 14px;
		}
		.counted {
			width: 100%;
			font-size: 14px;
		}
		.counted label {
			width: auto;
		}
		.counted select {
			font-size: 16px;
			min-height: 36px;
		}
		.controls input[type='checkbox'] {
			width: 18px;
			height: 18px;
		}
		.hint,
		.attribution {
			display: none;
		}
		.legend-pos {
			left: 8px;
			bottom: calc(10px + env(safe-area-inset-bottom));
		}
		/* The bottom sheet covers the legend's spot */
		.legend-pos.raised {
			display: none;
		}

		.panel-area {
			position: fixed;
			left: 0;
			right: 0;
			bottom: 0;
			height: 45dvh;
			z-index: 20;
			background: var(--surface);
			border-radius: 14px 14px 0 0;
			box-shadow: 0 -6px 24px rgba(0, 0, 0, 0.18);
			transition: height 0.25s ease;
			display: flex;
			flex-direction: column;
			padding-bottom: env(safe-area-inset-bottom);
			box-sizing: border-box;
		}
		.panel-area.expanded {
			height: 88dvh;
		}
		.panel-area :global(.panel) {
			flex: 1;
			min-height: 0;
			border-left: none;
			padding-top: 4px;
		}
		.sheet-handle {
			display: flex;
			justify-content: center;
			align-items: center;
			width: 100%;
			height: 24px;
			flex: none;
			border: none;
			background: none;
			cursor: pointer;
		}
		.sheet-handle span {
			width: 40px;
			height: 5px;
			border-radius: 3px;
			background: var(--border);
		}
	}
</style>
