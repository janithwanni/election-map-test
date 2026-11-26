<script lang="ts">
	import type { Candidate, DistrictResult } from '#lib/data/types.ts';
	import { fmt, partyColor } from '#lib/data/parties.ts';

	let { result }: { result: DistrictResult } = $props();

	let showTable = $state(false);
	let tip = $state<{ x: number; y: number; lines: string[] } | null>(null);
	let wrap = $state<HTMLDivElement>();

	const byId = $derived(new Map(result.candidates.map((c) => [c.id, c])));
	const total = $derived(Object.values(result.rounds[0].totals).reduce((a, b) => a + b, 0));

	// Fixed segment order across all rounds: final two first (winner leftmost), then by first preferences
	const order = $derived.by(() => {
		const finalists = result.tcp.map((t) => t.id);
		const rest = result.candidates
			.map((c) => c.id)
			.filter((id) => !finalists.includes(id))
			.sort((a, b) => (result.rounds[0].totals[b] ?? 0) - (result.rounds[0].totals[a] ?? 0));
		return [...finalists, ...rest];
	});

	const pct = (v: number, of = total) => (of ? (v / of) * 100 : 0);
	const shortName = (c: Candidate | undefined) => (c ? c.name.split(',')[0].replace(/\b\w+/g, (w) => w[0] + w.slice(1).toLowerCase()) : '');

	function segments(totals: Record<string, number>, of = total) {
		let x = 0;
		return order
			.filter((id) => totals[id] != null && totals[id] > 0)
			.map((id) => {
				const w = pct(totals[id], of);
				const seg = { id, c: byId.get(id)!, votes: totals[id], x, w };
				x += w;
				return seg;
			});
	}

	function show(e: PointerEvent, lines: string[]) {
		const r = wrap!.getBoundingClientRect();
		tip = { x: e.clientX - r.left, y: e.clientY - r.top, lines };
	}
</script>

<div class="flow" bind:this={wrap}>
	<div class="head">
		<h3>Distribution of preferences</h3>
		<button class="link" onclick={() => (showTable = !showTable)}>{showTable ? 'Show chart' : 'Show table'}</button>
	</div>
	{#if result.source === 'indicative'}
		<p class="note">
			{result.majorityOnPrimaries
				? 'Won on first preferences, so no official distribution was needed.'
				: 'The official count stopped with more than two candidates remaining.'}
			Rounds shown are VEC's indicative full distribution.
		</p>
	{/if}

	{#if !showTable}
		<ol class="rounds">
			{#each result.rounds as round, i (i)}
				{@const ex = round.excluded ? byId.get(round.excluded) : undefined}
				<li>
					<div class="round-label">
						{#if i === 0}
							<span>First preferences</span>
						{:else}
							<span>
								Count {i + 1}: <b>{shortName(ex)}</b>
								<span class="muted">({ex?.partyCode})</span> excluded
							</span>
						{/if}
					</div>

					{#if round.transfers && ex}
						{@const moved = Object.values(round.transfers).reduce((a, b) => a + b, 0)}
						<!-- Where the excluded candidate's ballots went -->
						<div class="bar transfer" aria-label="Transfers from {ex.name}">
							{#each segments(round.transfers, moved) as s (s.id)}
								<span
									class="seg"
									role="img"
									aria-label="{s.c.name}: {fmt.format(s.votes)}"
									style:left="{s.x}%"
									style:width="{s.w}%"
									style:background={partyColor(s.c.partyCode)}
									onpointermove={(e) =>
										show(e, [
											`${shortName(ex)} → ${s.c.name} (${s.c.partyCode})`,
											`${fmt.format(s.votes)} of ${fmt.format(moved)} ballots · ${s.w.toFixed(1)}%`
										])}
									onpointerleave={() => (tip = null)}
								></span>
							{/each}
						</div>
					{/if}

					<div class="bar" role="img" aria-label="Progressive totals after count {i + 1}">
						{#each segments(round.totals) as s (s.id)}
							<span
								class="seg"
								role="img"
								aria-label="{s.c.name}: {fmt.format(s.votes)}"
								style:left="{s.x}%"
								style:width="{s.w}%"
								style:background={partyColor(s.c.partyCode)}
								onpointermove={(e) =>
									show(e, [
										`${s.c.name} (${s.c.partyCode})`,
										`${fmt.format(s.votes)} votes · ${s.w.toFixed(1)}%`
									])}
								onpointerleave={() => (tip = null)}
							>
								{#if s.w > 11}<em>{s.c.partyCode} {s.w.toFixed(0)}%</em>{/if}
							</span>
						{/each}
						<span class="majority" title="50% — absolute majority"></span>
					</div>
				</li>
			{/each}
		</ol>
		<p class="legend-note muted">
			Thin bars show where each excluded candidate's ballots flowed. Dashed line = 50% majority.
		</p>
	{:else}
		<div class="table-wrap">
			<table>
				<thead>
					<tr>
						<th>Count</th>
						{#each order as id (id)}
							<th title={byId.get(id)?.name}>{shortName(byId.get(id))}<br /><span class="muted">{byId.get(id)?.partyCode}</span></th>
						{/each}
					</tr>
				</thead>
				<tbody>
					{#each result.rounds as round, i (i)}
						<tr>
							<th>{i === 0 ? '1st prefs' : `${i + 1}: −${shortName(byId.get(round.excluded ?? ''))}`}</th>
							{#each order as id (id)}
								<td>{round.totals[id] != null ? fmt.format(round.totals[id]) : ''}</td>
							{/each}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}

	{#if tip}
		<div class="tip" style:left="{Math.min(tip.x + 12, (wrap?.clientWidth ?? 400) - 220)}px" style:top="{tip.y + 14}px">
			{#each tip.lines as line, i (i)}<div class:strong={i === 0}>{line}</div>{/each}
		</div>
	{/if}
</div>

<style>
	.flow {
		position: relative;
	}
	.head {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
	}
	h3 {
		margin: 0 0 6px;
		font-size: 14px;
	}
	.note {
		margin: 0 0 10px;
		font-size: 12px;
		color: var(--ink-2);
	}
	.rounds {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.round-label {
		font-size: 12px;
		margin-bottom: 3px;
	}
	.bar {
		position: relative;
		height: 20px;
		background: var(--track);
		border-radius: 4px;
	}
	.bar.transfer {
		height: 6px;
		margin-bottom: 3px;
		opacity: 0.85;
	}
	.seg {
		position: absolute;
		top: 0;
		bottom: 0;
		/* 2px surface gap between segments */
		box-shadow: inset -2px 0 0 var(--surface);
		display: flex;
		align-items: center;
		overflow: hidden;
	}
	.seg:first-child {
		border-radius: 4px 0 0 4px;
	}
	.seg em {
		font-style: normal;
		font-size: 11px;
		font-weight: 600;
		color: #fff;
		padding-left: 5px;
		white-space: nowrap;
	}
	.majority {
		position: absolute;
		left: 50%;
		top: -3px;
		bottom: -3px;
		border-left: 1.5px dashed var(--ink);
		opacity: 0.6;
		pointer-events: none;
	}
	.muted {
		color: var(--ink-2);
	}
	.legend-note {
		font-size: 11px;
		margin: 8px 0 0;
	}
	.link {
		background: none;
		border: none;
		color: var(--accent);
		cursor: pointer;
		font-size: 12px;
		padding: 0;
	}
	.table-wrap {
		overflow-x: auto;
	}
	table {
		border-collapse: collapse;
		font-size: 11px;
		font-variant-numeric: tabular-nums;
	}
	th,
	td {
		padding: 3px 6px;
		border-bottom: 1px solid var(--border);
		text-align: right;
		white-space: nowrap;
	}
	tbody th {
		text-align: left;
		font-weight: 500;
	}
	.tip {
		position: absolute;
		z-index: 3;
		pointer-events: none;
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: 6px;
		padding: 6px 8px;
		font-size: 12px;
		box-shadow: 0 4px 14px rgba(0, 0, 0, 0.12);
		width: max-content;
		max-width: 220px;
	}
	.strong {
		font-weight: 600;
	}
</style>
