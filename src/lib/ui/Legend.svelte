<script lang="ts">
	import type { ElectionData, PartyCode, YearData } from '#lib/data/types.ts';
	import type { ResultsView } from '#lib/map/ElectionMap.svelte';
	import {
		PARTY_COLORS,
		PARTY_LABELS,
		SWING_NEUTRAL,
		swingAgainst,
		SWING_MAX,
		underCounted,
		winnerOf,
		type CompareMetric
	} from '#lib/data/parties.ts';
	import { interpolateRgb } from 'd3-interpolate';

	type Props = {
		data: ElectionData;
		view: ResultsView;
		showRail: boolean;
		compare?: { metric: CompareMetric; prev: YearData; max?: number } | null;
		/** Provisional seats under this % counted are drawn uncoloured (districts view) */
		minCounted?: number | null;
		/** Start collapsed behind a "Legend" button (mobile) */
		collapsible?: boolean;
	};
	let { data, view, showRail, compare = null, minCounted = null, collapsible = false }: Props = $props();

	let open = $state(false);
	const expanded = $derived(!collapsible || open);
	const results = $derived(data.results);
	const provisional = $derived(Object.values(results).some((r) => r.source === 'provisional'));
	const declared = $derived(Object.values(results).filter((r) => r.live?.declared).length);
	const hidden = $derived(
		view === 'districts' ? Object.values(results).filter((r) => underCounted(r, minCounted)).length : 0
	);

	const seats = $derived.by(() => {
		const m = new Map<PartyCode, number>();
		for (const r of Object.values(results)) {
			const w = winnerOf(r);
			if (w) m.set(w.partyCode, (m.get(w.partyCode) ?? 0) + 1);
		}
		return [...m.entries()].sort((a, b) => b[1] - a[1]);
	});
	// Seats changing hands: gains by the new holder's party, each with where they came from
	const changes = $derived.by(() => {
		if (!compare) return null;
		const gains = new Map<PartyCode, Map<PartyCode, number>>();
		let retained = 0;
		for (const [slug, r] of Object.entries(results)) {
			const a = winnerOf(r)?.partyCode;
			const b = winnerOf(compare.prev.results[slug])?.partyCode;
			if (!a || !b) continue;
			if (a === b) {
				retained++;
				continue;
			}
			const from = gains.get(a) ?? new Map<PartyCode, number>();
			from.set(b, (from.get(b) ?? 0) + 1);
			gains.set(a, from);
		}
		const rows = [...gains.entries()]
			.map(([code, from]) => ({
				code,
				n: [...from.values()].reduce((x, y) => x + y, 0),
				from: [...from.entries()].sort((x, y) => y[1] - x[1])
			}))
			.sort((x, y) => y.n - x.n);
		return { rows, retained };
	});
	// Independents can lead individual booths/suburbs even where they didn't win the seat
	const parties = $derived<PartyCode[]>(
		view === 'districts' ? seats.map(([c]) => c) : ['ALP', 'LIB', 'NAT', 'GRN', 'ONP', 'IND']
	);
	const ramp = (code: PartyCode) =>
		`linear-gradient(90deg, ${interpolateRgb('#eef0f2', PARTY_COLORS[code])(0.25)}, ${PARTY_COLORS[code]})`;
	// Retained seats are pale tints of their party (as drawn by changedFill)
	const retainedRamp = `linear-gradient(90deg, ${(['ALP', 'LIB', 'NAT', 'GRN'] as PartyCode[])
		.map((c) => interpolateRgb('#eef0f2', PARTY_COLORS[c])(0.22))
		.join(', ')})`;
	const swingRamp = (code: PartyCode) =>
		`linear-gradient(90deg, ${swingAgainst(code)}, ${SWING_NEUTRAL} 50%, ${PARTY_COLORS[code]})`;
	const title = $derived.by(() => {
		if (compare?.metric === 'changed')
			return `Seats ${provisional ? 'changing hands (leading)' : 'gained'} · ${compare.prev.year} → ${data.year}`;
		if (compare) return `Swing to ${PARTY_LABELS[compare.metric as PartyCode]} · ${compare.prev.year} → ${data.year}`;
		if (view === 'districts') return provisional ? `Leading · ${data.year} (provisional)` : `Seats won · ${data.year}`;
		if (view === 'suburbs') return `Suburb lead · election-day booths · ${data.year}`;
		return `Booth lead · election day · ${data.year}`;
	});
</script>

{#snippet hiddenRow()}
	{#if hidden}
		<li>
			<span class="ramp" style:background="var(--no-data)"></span>
			<span class="muted">Under {minCounted}% counted (not coloured)</span>
			<b>{hidden}</b>
		</li>
	{/if}
{/snippet}

{#if !expanded}
	<button class="legend-toggle" onclick={() => (open = true)} aria-expanded="false">Legend</button>
{:else}
	<div class="legend">
		<div class="title">
			<span>{title}</span>
			{#if collapsible}<button class="hide" onclick={() => (open = false)} aria-label="Hide legend">×</button>{/if}
		</div>
		{#if compare?.metric === 'changed' && changes}
			<ul>
				{#each changes.rows as row (row.code)}
					<li>
						<span class="ramp" style:background={PARTY_COLORS[row.code]}></span>
						<span>
							{PARTY_LABELS[row.code]}
							<span class="muted">· from {row.from.map(([c, n]) => `${c} ${n}`).join(', ')}</span>
						</span>
						<b>{row.n}</b>
					</li>
				{:else}
					<li><span></span><span class="muted">No seats changing hands</span></li>
				{/each}
				<li>
					<span class="ramp" style:background={retainedRamp}></span>
					<span class="muted">Same party as {compare.prev.year} (pale)</span>
					<b>{changes.retained}</b>
				</li>
				{@render hiddenRow()}
			</ul>
			{#if provisional}
				<p class="note muted">
					Based on who is leading the provisional count ({declared} of 88 seats declared). Seats can still change as
					postal and early votes are counted.
				</p>
			{/if}
		{:else if compare}
			{@const code = compare.metric as PartyCode}
			<span class="ramp wide" style:background={swingRamp(code)}></span>
			{@const max = compare.max ?? SWING_MAX}
			<div class="scale muted"><span>−{max} pts</span><span>no change</span><span>+{max} pts</span></div>
			<p class="note muted">
				Change in {PARTY_LABELS[code]}'s share of first preferences since {compare.prev.year}.
				{#if view === 'districts'}
					{data.year} figures are the votes counted so far.
				{:else if view === 'suburbs'}
					Election-day booths in each suburb, both years.
				{:else}
					Each {data.year} booth against the same voting centre in {compare.prev.year}; unmatched booths are grey.
				{/if}
			</p>
			<ul>
				<li>
					<span class="ramp" style:background="var(--no-data)"></span>
					<span class="muted">No result to compare</span>
				</li>
				{@render hiddenRow()}
			</ul>
		{:else}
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
				{@render hiddenRow()}
			</ul>
			<div class="scale muted"><span>50%</span><span>2CP share of leader</span><span>75%+</span></div>
			{#if provisional && view === 'districts'}
				<p class="note muted">
					{declared} of 88 seats declared. Others show who leads the 2CP counted so far (or first preferences where no
					2CP is in yet).
				</p>
			{:else if provisional}
				<p class="note muted">Booths without a 2CP count yet are shaded by their first-preference leader.</p>
			{/if}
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
	.ramp.wide {
		display: block;
		margin-top: 4px;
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
