<script lang="ts">
	import favicon from '#lib/assets/favicon.svg';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import ElectionMap, { type ColorMode } from '#lib/map/ElectionMap.svelte';
	import DistrictPanel from '#lib/ui/DistrictPanel.svelte';
	import Search from '#lib/ui/Search.svelte';
	import Legend from '#lib/ui/Legend.svelte';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
	const election = $derived(data.election);

	// The selected district lives in the URL (/district/<slug>) so views can be linked/bookmarked
	const selectedSlug = $derived(page.params.slug ?? null);
	const selected = $derived(selectedSlug ? election.indexBySlug.get(selectedSlug) : undefined);

	let highlightSuburb = $state<string | null>(null);
	let showAllSuburbs = $state(false);
	let colorMode = $state<ColorMode>('district');
	let showRail = $state(true);
	let showBooths = $state(false);
	let map: ElectionMap | undefined = $state();

	function selectDistrict(slug: string | null) {
		if (slug === selectedSlug) return;
		// Keep the highlight only if the suburb is (partly) in the newly selected district
		if (slug && highlightSuburb && !election.indexBySlug.get(slug)?.suburbs.some((s) => s.id === highlightSuburb)) {
			highlightSuburb = null;
		}
		if (!slug) highlightSuburb = null;
		goto(slug ? resolve('/district/[slug]', { slug }) : resolve('/'), { reset: false });
	}

	function selectSuburb(suburbId: string, districtSlug: string) {
		highlightSuburb = suburbId;
		if (districtSlug !== selectedSlug) goto(resolve('/district/[slug]', { slug: districtSlug }), { reset: false });
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Escape' && !(e.target instanceof HTMLInputElement)) selectDistrict(null);
	}
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>
<svelte:window {onkeydown} />

<div class="app" class:with-panel={!!selected}>
	<header class="toolbar">
		<h1>Victorian State Election 2022 <span>Districts &amp; suburbs</span></h1>
		<Search index={election.index} onselectdistrict={selectDistrict} onselectsuburb={selectSuburb} />
		<div class="controls">
			<button onclick={() => map?.zoomToMelbourne()}>Metro Melbourne</button>
			<button onclick={() => (selected ? selectDistrict(null) : map?.resetZoom())}>Whole state</button>
			<label class="select">
				Colour by
				<select bind:value={colorMode}>
					<option value="district">District result</option>
					<option value="suburb">Suburb (election-day booths)</option>
					<option value="none">Nothing</option>
				</select>
			</label>
			<label><input type="checkbox" bind:checked={showRail} /> Train lines</label>
			<label><input type="checkbox" bind:checked={showBooths} /> Booths</label>
			<label><input type="checkbox" bind:checked={showAllSuburbs} disabled={colorMode === 'suburb'} /> All suburbs</label>
		</div>
	</header>

	<main class="map-area">
		<ElectionMap
			bind:this={map}
			data={election}
			{selectedSlug}
			{highlightSuburb}
			{showAllSuburbs}
			{colorMode}
			{showRail}
			{showBooths}
			onselectdistrict={selectDistrict}
			onselectsuburb={selectSuburb}
		/>
		{#if colorMode !== 'none'}
			<div class="legend-pos"><Legend results={election.results} mode={colorMode} {showRail} {showBooths} /></div>
		{/if}
		{#if !selected}
			<p class="hint">Click a district to see its suburbs and preference flows · scroll to zoom · drag to pan</p>
		{/if}
		<footer class="attribution">
			Boundaries: Vicmap Admin (DEECA) · Rail: Dept of Transport (current network) · Results: Victorian Electoral Commission · CC BY 4.0
		</footer>
	</main>

	{#if selected}
		<div class="panel-area">
			<DistrictPanel
				district={selected}
				data={election}
				result={election.results[selected.slug]}
				{highlightSuburb}
				onselectsuburb={(id) => (highlightSuburb = id)}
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
	}
	.app {
		display: grid;
		grid-template-rows: auto 1fr;
		grid-template-columns: 1fr;
		height: 100vh;
	}
	.app.with-panel {
		grid-template-columns: 1fr 400px;
	}
	.toolbar {
		grid-column: 1 / -1;
		display: flex;
		align-items: center;
		gap: 16px;
		flex-wrap: wrap;
		padding: 10px 16px;
		border-bottom: 1px solid var(--border);
		background: var(--surface);
		z-index: 10;
	}
	h1 {
		font-size: 16px;
		margin: 0;
		margin-right: auto;
	}
	h1 span {
		font-weight: 400;
		color: var(--ink-2);
		margin-left: 6px;
	}
	.controls {
		display: flex;
		align-items: center;
		gap: 10px;
		font-size: 13px;
	}
	.controls button {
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
	.controls select {
		margin-left: 4px;
		padding: 5px 6px;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--surface);
		color: var(--ink);
		font-size: 13px;
	}
	.controls label {
		display: flex;
		align-items: center;
		gap: 4px;
		cursor: pointer;
	}
	.map-area {
		position: relative;
		min-height: 0;
		min-width: 0;
	}
	.panel-area {
		min-height: 0;
	}
	.legend-pos {
		position: absolute;
		left: 12px;
		bottom: 30px;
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
	@media (max-width: 860px) {
		.app.with-panel {
			grid-template-columns: 1fr;
			grid-template-rows: auto 55vh 1fr;
		}
	}
</style>
