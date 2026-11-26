<script lang="ts">
	import type { IndexEntry } from '#lib/data/types.ts';

	type Props = {
		index: IndexEntry[];
		onselectdistrict: (slug: string) => void;
		onselectsuburb: (suburbId: string, districtSlug: string) => void;
	};
	let { index, onselectdistrict, onselectsuburb }: Props = $props();

	let query = $state('');
	let open = $state(false);
	let active = $state(0);

	type Hit =
		| { kind: 'district'; label: string; slug: string }
		| { kind: 'suburb'; label: string; id: string; slug: string; note: string };

	// Suburb → districts containing it, largest share first
	const suburbs = $derived.by(() => {
		const m = new Map<string, { id: string; name: string; in: { slug: string; name: string; share: number }[] }>();
		for (const d of index) {
			for (const s of d.suburbs) {
				if (s.share < 0.02) continue;
				const e = m.get(s.id) ?? { id: s.id, name: s.name, in: [] };
				e.in.push({ slug: d.slug, name: d.name, share: s.share });
				m.set(s.id, e);
			}
		}
		for (const e of m.values()) e.in.sort((a, b) => b.share - a.share);
		return [...m.values()];
	});

	const hits = $derived.by((): Hit[] => {
		const q = query.trim().toLowerCase();
		if (q.length < 2) return [];
		const starts = (s: string) => s.toLowerCase().startsWith(q);
		const has = (s: string) => s.toLowerCase().includes(q);
		const rank = (s: string) => (starts(s) ? 0 : 1);
		const ds: Hit[] = index
			.filter((d) => has(d.name))
			.sort((a, b) => rank(a.name) - rank(b.name))
			.map((d) => ({ kind: 'district', label: d.name, slug: d.slug }));
		const ss: Hit[] = suburbs
			.filter((s) => has(s.name))
			.sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name))
			.map((s) => ({
				kind: 'suburb',
				label: s.name,
				id: s.id,
				slug: s.in[0].slug,
				note: s.in.map((d) => (s.in.length > 1 ? `${d.name} ${Math.round(d.share * 100)}%` : d.name)).join(' · ')
			}));
		return [...ds.slice(0, 5), ...ss].slice(0, 12);
	});

	function choose(h: Hit) {
		if (h.kind === 'district') onselectdistrict(h.slug);
		else onselectsuburb(h.id, h.slug);
		query = '';
		open = false;
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'ArrowDown') active = Math.min(active + 1, hits.length - 1);
		else if (e.key === 'ArrowUp') active = Math.max(active - 1, 0);
		else if (e.key === 'Enter' && hits[active]) choose(hits[active]);
		else if (e.key === 'Escape') open = false;
		else return;
		e.preventDefault();
	}
</script>

<div class="search">
	<input
		type="search"
		placeholder="Search suburb or district…"
		bind:value={query}
		oninput={() => {
			open = true;
			active = 0;
		}}
		onfocus={() => (open = true)}
		onblur={() => setTimeout(() => (open = false), 150)}
		{onkeydown}
		aria-label="Search suburb or district"
	/>
	{#if open && hits.length}
		<ul role="listbox">
			{#each hits as h, i (h.kind + h.label + i)}
				<li role="option" aria-selected={i === active}>
					<button class:active={i === active} onmousedown={() => choose(h)}>
						<span>{h.label}</span>
						<span class="muted">{h.kind === 'district' ? 'District' : h.note}</span>
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	.search {
		position: relative;
		width: 280px;
	}
	input {
		width: 100%;
		box-sizing: border-box;
		padding: 7px 10px;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--surface);
		color: var(--ink);
		font-size: 14px;
	}
	ul {
		position: absolute;
		top: calc(100% + 4px);
		left: 0;
		right: 0;
		margin: 0;
		padding: 4px;
		list-style: none;
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: 6px;
		box-shadow: 0 6px 18px rgba(0, 0, 0, 0.14);
		z-index: 20;
		max-height: 360px;
		overflow-y: auto;
	}
	button {
		width: 100%;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 1px;
		padding: 6px 8px;
		border: none;
		background: none;
		color: var(--ink);
		text-align: left;
		border-radius: 4px;
		cursor: pointer;
		font-size: 13px;
	}
	button.active,
	button:hover {
		background: var(--track);
	}
	.muted {
		color: var(--ink-2);
		font-size: 11px;
	}
</style>
