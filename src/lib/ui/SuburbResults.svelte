<script lang="ts">
	import type { ElectionData, PartyCode, YearData } from '#lib/data/types.ts';
	import { fmt, partyColor, PARTY_LABELS, type CompareMetric } from '#lib/data/parties.ts';
	import { addParties, boothFormal, boothPairDiffers, byParty, leadOf, partySwings, pieceKey } from '#lib/data/booths.ts';
	import PartySwing from './PartySwing.svelte';

	type Props = {
		data: ElectionData;
		suburbId: string;
		compare?: { metric: CompareMetric; prev: YearData; max?: number } | null;
		onclear: () => void;
	};
	let { data, suburbId, compare = null, onclear }: Props = $props();

	// Every district this suburb falls in, with that piece's booth results (if any)
	const parts = $derived(
		data.index
			.flatMap((d) => d.suburbs.filter((s) => s.id === suburbId).map((s) => ({ d, share: s.share })))
			.filter(({ share }) => share >= 0.02)
			.sort((a, b) => b.share - a.share)
			.map(({ d, share }) => ({ d, share, piece: data.pieceResults.get(pieceKey(d.slug, suburbId)) }))
	);
	const name = $derived(parts[0]?.d.suburbs.find((s) => s.id === suburbId)?.name ?? 'Suburb');

	// First preferences by party summed across all the suburb's booths. Party is a fair common
	// denominator across districts, unlike candidates or 2CP pairs.
	const partyFp = $derived.by(() => {
		const m = new Map<PartyCode, number>();
		for (const { d, piece } of parts) {
			if (!piece?.fp) continue;
			const cands = data.results[d.slug].candidates;
			for (const [id, v] of Object.entries(piece.fp)) {
				const code = cands.find((c) => c.id === id)?.partyCode ?? 'OTH';
				m.set(code, (m.get(code) ?? 0) + v);
			}
		}
		const total = [...m.values()].reduce((a, b) => a + b, 0);
		return { total, rows: [...m.entries()].map(([code, v]) => ({ code, v, pct: (v / total) * 100 })).sort((a, b) => b.v - a.v) };
	});
	const boothCount = $derived(parts.reduce((a, p) => a + (p.piece?.booths.length ?? 0), 0));

	// Compare: first preferences by party at the suburb's booths in each election
	const swings = $derived.by(() => {
		if (!compare) return null;
		const before = new Map<PartyCode, number>();
		const after = new Map<PartyCode, number>();
		for (const { d, piece } of parts) {
			const prev = compare.prev.pieceResults.get(pieceKey(d.slug, suburbId));
			addParties(before, byParty(prev?.fp, compare.prev.results[d.slug]));
			addParties(after, byParty(piece?.fp, data.results[d.slug]));
		}
		return before.size && after.size ? partySwings(before, after) : null;
	});
</script>

<section class="suburb">
	<header>
		<h3>{name} <span class="muted">· suburb results</span></h3>
		<button class="link" onclick={onclear}>Clear</button>
	</header>

	{#if boothCount === 0}
		<p class="muted small">
			No election-day booth inside {name}{parts.length > 1 ? ' in any of its districts' : ''}. Residents voted at
			booths in neighbouring suburbs, early or by post.
		</p>
	{:else}
		<p class="muted small">
			{boothCount} election-day booth{boothCount > 1 ? 's' : ''} · {fmt.format(partyFp.total || parts.reduce((a, p) => a + (p.piece?.formal ?? 0), 0))} formal votes.
			Where people voted, not where they live; early and postal votes excluded.
		</p>

		{#each parts as { d, share, piece } (d.slug)}
			{@const result = data.results[d.slug]}
			<div class="part">
				<div class="part-head">
					<b>{d.name} District</b>
					{#if share < 0.98}<span class="muted">{Math.round(share * 100)}% of suburb's area</span>{/if}
				</div>
				{#if piece}
					{@const lead = leadOf(piece.tcp, piece.fp, piece.tcpComplete)}
					{#if lead?.kind === 'tcp'}
						<div class="tcp-bar" role="img" aria-label="Two-candidate preferred at booths in {name}, {d.name}">
							{#each lead.shares as sh (sh.id)}
								{@const c = result.candidates.find((x) => x.id === sh.id)}
								<span style:width="{sh.pct}%" style:background={partyColor(c?.partyCode ?? 'OTH')}>
									<em>{c?.partyCode} {sh.pct.toFixed(1)}%</em>
								</span>
							{/each}
							<i class="majority"></i>
						</div>
						<div class="muted small">
							{lead.shares.map((sh) => result.candidates.find((x) => x.id === sh.id)?.name).join(' v ')}
							{#if boothPairDiffers(result, piece.tcp)}· booth count used a different pair from the final distribution{/if}
						</div>
					{:else if lead}
						{@const top = result.candidates.find((x) => x.id === lead.shares[0].id)}
						<div class="muted small">
							No 2CP count at these booths yet. First-preference leader: <b>{top?.name}</b> ({top?.partyCode}) {lead.shares[0].pct.toFixed(1)}%
						</div>
					{/if}
					<ul class="booths">
						{#each piece.booths as { booth, result: r } (booth.name)}
							{@const bl = leadOf(r.tcp, r.fp)}
							{@const top = bl ? result.candidates.find((x) => x.id === bl.shares[0].id) : undefined}
							<li>
								<span class="dot" style:background={partyColor(top?.partyCode ?? 'OTH')}></span>
								<span class="bname" title={booth.venue}>{booth.name}</span>
								<span class="num">{top?.partyCode} {bl?.shares[0].pct.toFixed(0)}%{bl?.kind === 'fp' ? '*' : ''}</span>
								<span class="num muted">{fmt.format(boothFormal(r))}</span>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="muted small">No booth in this part of {name}.</p>
				{/if}
			</div>
		{/each}

		{#if swings && compare}
			<h4>First preferences by party <span class="muted">({compare.prev.year} v {data.year}, booths in {name})</span></h4>
			<PartySwing rows={swings} before={compare.prev.year} after={data.year} />
		{:else if partyFp.rows.length}
			<h4>First preferences by party <span class="muted">(all booths in {name})</span></h4>
			<ul class="fp">
				{#each partyFp.rows as row (row.code)}
					<li>
						<span class="swatch" style:background={partyColor(row.code)}></span>
						<span>{PARTY_LABELS[row.code]} <span class="muted">{row.code}</span></span>
						<span class="num">{row.pct.toFixed(1)}%</span>
						<span class="mini"><span style:width="{row.pct}%" style:background={partyColor(row.code)}></span></span>
					</li>
				{/each}
			</ul>
		{/if}
	{/if}
</section>

<style>
	.suburb {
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
		margin: 12px 0 6px;
		font-size: 13px;
	}
	.muted {
		color: var(--ink-2);
		font-weight: 400;
	}
	.small {
		font-size: 12px;
		margin: 2px 0 6px;
	}
	.link {
		background: none;
		border: none;
		color: var(--accent);
		cursor: pointer;
		font-size: 12px;
	}
	.part {
		margin-top: 10px;
	}
	.part-head {
		display: flex;
		justify-content: space-between;
		font-size: 13px;
		margin-bottom: 4px;
	}
	.tcp-bar {
		position: relative;
		display: flex;
		gap: 2px;
		height: 22px;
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
		font-size: 11px;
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
	.booths {
		list-style: none;
		margin: 6px 0 0;
		padding: 0;
		display: grid;
		gap: 2px;
	}
	.booths li {
		display: grid;
		grid-template-columns: 8px 1fr auto 52px;
		gap: 8px;
		align-items: center;
		font-size: 12px;
	}
	.dot {
		width: 8px;
		height: 8px;
		transform: rotate(45deg);
	}
	.bname {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.num {
		text-align: right;
		font-variant-numeric: tabular-nums;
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
