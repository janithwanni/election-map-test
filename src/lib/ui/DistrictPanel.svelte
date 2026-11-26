<script lang="ts">
	import type { DistrictResult, IndexEntry } from '#lib/data/types.ts';
	import { fmt, partyColor } from '#lib/data/parties.ts';
	import PreferenceFlow from './PreferenceFlow.svelte';

	type Props = {
		district: IndexEntry;
		result: DistrictResult | undefined;
		highlightSuburb: string | null;
		onselectsuburb: (id: string | null) => void;
		onclose: () => void;
	};
	let { district, result, highlightSuburb, onselectsuburb, onclose }: Props = $props();

	const MINOR = 0.02; // suburbs with <2% of their area here are boundary slivers, listed separately

	const main = $derived(district.suburbs.filter((s) => s.share >= MINOR));
	const minor = $derived(district.suburbs.filter((s) => s.share < MINOR));
	const byId = $derived(new Map(result?.candidates.map((c) => [c.id, c]) ?? []));
	const firstPrefs = $derived(
		result
			? result.candidates
					.map((c) => ({ c, votes: result.rounds[0].totals[c.id] ?? 0 }))
					.sort((a, b) => b.votes - a.votes)
			: []
	);
	const firstTotal = $derived(firstPrefs.reduce((a, b) => a + b.votes, 0));
</script>

<aside class="panel">
	<header>
		<div>
			<h2>{district.name}</h2>
			<p class="muted">{district.region} Region</p>
		</div>
		<button class="close" onclick={onclose} aria-label="Close district panel">×</button>
	</header>

	{#if result}
		{@const [a, b] = result.tcp}
		{@const ca = byId.get(a.id)!}
		{@const cb = byId.get(b.id)!}
		<section>
			<h3>Two-candidate preferred</h3>
			<div class="tcp-names">
				<span><b>{ca.name}</b> <span class="muted">{ca.partyCode}</span></span>
				<span class="right"><b>{cb.name}</b> <span class="muted">{cb.partyCode}</span></span>
			</div>
			<div class="tcp-bar" role="img" aria-label="{ca.name} {a.pct}%, {cb.name} {b.pct}%">
				<span style:width="{a.pct}%" style:background={partyColor(ca.partyCode)}><em>{a.pct.toFixed(1)}%</em></span>
				<span style:width="{b.pct}%" style:background={partyColor(cb.partyCode)}><em>{b.pct.toFixed(1)}%</em></span>
				<i class="majority"></i>
			</div>
			<div class="tcp-names muted small">
				<span>{fmt.format(a.votes)} votes</span>
				<span class="right">{fmt.format(b.votes)} votes</span>
			</div>
			<p class="muted small">
				Elected: <b>{byId.get(result.winner)?.name}</b> ({byId.get(result.winner)?.party}) ·
				margin {(a.pct - 50).toFixed(1)} pts · {fmt.format(result.formal)} formal votes{#if result.enrolment}
					· enrolment {fmt.format(result.enrolment)}{/if}
			</p>
		</section>

		<section>
			<h3>First preferences</h3>
			<ul class="fp">
				{#each firstPrefs as { c, votes } (c.id)}
					<li>
						<span class="swatch" style:background={partyColor(c.partyCode)}></span>
						<span class="name" title={c.party}>{c.name} <span class="muted">{c.partyCode}</span></span>
						<span class="num">{((votes / firstTotal) * 100).toFixed(1)}%</span>
						<span class="mini"><span style:width="{(votes / firstTotal) * 100}%" style:background={partyColor(c.partyCode)}></span></span>
					</li>
				{/each}
			</ul>
		</section>

		<section>
			<PreferenceFlow {result} />
		</section>
	{/if}

	<section>
		<h3>Suburbs in this district <span class="muted">({main.length})</span></h3>
		<ul class="suburbs">
			{#each main as s (s.id)}
				<li>
					<button class:active={s.id === highlightSuburb} onclick={() => onselectsuburb(s.id === highlightSuburb ? null : s.id)}>
						{s.name}
						{#if s.share < 0.98}<span class="muted">{Math.round(s.share * 100)}%</span>{/if}
					</button>
				</li>
			{/each}
		</ul>
		<p class="muted small">A percentage means the suburb is split between districts: it shows the share of the suburb's area that falls in this one.</p>
		{#if minor.length}
			<details>
				<summary class="muted small">{minor.length} suburbs touch this district by less than 2% of their area</summary>
				<p class="small">{minor.map((s) => s.name).join(', ')}</p>
			</details>
		{/if}
	</section>
</aside>

<style>
	.panel {
		height: 100%;
		overflow-y: auto;
		padding: 16px 18px 32px;
		background: var(--surface);
		border-left: 1px solid var(--border);
		box-sizing: border-box;
	}
	header {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
	}
	h2 {
		margin: 0;
		font-size: 22px;
	}
	h3 {
		margin: 0 0 8px;
		font-size: 14px;
	}
	section {
		padding: 14px 0;
		border-bottom: 1px solid var(--border);
	}
	section:last-child {
		border-bottom: none;
	}
	p {
		margin: 4px 0 0;
	}
	.muted {
		color: var(--ink-2);
	}
	.small {
		font-size: 12px;
	}
	.close {
		font-size: 24px;
		line-height: 1;
		background: none;
		border: none;
		cursor: pointer;
		color: var(--ink-2);
	}
	.tcp-names {
		display: flex;
		justify-content: space-between;
		font-size: 13px;
		gap: 8px;
	}
	.right {
		text-align: right;
	}
	.tcp-bar {
		position: relative;
		display: flex;
		gap: 2px;
		height: 28px;
		margin: 4px 0;
	}
	.tcp-bar span {
		display: flex;
		align-items: center;
		overflow: hidden;
	}
	.tcp-bar span:first-child {
		border-radius: 4px 0 0 4px;
	}
	.tcp-bar span:nth-child(2) {
		border-radius: 0 4px 4px 0;
		justify-content: flex-end;
	}
	.tcp-bar em {
		font-style: normal;
		color: #fff;
		font-weight: 600;
		font-size: 13px;
		padding: 0 8px;
	}
	.majority {
		position: absolute;
		left: 50%;
		top: -3px;
		bottom: -3px;
		border-left: 1.5px dashed var(--ink);
		opacity: 0.6;
	}
	.fp {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 4px;
	}
	.fp li {
		display: grid;
		grid-template-columns: 10px 1fr 44px 70px;
		align-items: center;
		gap: 8px;
		font-size: 12px;
	}
	.swatch {
		width: 10px;
		height: 10px;
		border-radius: 2px;
	}
	.name {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.num {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	.mini {
		height: 6px;
		background: var(--track);
		border-radius: 3px;
		overflow: hidden;
	}
	.mini span {
		display: block;
		height: 100%;
		border-radius: 0 3px 3px 0;
	}
	.suburbs {
		list-style: none;
		padding: 0;
		margin: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	.suburbs button {
		border: 1px solid var(--border);
		background: var(--surface);
		color: var(--ink);
		border-radius: 999px;
		padding: 3px 9px;
		font-size: 12px;
		cursor: pointer;
	}
	.suburbs button:hover {
		border-color: var(--ink-2);
	}
	.suburbs button.active {
		background: #ffd54a;
		border-color: #8a6d00;
		color: #222;
	}
	details {
		margin-top: 8px;
	}
</style>
