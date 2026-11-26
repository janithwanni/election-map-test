<script lang="ts">
	import type { DistrictResult, PartyCode } from '#lib/data/types.ts';
	import type { ResultsView } from '#lib/map/ElectionMap.svelte';
	import { PARTY_COLORS, PARTY_LABELS, winnerOf } from '#lib/data/parties.ts';
	import { interpolateRgb } from 'd3-interpolate';

	type Props = {
		results: Record<string, DistrictResult>;
		view: ResultsView;
		showRail: boolean;
		/** Start collapsed behind a "Legend" button (mobile) */
		collapsible?: boolean;
	};
	let { results, view, showRail, collapsible = false }: Props = $props();

	let open = $state(false);
	const expanded = $derived(!collapsible || open);

	const seats = $derived.by(() => {
		const m = new Map<PartyCode, number>();
		for (const r of Object.values(results)) {
			const w = winnerOf(r);
			if (w) m.set(w.partyCode, (m.get(w.partyCode) ?? 0) + 1);
		}
		return [...m.entries()].sort((a, b) => b[1] - a[1]);
	});
	// Independents can lead individual booths/suburbs even where they didn't win the seat
	const parties = $derived<PartyCode[]>(
		view === 'districts' ? seats.map(([c]) => c) : ['ALP', 'LIB', 'NAT', 'GRN', 'IND']
	);
	const ramp = (code: PartyCode) =>
		`linear-gradient(90deg, ${interpolateRgb('#eef0f2', PARTY_COLORS[code])(0.25)}, ${PARTY_COLORS[code]})`;
	const TITLES: Record<ResultsView, string> = {
		districts: 'Seats won · 2022',
		suburbs: 'Suburb lead · election-day booths',
		booths: 'Booth lead · election day'
	};
</script>

{#if !expanded}
	<button class="legend-toggle" onclick={() => (open = true)} aria-expanded="false">Legend</button>
{:else}
	<div class="legend">
		<div class="title">
			<span>{TITLES[view]}</span>
			{#if collapsible}<button class="hide" onclick={() => (open = false)} aria-label="Hide legend">×</button>{/if}
		</div>
		<ul>
			{#each parties as code (code)}
				<li>
					<span class="ramp" style:background={ramp(code)}></span>
					<span>{PARTY_LABELS[code]} <span class="muted">{code}</span></span>
					{#if view === 'districts'}<b>{seats.find(([c]) => c === code)?.[1]}</b>{/if}
				</li>
			{/each}
			{#if view === 'suburbs'}
				<li>
					<span class="ramp" style:background="var(--no-data)"></span>
					<span class="muted">No booth in this suburb piece</span>
				</li>
			{/if}
		</ul>
		<div class="scale muted"><span>50%</span><span>2CP share of leader</span><span>75%+</span></div>
		{#if view === 'suburbs'}
			<p class="note muted">
				Adds up election-day votes at the booths inside each suburb (split by district). Early and postal votes
				can't be placed on the map, so they're left out — about half of all votes.
			</p>
		{:else if view === 'booths'}
			<p class="note muted">
				<svg width="26" height="12" aria-hidden="true">
					<rect x="2" y="3" width="6" height="6" transform="rotate(45 5 6)" class="booth" />
					<rect x="14" y="1" width="9" height="9" transform="rotate(45 18.5 5.5)" class="booth" />
				</svg>
				Each voting centre; bigger = more votes. Election-day votes only.
			</p>
		{/if}
		{#if showRail}
			<ul class="symbols">
				<li>
					<svg width="54" height="16" aria-hidden="true">
						<line x1="2" y1="8" x2="34" y2="8" class="metro" />
						<use href="#icon-metro" x="36" y="0" width="16" height="16" />
					</svg>
					<span>Metro line &amp; station</span>
				</li>
				<li>
					<svg width="54" height="16" aria-hidden="true">
						<line x1="2" y1="8" x2="34" y2="8" class="regional" />
						<use href="#icon-vline" x="36" y="0" width="16" height="16" />
					</svg>
					<span>V/Line line &amp; station</span>
				</li>
			</ul>
		{/if}
	</div>
{/if}

<style>
	.legend {
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: 8px;
		padding: 10px 12px;
		font-size: 12px;
		box-shadow: 0 2px 10px rgba(0, 0, 0, 0.08);
		width: 236px;
		box-sizing: border-box;
		max-height: 60dvh;
		overflow-y: auto;
	}
	.legend-toggle {
		padding: 8px 14px;
		min-height: 38px;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: var(--surface);
		color: var(--ink);
		font-size: 14px;
		font-weight: 600;
		box-shadow: 0 2px 10px rgba(0, 0, 0, 0.12);
		cursor: pointer;
	}
	.title {
		display: flex;
		justify-content: space-between;
		align-items: center;
		font-weight: 600;
		margin-bottom: 6px;
	}
	.hide {
		border: none;
		background: none;
		color: var(--ink-2);
		font-size: 20px;
		line-height: 1;
		padding: 0 4px;
		cursor: pointer;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 4px;
	}
	li {
		display: grid;
		grid-template-columns: 54px 1fr auto;
		gap: 8px;
		align-items: center;
	}
	.ramp {
		height: 10px;
		border-radius: 2px;
	}
	.scale {
		display: flex;
		justify-content: space-between;
		gap: 6px;
		margin-top: 6px;
		font-size: 10px;
	}
	.note {
		margin: 6px 0 0;
		font-size: 11px;
		line-height: 1.35;
	}
	.note svg {
		vertical-align: middle;
	}
	.symbols {
		margin-top: 8px;
		padding-top: 8px;
		border-top: 1px solid var(--border);
	}
	line.metro {
		stroke: var(--rail);
		stroke-width: 1.8;
	}
	line.regional {
		stroke: var(--rail);
		stroke-width: 1.4;
		stroke-dasharray: 5 3;
	}
	rect.booth {
		fill: var(--ink-2);
		stroke: var(--ink);
		stroke-width: 1;
	}
	.muted {
		color: var(--ink-2);
	}
</style>
