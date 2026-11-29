<script lang="ts">
	import type { SwingRow } from '#lib/data/booths.ts';
	import { PARTY_LABELS, partyColor, swingAgainst, signed } from '#lib/data/parties.ts';

	type Props = {
		rows: SwingRow[];
		before: number;
		after: number;
		/** Hide parties under this share in both elections (folded into the table's "others" line) */
		minPct?: number;
	};
	let { rows, before, after, minPct = 1 }: Props = $props();

	const shown = $derived(rows.filter((r) => (r.before ?? 0) >= minPct || (r.after ?? 0) >= minPct));
	const maxSwing = $derived(Math.max(5, ...shown.map((r) => Math.abs(r.swing ?? 0))));
	const pct = (v: number | null) => (v == null ? '–' : `${v.toFixed(1)}%`);
</script>

<table class="swing">
	<thead>
		<tr>
			<th class="party">Party</th>
			<th>{before}</th>
			<th>{after}</th>
			<th class="sw">Swing</th>
		</tr>
	</thead>
	<tbody>
		{#each shown as r (r.code)}
			<tr>
				<td class="party">
					<span class="swatch" style:background={partyColor(r.code)}></span>
					{PARTY_LABELS[r.code]}
				</td>
				<td class="num muted">{pct(r.before)}</td>
				<td class="num">{pct(r.after)}</td>
				<td class="sw">
					{#if r.swing != null}
						<span class="track" aria-hidden="true">
							<span
								class="fill"
								style:left={r.swing >= 0 ? '50%' : `${50 - (Math.abs(r.swing) / maxSwing) * 50}%`}
								style:width="{(Math.abs(r.swing) / maxSwing) * 50}%"
								style:background={r.swing >= 0 ? partyColor(r.code) : swingAgainst(r.code)}
							></span>
							<i></i>
						</span>
						<span class="num">{signed(r.swing)}</span>
					{:else}
						<span class="muted">–</span>
					{/if}
				</td>
			</tr>
		{/each}
	</tbody>
</table>

<style>
	.swing {
		width: 100%;
		border-collapse: collapse;
		font-size: 12px;
	}
	th {
		font-weight: 500;
		color: var(--ink-2);
		text-align: right;
		padding: 0 0 4px;
	}
	th.party,
	td.party {
		text-align: left;
	}
	td {
		padding: 2px 0;
	}
	td.party {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		max-width: 110px;
	}
	.swatch {
		display: inline-block;
		width: 10px;
		height: 10px;
		border-radius: 2px;
		margin-right: 4px;
		vertical-align: -1px;
	}
	.num {
		text-align: right;
		font-variant-numeric: tabular-nums;
		padding-left: 6px;
	}
	td.sw {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 6px;
		padding-left: 8px;
	}
	th.sw {
		padding-left: 8px;
	}
	.track {
		position: relative;
		width: 64px;
		height: 8px;
		background: var(--track);
		border-radius: 2px;
		flex: none;
	}
	.fill {
		position: absolute;
		top: 0;
		bottom: 0;
		border-radius: 2px;
	}
	.track i {
		position: absolute;
		left: 50%;
		top: -2px;
		bottom: -2px;
		border-left: 1px solid var(--ink-2);
	}
	td.sw .num {
		width: 38px;
	}
	.muted {
		color: var(--ink-2);
	}
</style>
