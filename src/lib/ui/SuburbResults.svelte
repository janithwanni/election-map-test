<script lang="ts">
	import type { ElectionData, PartyCode } from '#lib/data/types.ts';
	import { fmt, partyColor, PARTY_LABELS } from '#lib/data/parties.ts';
	import { boothPairDiffers, pieceKey, tcpShares } from '#lib/data/booths.ts';

	type Props = { data: ElectionData; suburbId: string; onclear: () => void };
	let { data, suburbId, onclear }: Props = $props();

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
					{@const shares = tcpShares(piece.tcp)}
					<div class="tcp-bar" role="img" aria-label="Two-candidate preferred at booths in {name}, {d.name}">
						{#each shares as sh (sh.id)}
							{@const c = result.candidates.find((x) => x.id === sh.id)}
							<span style:width="{sh.pct}%" style:background={partyColor(c?.partyCode ?? 'OTH')}>
								<em>{c?.partyCode} {sh.pct.toFixed(1)}%</em>
							</span>
						{/each}
						<i class="majority"></i>
					</div>
					<div class="muted small">
						{shares.map((sh) => result.candidates.find((x) => x.id === sh.id)?.name).join(' v ')}
						{#if boothPairDiffers(result, piece.tcp)}· booth count used a different pair from the final distribution{/if}
					</div>
					<ul class="booths">
						{#each piece.booths as { booth, result: r } (booth.name)}
							{@const bs = tcpShares(r.tcp)}
							{@const lead = result.candidates.find((x) => x.id === bs[0].id)}
							<li>
								<span class="dot" style:background={partyColor(lead?.partyCode ?? 'OTH')}></span>
								<span class="bname" title={booth.venue}>{booth.name}</span>
								<span class="num">{lead?.partyCode} {bs[0].pct.toFixed(0)}%</span>
								<span class="num muted">{fmt.format(bs.reduce((a, b) => a + b.votes, 0))}</span>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="muted small">No booth in this part of {name}.</p>
				{/if}
			</div>
		{/each}

		{#if partyFp.rows.length}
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
