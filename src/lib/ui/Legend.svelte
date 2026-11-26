<script lang="ts">
	import type { DistrictResult, PartyCode } from '#lib/data/types.ts';
	import { PARTY_COLORS, PARTY_LABELS, winnerOf } from '#lib/data/parties.ts';
	import { interpolateRgb } from 'd3-interpolate';

	type Props = {
		results: Record<string, DistrictResult>;
		mode: 'district' | 'suburb';
		showRail: boolean;
		showBooths: boolean;
	};
	let { results, mode, showRail, showBooths }: Props = $props();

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
		mode === 'district' ? seats.map(([c]) => c) : ['ALP', 'LIB', 'NAT', 'GRN', 'IND']
	);
	const ramp = (code: PartyCode) =>
		`linear-gradient(90deg, ${interpolateRgb('#eef0f2', PARTY_COLORS[code])(0.25)}, ${PARTY_COLORS[code]})`;
</script>

<div class="legend">
	<div class="title">{mode === 'district' ? 'Seats won · 2022' : 'Suburb lead · election-day booths'}</div>
	<ul>
		{#each parties as code (code)}
			<li>
				<span class="ramp" style:background={ramp(code)}></span>
				<span>{PARTY_LABELS[code]} <span class="muted">{code}</span></span>
				{#if mode === 'district'}<b>{seats.find(([c]) => c === code)?.[1]}</b>{/if}
			</li>
		{/each}
		{#if mode === 'suburb'}
			<li>
				<span class="ramp" style:background="var(--no-data)"></span>
				<span class="muted">No booth in this suburb piece</span>
			</li>
		{/if}
	</ul>
	<div class="scale muted"><span>50%</span><span>2CP share of leader</span><span>75%+</span></div>
	{#if mode === 'suburb'}
		<p class="note muted">
			Adds up election-day votes at the booths inside each suburb (split by district). Early and postal
			votes can't be placed on the map, so they're left out — that's about half of all votes.
		</p>
	{/if}
	{#if showRail || showBooths}
		<ul class="symbols">
			{#if showRail}
				<li>
					<svg width="54" height="10" aria-hidden="true"><line x1="2" y1="5" x2="52" y2="5" class="metro" /></svg>
					<span>Metro line · station</span>
				</li>
				<li>
					<svg width="54" height="10" aria-hidden="true"><line x1="2" y1="5" x2="52" y2="5" class="regional" /></svg>
					<span>V/Line</span>
				</li>
			{/if}
			{#if showBooths}
				<li>
					<svg width="54" height="10" aria-hidden="true"
						><rect x="23" y="1" width="7" height="7" transform="rotate(45 26.5 4.5)" class="booth" /></svg
					>
					<span>Booth, coloured by leader (zoom in)</span>
				</li>
			{/if}
		</ul>
	{/if}
</div>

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
	}
	.title {
		font-weight: 600;
		margin-bottom: 6px;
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
		stroke: var(--surface);
	}
	.muted {
		color: var(--ink-2);
	}
</style>
