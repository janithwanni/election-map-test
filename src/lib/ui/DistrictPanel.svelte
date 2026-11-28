<script lang="ts">
	import type { DistrictResult, ElectionData, IndexEntry, YearData } from '#lib/data/types.ts';
	import type { ResultsView } from '#lib/map/ElectionMap.svelte';
	import { fmt, partyColor, PARTY_LABELS, signed, winnerOf, type CompareMetric } from '#lib/data/parties.ts';
	import {
		boothFormal,
		boothPairDiffers,
		byParty,
		districtBoothTotal,
		leadOf,
		partySwings,
		pieceKey,
		type Share
	} from '#lib/data/booths.ts';
	import PreferenceFlow from './PreferenceFlow.svelte';
	import PartySwing from './PartySwing.svelte';
	import SuburbResults from './SuburbResults.svelte';
	import BoothResults from './BoothResults.svelte';

	type Props = {
		district: IndexEntry;
		data: ElectionData;
		result: DistrictResult | undefined;
		view: ResultsView;
		compare?: { metric: CompareMetric; prev: YearData; max?: number } | null;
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
		compare = null,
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

	const live = $derived(result?.live);
	const provisional = $derived(result?.source === 'provisional');

	// ---- Compare: the same district in the earlier election --------------------------
	const prevResult = $derived(compare?.prev.results[district.slug]);
	const swings = $derived(
		compare && result && prevResult
			? partySwings(byParty(prevResult.rounds[0].totals, prevResult), byParty(result.rounds[0].totals, result))
			: []
	);

	// ---- Suburbs view: election-day booth totals for each suburb piece in this district --
	// Each row leads on 2CP where every booth has a 2CP count, otherwise on first preferences
	const suburbRows = $derived(
		main
			.map((s) => ({ s, piece: data.pieceResults.get(pieceKey(district.slug, s.id)) }))
			.filter((r) => r.piece)
			.map((r) => ({ ...r, lead: leadOf(r.piece!.tcp, r.piece!.fp, r.piece!.tcpComplete) }))
			.filter((r) => r.lead)
	);
	const boothVotes = $derived(districtBoothTotal(data.booths, district.slug));
	const mappedVotes = $derived(suburbRows.reduce((a, r) => a + (r.piece!.fpFormal || r.piece!.formal), 0));

	// ---- Booths view: every booth that reported for this district ----------------------
	const boothRows = $derived(
		data.booths
			.map((b, i) => ({ b, i, r: b.results.find((x) => x.slug === district.slug) }))
			.filter((x) => x.r)
			.map((x) => ({ ...x, lead: leadOf(x.r!.tcp, x.r!.fp) }))
			.filter((x) => x.lead)
	);
	const pairDiffers = $derived(!!result && boothRows.some((x) => boothPairDiffers(result, x.r!.tcp)));
	const anyFpOnly = $derived(
		(view === 'suburbs' ? suburbRows : boothRows).some((x) => x.lead?.kind === 'fp')
	);

	let sortBy = $state<'name' | 'lead'>('lead');
	const leaderShare = (lead: { shares: Share[] } | null) =>
		lead?.shares.find((x) => x.id === (result?.tcp[0]?.id ?? result?.winner))?.pct ?? 0;
	const sortedSuburbs = $derived(
		[...suburbRows].sort((a, b) =>
			sortBy === 'name' ? a.s.name.localeCompare(b.s.name) : leaderShare(b.lead) - leaderShare(a.lead)
		)
	);
	const sortedBooths = $derived(
		[...boothRows].sort((a, b) =>
			sortBy === 'name' ? a.b.name.localeCompare(b.b.name) : leaderShare(b.lead) - leaderShare(a.lead)
		)
	);
	// Order the bar segments as in the district's final 2CP (winner on the left)
	const ordered = (shares: { id: string; pct: number }[]) =>
		[...shares].sort(
			(x, y) => (result?.tcp.findIndex((t) => t.id === x.id) ?? 0) - (result?.tcp.findIndex((t) => t.id === y.id) ?? 0)
		);
</script>

{#snippet tcpBar(lead: { kind: 'tcp' | 'fp'; shares: Share[] }, label: string)}
	{#if lead.kind === 'tcp'}
		<span class="bar" role="img" aria-label="{label}: {lead.shares.map((x) => `${byId.get(x.id)?.partyCode} ${x.pct.toFixed(1)}%`).join(', ')}">
			{#each ordered(lead.shares) as sh (sh.id)}
				<span style:width="{sh.pct}%" style:background={partyColor(byId.get(sh.id)?.partyCode ?? 'OTH')}></span>
			{/each}
			<i class="majority"></i>
		</span>
		<span class="num">{byId.get(lead.shares[0].id)?.partyCode} {lead.shares[0].pct.toFixed(0)}%</span>
	{:else}
		<!-- First preferences only (no 2CP count yet): stacked bar of every candidate -->
		<span class="bar fp-only" role="img" aria-label="{label}, first preferences: {lead.shares.slice(0, 3).map((x) => `${byId.get(x.id)?.partyCode} ${x.pct.toFixed(1)}%`).join(', ')}">
			{#each lead.shares.filter((x) => x.pct >= 1) as sh (sh.id)}
				<span style:width="{sh.pct}%" style:background={partyColor(byId.get(sh.id)?.partyCode ?? 'OTH')}></span>
			{/each}
		</span>
		<span class="num" title="First preferences (no 2CP count yet)">{byId.get(lead.shares[0].id)?.partyCode} {lead.shares[0].pct.toFixed(0)}%*</span>
	{/if}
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
			{#if anyFpOnly}* First preferences: VEC hasn't published a 2CP count for these booths yet.{/if}
		</p>
	{/if}
{/snippet}

{#snippet liveStatus()}
	{#if live}
		<p class="status" class:declared={live.declared}>
			<b>{live.declared ? 'Declared' : 'Provisional count'}</b>
			{#if live.turnoutPct != null}· {live.turnoutPct}% of enrolment counted{/if}
			{#if live.updated}<span class="muted"> · VEC update {live.updated.replace(/^\w+, /, '')}</span>{/if}
		</p>
	{/if}
{/snippet}

{#snippet compareSection()}
	{#if compare && result && prevResult}
		{@const before = winnerOf(prevResult)}
		{@const after = winnerOf(result)}
		{@const changed = before && after && before.partyCode !== after.partyCode}
		<section class="compare">
			<h3>{compare.prev.year} → {data.year}</h3>
			<div class="holders">
				<div>
					<span class="muted small">{compare.prev.year} elected</span>
					<span><span class="swatch" style:background={partyColor(before?.partyCode ?? 'OTH')}></span>
						<b>{before?.name}</b> <span class="muted">{before?.partyCode}</span></span>
					<span class="muted small">{prevResult.tcp[0]?.pct.toFixed(1)}% 2CP v {prevResult.candidates.find((c) => c.id === prevResult.tcp[1]?.id)?.partyCode}</span>
				</div>
				<span class="arrow" aria-hidden="true">→</span>
				<div>
					<span class="muted small">{data.year} {live && !live.declared ? 'leading' : 'elected'}</span>
					<span><span class="swatch" style:background={partyColor(after?.partyCode ?? 'OTH')}></span>
						<b>{after?.name}</b> <span class="muted">{after?.partyCode}</span></span>
					<span class="muted small">
						{#if result.tcp.length === 2}
							{result.tcp[0].pct.toFixed(1)}% 2CP v {byId.get(result.tcp[1].id)?.partyCode}
						{:else}
							no 2CP count yet
						{/if}
					</span>
				</div>
			</div>
			<p class="verdict" class:changed>
				{#if changed}
					<b>{PARTY_LABELS[after!.partyCode]} {live && !live.declared ? 'ahead' : 'gain'}</b> from {PARTY_LABELS[before!.partyCode]}
				{:else}
					{PARTY_LABELS[after?.partyCode ?? 'OTH']} {live && !live.declared ? 'ahead' : 'retain'}
				{/if}
				{#if result.tcp.length === 2 && prevResult.tcp.length === 2}
					{@const samePair =
						result.tcp.map((t) => byId.get(t.id)?.partyCode).sort().join() ===
						prevResult.tcp.map((t) => prevResult.candidates.find((c) => c.id === t.id)?.partyCode).sort().join()}
					{#if samePair}
						{@const code = byId.get(result.tcp[0].id)?.partyCode}
						{@const prevPct = prevResult.tcp.find((t) => prevResult.candidates.find((c) => c.id === t.id)?.partyCode === code)?.pct ?? 0}
						· 2CP swing to {code} {signed(result.tcp[0].pct - prevPct)} pts
					{/if}
				{/if}
			</p>
			<h4>First preferences by party</h4>
			<PartySwing rows={swings} before={compare.prev.year} after={data.year} />
			{#if provisional}
				<p class="muted small">
					{data.year} figures are the votes counted so far; early-counted votes can lean differently from the final
					result.
				</p>
			{/if}
		</section>
	{/if}
{/snippet}

{#snippet districtResults()}
	{#if result && result.tcp.length < 2}
		<section>
			<h3>Two-candidate preferred</h3>
			<p class="muted small">
				VEC hasn't published a 2CP count for this district yet.
				{#if winnerOf(result)}Leading on first preferences: <b>{winnerOf(result)?.name}</b> ({winnerOf(result)?.party}).{/if}
			</p>
		</section>
	{/if}
	{#if result && result.tcp.length >= 2}
		{@const [a, b] = result.tcp}
		{@const ca = byId.get(a.id)!}
		{@const cb = byId.get(b.id)!}
		<section>
			<h3>{view === 'districts' ? 'Two-candidate preferred' : 'District result · two-candidate preferred'}{provisional ? ' (counted so far)' : ''}</h3>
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
				{live && !live.declared ? 'Leading' : 'Elected'}: <b>{byId.get(result.winner)?.name}</b> ({byId.get(result.winner)?.party}) ·
				margin {(a.pct - 50).toFixed(1)} pts · {fmt.format(provisional ? a.votes + b.votes : result.formal)}
				{provisional ? '2CP votes counted' : 'formal votes'}{#if result.enrolment}
					{' '}· enrolment {fmt.format(result.enrolment)}{/if}
			</p>
		</section>
	{/if}
	{#if result}

		<section>
			<h3>First preferences{provisional ? ` · ${fmt.format(result.formal)} counted` : ''}</h3>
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
			{#if result.rounds.length > 1}
				<PreferenceFlow {result} />
			{:else}
				<h3>Distribution of preferences</h3>
				<p class="muted small">
					VEC publishes the full distribution of preferences after counting finishes. Until then the 2CP above is
					VEC's indicative count.
				</p>
			{/if}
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
	{@render liveStatus()}
	{#if !result}
		<p class="muted small">No {data.year} results for this district yet.</p>
	{/if}

	{#if view === 'districts'}
		<!-- District view: the full district result (and, comparing, what changed) -->
		{@render compareSection()}
		{@render districtResults()}
	{:else if view === 'suburbs'}
		{#if highlightSuburb}
			<SuburbResults {data} {compare} suburbId={highlightSuburb} onclear={() => onselectsuburb(null)} />
		{/if}
		{#if result}
			<section>
				<div class="row-head">
					<h3>Results by suburb</h3>
					{@render sortToggle()}
				</div>
				{#if suburbRows.length}
					<ul class="rows">
						{#each sortedSuburbs as { s, piece, lead } (s.id)}
							<li>
								<button class="sname" class:active={s.id === highlightSuburb} onclick={() => onselectsuburb(s.id)}>{s.name}</button>
								{@render tcpBar(lead!, s.name)}
								<span class="num muted" title="{piece!.booths.length} booth(s)">{fmt.format(lead!.kind === 'fp' ? piece!.fpFormal : piece!.formal)}</span>
							</li>
						{/each}
					</ul>
					<p class="muted small">
						{anyFpOnly ? 'Leader at the booths inside each suburb' : '2CP at booths inside each suburb'}{#if result.tcp[0] && !anyFpOnly}{' '}(left
							= {byId.get(result.tcp[0].id)?.partyCode}){/if}. Suburbs listed cover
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
		{#if selectedBooth != null && data.booths[selectedBooth]}
			<BoothResults {data} {compare} boothIndex={selectedBooth} onclear={() => onselectbooth(null)} />
		{/if}
		{#if result}
			<section>
				<div class="row-head">
					<h3>Booths <span class="muted">({boothRows.length})</span></h3>
					{@render sortToggle()}
				</div>
				{#if provisional && !boothRows.length}
					<p class="muted small">No booths have reported for this district yet.</p>
				{/if}
				<ul class="rows">
					{#each sortedBooths as { b, i, r, lead } (i)}
						<li>
							<button class="sname" class:active={i === selectedBooth} title={b.venue} onclick={() => onselectbooth(i)}>{b.name}</button>
							{@render tcpBar(lead!, b.name)}
							<span class="num muted">{fmt.format(boothFormal(r!))}</span>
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
		white-space: nowrap;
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
		grid-template-columns: 104px 1fr 66px 44px;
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
	h4 {
		margin: 12px 0 6px;
		font-size: 13px;
	}
	.status {
		margin: 8px 0 0;
		padding: 6px 10px;
		border-radius: 6px;
		background: var(--track);
		font-size: 12px;
	}
	.status b {
		color: #b3192d;
	}
	.status.declared b {
		color: var(--ink);
	}
	.holders {
		display: grid;
		grid-template-columns: 1fr auto 1fr;
		gap: 8px;
		align-items: center;
		font-size: 13px;
	}
	.holders > div {
		display: grid;
		gap: 2px;
		min-width: 0;
	}
	.holders b {
		white-space: nowrap;
	}
	.arrow {
		color: var(--ink-2);
		font-size: 18px;
	}
	.holders .swatch {
		display: inline-block;
		vertical-align: -1px;
		margin-right: 4px;
	}
	.verdict {
		margin-top: 10px;
		font-size: 13px;
	}
	.verdict.changed b {
		color: var(--ink);
		background: #ffd54a;
		padding: 0 4px;
		border-radius: 3px;
		color: #222;
	}
	.bar.fp-only span {
		border-radius: 0;
	}
	.bar.fp-only {
		gap: 1px;
	}
</style>
