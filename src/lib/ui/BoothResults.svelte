<script lang="ts">
	import type { ElectionData, YearData } from '#lib/data/types.ts';
	import { fmt, partyColor, type CompareMetric } from '#lib/data/parties.ts';
	import { boothFormal, boothPairDiffers, byParty, matchBooth, partySwings, tcpShares } from '#lib/data/booths.ts';
	import PartySwing from './PartySwing.svelte';

	type Props = {
		data: ElectionData;
		boothIndex: number;
		compare?: { metric: CompareMetric; prev: YearData; max?: number } | null;
		onclear: () => void;
	};
	let { data, boothIndex, compare = null, onclear }: Props = $props();

	const booth = $derived(data.booths[boothIndex]);
</script>

<section class="booth">
	<header>
		<h3>{booth.name} <span class="muted">· booth</span></h3>
		<button class="link" onclick={onclear}>Clear</button>
	</header>
	<p class="muted small">
		{booth.venue}{booth.suburb_name ? `, ${booth.suburb_name}` : ''} · election-day votes only
		{#if booth.approx}<br />Shown at the centre of {booth.suburb_name ?? 'its suburb'}: exact location not known.{/if}
	</p>

	{#each booth.results as r (r.slug)}
		{@const result = data.results[r.slug]}
		{@const shares = tcpShares(r.tcp)}
		{@const byId = new Map(result.candidates.map((c) => [c.id, c]))}
		{@const formal = boothFormal(r)}
		<div class="part">
			{#if booth.results.length > 1}
				<div class="part-head"><b>{data.indexBySlug.get(r.slug)?.name} District</b></div>
			{/if}
			{#if !shares.length}
				<p class="muted small">No 2CP count for this booth yet.</p>
			{:else}
			<div class="tcp-bar" role="img" aria-label="Two-candidate preferred at {booth.name}">
				{#each shares as sh (sh.id)}
					{@const c = byId.get(sh.id)}
					<span style:width="{sh.pct}%" style:background={partyColor(c?.partyCode ?? 'OTH')}>
						<em>{c?.partyCode} {sh.pct.toFixed(1)}%</em>
					</span>
				{/each}
				<i class="majority"></i>
			</div>
			<div class="muted small">
				{shares.map((sh) => `${byId.get(sh.id)?.name} ${fmt.format(sh.votes)}`).join(' · ')}
				{#if boothPairDiffers(result, r.tcp)}<br />Booth count used a different pair from the final distribution.{/if}
			</div>
			{/if}

			{#if compare && r.fp}
				{@const prev = matchBooth(booth, r.slug, compare.prev.booths)}
				{#if prev?.result.fp}
					<h4>First preferences by party <span class="muted">· v {compare.prev.year} at {prev.booth.name}</span></h4>
					<PartySwing
						rows={partySwings(byParty(prev.result.fp, compare.prev.results[r.slug]), byParty(r.fp, result))}
						before={compare.prev.year}
						after={data.year}
					/>
				{:else}
					<p class="muted small">No matching {compare.prev.year} voting centre to compare with.</p>
				{/if}
			{/if}
			{#if r.fp}
				{@const fpTotal = Object.values(r.fp).reduce((a, b) => a + b, 0)}
				<h4>First preferences</h4>
				<ul class="fp">
					{#each Object.entries(r.fp).sort((a, b) => b[1] - a[1]) as [id, v] (id)}
						{@const c = byId.get(id)}
						<li>
							<span class="swatch" style:background={partyColor(c?.partyCode ?? 'OTH')}></span>
							<span class="name">{c?.name} <span class="muted">{c?.partyCode}</span></span>
							<span class="num">{((v / fpTotal) * 100).toFixed(1)}%</span>
							<span class="mini"><span style:width="{(v / fpTotal) * 100}%" style:background={partyColor(c?.partyCode ?? 'OTH')}></span></span>
						</li>
					{/each}
				</ul>
			{/if}
			<p class="muted small">
				{fmt.format(formal)} formal · {fmt.format(r.informal)} informal ({((r.informal / r.total) * 100).toFixed(1)}%)
			</p>
		</div>
	{/each}
</section>

<style>
	.booth {
		padding: 14px 0;
		border-bottom: 1px solid var(--border);
	}
	header {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
	}
	h3 {
		margin: 0 0 4px;
		font-size: 15px;
	}
	h4 {
		margin: 10px 0 6px;
		font-size: 13px;
	}
	.muted {
		color: var(--ink-2);
		font-weight: 400;
	}
	.small {
		font-size: 12px;
		margin: 4px 0;
	}
	.link {
		background: none;
		border: none;
		color: var(--accent);
		cursor: pointer;
		font-size: 12px;
		padding: 6px 0;
	}
	.part {
		margin-top: 8px;
	}
	.part-head {
		font-size: 13px;
		margin-bottom: 4px;
	}
	.tcp-bar {
		position: relative;
		display: flex;
		gap: 2px;
		height: 24px;
	}
	.tcp-bar span {
		display: flex;
		align-items: center;
		overflow: hidden;
	}
	.tcp-bar span:first-child {
		border-radius: 4px 0 0 4px;
	}
	.tcp-bar span:last-child {
		border-radius: 0 4px 4px 0;
		justify-content: flex-end;
	}
	.tcp-bar em {
		font-style: normal;
		font-size: 12px;
		font-weight: 600;
		color: #fff;
		padding: 0 6px;
		white-space: nowrap;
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
		grid-template-columns: 10px 1fr 44px 64px;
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
	}
</style>
