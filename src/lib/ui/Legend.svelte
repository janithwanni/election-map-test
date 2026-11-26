<script lang="ts">
	import type { DistrictResult, PartyCode } from '#lib/data/types.ts';
	import { PARTY_COLORS, PARTY_LABELS, winnerOf } from '#lib/data/parties.ts';
	import { interpolateRgb } from 'd3-interpolate';

	let { results }: { results: Record<string, DistrictResult> } = $props();

	const seats = $derived.by(() => {
		const m = new Map<PartyCode, number>();
		for (const r of Object.values(results)) {
			const w = winnerOf(r);
			if (w) m.set(w.partyCode, (m.get(w.partyCode) ?? 0) + 1);
		}
		return [...m.entries()].sort((a, b) => b[1] - a[1]);
	});
</script>

<div class="legend">
	<div class="title">Seats won · 2022</div>
	<ul>
		{#each seats as [code, n] (code)}
			<li>
				<span class="ramp" style:background="linear-gradient(90deg, {interpolateRgb('#eef0f2', PARTY_COLORS[code])(0.25)}, {PARTY_COLORS[code]})"></span>
				<span>{PARTY_LABELS[code]} <span class="muted">{code}</span></span>
				<b>{n}</b>
			</li>
		{/each}
	</ul>
	<div class="scale muted"><span>50%</span><span>2CP share of winner</span><span>75%+</span></div>
</div>

<style>
	.legend {
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: 8px;
		padding: 10px 12px;
		font-size: 12px;
		box-shadow: 0 2px 10px rgba(0, 0, 0, 0.08);
		min-width: 200px;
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
	.muted {
		color: var(--ink-2);
	}
</style>
