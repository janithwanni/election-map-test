<script lang="ts">
	import type { DistrictResult, ElectionData, IndexEntry } from '#lib/data/types.ts';
	import type { ResultsView } from '#lib/map/ElectionMap.svelte';
	import { fmt, partyColor } from '#lib/data/parties.ts';
	import { boothPairDiffers, districtBoothTotal, pieceKey, tcpShares } from '#lib/data/booths.ts';
	import PreferenceFlow from './PreferenceFlow.svelte';
	import SuburbResults from './SuburbResults.svelte';
	import BoothResults from './BoothResults.svelte';

	type Props = {
		district: IndexEntry;
		data: ElectionData;
		result: DistrictResult | undefined;
		view: ResultsView;
		highlightSuburb: string | null;
		selectedBooth: number | null;
		onselectsuburb: (id: string | null) => void;
		onselectbooth: (index: number | null) => void;
		onclose: () => void;
	};
	let {
		district,
		data,
		result,
		view,
		highlightSuburb,
		selectedBooth,
		onselectsuburb,
		onselectbooth,
		onclose
	}: Props = $props();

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

	// Bring the suburb/booth card (top of the panel) into view whenever one is picked
	let panelEl = $state<HTMLElement>();
	$effect(() => {
		if ((highlightSuburb || selectedBooth != null) && panelEl) panelEl.scrollTo({ top: 0, behavior: 'smooth' });
	});

	// ---- Suburbs view: election-day booth totals for each suburb piece in this district --
	const suburbRows = $derived(
		main
			.map((s) => ({ s, piece: data.pieceResults.get(pieceKey(district.slug, s.id)) }))
			.filter((r) => r.piece)
			.map((r) => ({ ...r, shares: tcpShares(r.piece!.tcp) }))
	);
	const boothVotes = $derived(districtBoothTotal(data.booths, district.slug));
	const mappedVotes = $derived(suburbRows.reduce((a, r) => a + r.piece!.formal, 0));

	// ---- Booths view: every booth that reported for this district ----------------------
	const boothRows = $derived(
		data.booths
			.map((b, i) => ({ b, i, r: b.results.find((x) => x.slug === district.slug) }))
			.filter((x) => x.r)
			.map((x) => ({ ...x, shares: tcpShares(x.r!.tcp) }))
	);
	const pairDiffers = $derived(!!result && boothRows.length > 0 && boothPairDiffers(result, boothRows[0].r!.tcp));

	let sortBy = $state<'name' | 'lead'>('lead');
	const leaderShare = (shares: { id: string; pct: number }[]) =>
		shares.find((x) => x.id === result?.tcp[0].id)?.pct ?? 0;
	const sortedSuburbs = $derived(
		[...suburbRows].sort((a, b) =>
			sortBy === 'name' ? a.s.name.localeCompare(b.s.name) : leaderShare(b.shares) - leaderShare(a.shares)
		)
	);
	const sortedBooths = $derived(
		[...boothRows].sort((a, b) =>
			sortBy === 'name' ? a.b.name.localeCompare(b.b.name) : leaderShare(b.shares) - leaderShare(a.shares)
		)
	);
	// Order the bar segments as in the district's final 2CP (winner on the left)
	const ordered = (shares: { id: string; pct: number }[]) =>
		[...shares].sort(
			(x, y) => (result?.tcp.findIndex((t) => t.id === x.id) ?? 0) - (result?.tcp.findIndex((t) => t.id === y.id) ?? 0)
		);
</script>

{#snippet tcpBar(shares: { id: string; pct: number }[], label: string)}
	<span class="bar" role="img" aria-label="{label}: {shares.map((x) => `${byId.get(x.id)?.partyCode} ${x.pct.toFixed(1)}%`).join(', ')}">
		{#each ordered(shares) as sh (sh.id)}
			<span style:width="{sh.pct}%" style:background={partyColor(byId.get(sh.id)?.partyCode ?? 'OTH')}></span>
		{/each}
		<i class="majority"></i>
	</span>
	<span class="num">{byId.get(shares[0].id)?.partyCode} {shares[0].pct.toFixed(0)}%</span>
{/snippet}

{#snippet sortToggle()}
	<button class="link" onclick={() => (sortBy = sortBy === 'lead' ? 'name' : 'lead')}>
		Sort by {sortBy === 'lead' ? 'name' : 'result'}
	</button>
{/snippet}

{#snippet coverageNote()}
	{#if result}
		<p class="muted small">
			Election-day votes only: {fmt.format(boothVotes)} of {fmt.format(result.formal)} formal votes
			({Math.round((boothVotes / result.formal) * 100)}%). Early, postal and absent votes are reported only for the whole district.
			{#if pairDiffers}VEC's booth count used a different candidate pair from the final distribution here.{/if}
		</p>
	{/if}
{/snippet}

{#snippet districtResults()}
	{#if result}
		{@const [a, b] = result.tcp}
		{@const ca = byId.get(a.id)!}
		{@const cb = byId.get(b.id)!}
		<section>
			<h3>{view === 'districts' ? 'Two-candidate preferred' : 'District result · two-candidate preferred'}</h3>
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
{/snippet}

<aside class="panel" bind:this={panelEl}>
	<header>
		<div>
			<h2>{district.name}</h2>
			<p class="muted">{district.region} Region</p>
		</div>
		<button class="close" onclick={onclose} aria-label="Close district panel">×</button>
	</header>

	{#if view === 'districts'}
		<!-- District view: the full district result, as before -->
		{@render districtResults()}
	{:else if view === 'suburbs'}
		{#if highlightSuburb}
			<SuburbResults {data} suburbId={highlightSuburb} onclear={() => onselectsuburb(null)} />
		{/if}
		{#if result}
			<section>
				<div class="row-head">
					<h3>Results by suburb</h3>
					{@render sortToggle()}
				</div>
				{#if suburbRows.length}
					<ul class="rows">
						{#each sortedSuburbs as { s, piece, shares } (s.id)}
							<li>
								<button class="sname" class:active={s.id === highlightSuburb} onclick={() => onselectsuburb(s.id)}>{s.name}</button>
								{@render tcpBar(shares, s.name)}
								<span class="num muted" title="{piece!.booths.length} booth(s)">{fmt.format(piece!.formal)}</span>
							</li>
						{/each}
					</ul>
					<p class="muted small">
						2CP at booths inside each suburb (left = {byId.get(result.tcp[0].id)?.partyCode}). Suburbs listed cover
						{fmt.format(mappedVotes)} of the district's {fmt.format(boothVotes)} election-day votes.
					</p>
					{@render coverageNote()}
				{:else}
					<p class="muted small">No booth results could be placed in this district.</p>
				{/if}
			</section>
		{/if}
		{@render districtResults()}
	{:else}
		{#if selectedBooth != null}
			<BoothResults {data} boothIndex={selectedBooth} onclear={() => onselectbooth(null)} />
		{/if}
		{#if result}
			<section>
				<div class="row-head">
					<h3>Booths <span class="muted">({boothRows.length})</span></h3>
					{@render sortToggle()}
				</div>
				<ul class="rows">
					{#each sortedBooths as { b, i, r, shares } (i)}
						<li>
							<button class="sname" class:active={i === selectedBooth} title={b.venue} onclick={() => onselectbooth(i)}>{b.name}</button>
							{@render tcpBar(shares, b.name)}
							<span class="num muted">{fmt.format(Object.values(r!.tcp).reduce((x, y) => x + y, 0))}</span>
						</li>
					{/each}
				</ul>
				{@render coverageNote()}
			</section>
		{/if}
		{@render districtResults()}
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
	.row-head {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
	}
	.link {
		background: none;
		border: none;
		color: var(--accent);
		cursor: pointer;
		font-size: 12px;
		padding: 0;
	}
	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 3px;
	}
	.rows li {
		display: grid;
		grid-template-columns: 110px 1fr 58px 48px;
		gap: 8px;
		align-items: center;
		font-size: 12px;
	}
	.sname {
		background: none;
		border: none;
		padding: 0;
		text-align: left;
		color: var(--ink);
		cursor: pointer;
		font-size: 12px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.sname:hover,
	.sname.active {
		text-decoration: underline;
	}
	.bar {
		position: relative;
		display: flex;
		gap: 2px;
		height: 10px;
	}
	.bar span:first-child {
		border-radius: 3px 0 0 3px;
	}
	.bar span:last-child {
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
