<script lang="ts">
	import { onMount } from 'svelte';
	import { geoMercator, geoPath } from 'd3-geo';
	import { zoom as d3zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from 'd3-zoom';
	import { select } from 'd3-selection';
	import 'd3-transition';
	import type { DistrictProps, ElectionData, SuburbPieceProps } from '#lib/data/types.ts';
	import { fmt, marginFill, partyColor, winnerOf } from '#lib/data/parties.ts';

	type Props = {
		data: ElectionData;
		selectedSlug: string | null;
		highlightSuburb: string | null;
		showAllSuburbs: boolean;
		colorByResult: boolean;
		onselectdistrict: (slug: string | null) => void;
		onselectsuburb: (suburbId: string, districtSlug: string) => void;
	};
	let {
		data,
		selectedSlug,
		highlightSuburb,
		showAllSuburbs,
		colorByResult,
		onselectdistrict,
		onselectsuburb
	}: Props = $props();

	const MAX_ZOOM = 400;
	const MELBOURNE: [[number, number], [number, number]] = [
		[144.55, -38.2],
		[145.45, -37.55]
	];

	let container: HTMLDivElement;
	let svgEl: SVGSVGElement;
	let width = $state(0);
	let height = $state(0);
	let transform = $state<ZoomTransform>(zoomIdentity);
	let zoomBehavior: ZoomBehavior<SVGSVGElement, unknown> | undefined;

	// ---- Projection ----------------------------------------------------------------
	// `projection` fits the whole state (zoom k = 1). It's used for layout maths: bounds, centroids
	// and areas, computed once per resize.
	const projection = $derived(
		geoMercator().fitExtent(
			[
				[16, 16],
				[Math.max(17, width - 16), Math.max(17, height - 16)]
			],
			data.districts
		)
	);
	const basePath = $derived(geoPath(projection));

	// Paths are drawn with a projection that already includes the zoom (geometric zoom) and are
	// clipped to the viewport. Scaling a <g> by 100×+ instead leaves state-wide paths at
	// ±100,000 px, which overflows the browser rasteriser's fixed-point range and paints garbage.
	const zoomPath = $derived.by(() => {
		const [tx, ty] = projection.translate();
		const { k, x, y } = transform;
		return geoPath(
			geoMercator()
				.scale(projection.scale() * k)
				.translate([x + k * tx, y + k * ty])
				.clipExtent([
					[-20, -20],
					[width + 20, height + 20]
				])
		);
	});

	const districts = $derived(
		width === 0
			? []
			: data.districts.features.map((f) => ({
					f,
					p: f.properties,
					centroid: basePath.centroid(f),
					area: basePath.area(f),
					bounds: basePath.bounds(f)
				}))
	);
	const districtById = $derived(new Map(districts.map((d) => [d.p.district_id, d])));

	const pieces = $derived(
		width === 0
			? []
			: data.pieces.features.map((f, i) => ({
					i,
					f,
					p: f.properties,
					centroid: basePath.centroid(f),
					area: basePath.area(f)
				}))
	);

	const selected = $derived(districts.find((d) => d.p.slug === selectedSlug) ?? null);
	const k = $derived(transform.k);

	// Is a base-space bounding box on screen at the current zoom?
	function onScreen([[x0, y0], [x1, y1]]: [number, number][]) {
		const [a, b] = [transform.apply([x0, y0]), transform.apply([x1, y1])];
		return b[0] >= -20 && a[0] <= width + 20 && b[1] >= -20 && a[1] <= height + 20;
	}

	// ---- What to draw -------------------------------------------------------------
	const districtShapes = $derived(
		districts.map((d) => ({ ...d, d: onScreen(d.bounds) ? (zoomPath(d.f) ?? '') : '' }))
	);
	const selectedShape = $derived(districtShapes.find((d) => d.p.slug === selectedSlug) ?? null);

	const visiblePieces = $derived(
		pieces
			.filter(
				(s) =>
					showAllSuburbs ||
					(selected && s.p.district_id === selected.p.district_id) ||
					(highlightSuburb && s.p.suburb_id === highlightSuburb)
			)
			.map((s) => ({ ...s, d: zoomPath(s.f) ?? '' }))
			.filter((s) => s.d)
	);

	// One label per suburb per district (on its largest piece), only if it fits on screen
	const suburbLabels = $derived.by(() => {
		const best = new Map<string, (typeof visiblePieces)[number]>();
		for (const s of visiblePieces) {
			const key = `${s.p.district_id}:${s.p.suburb_id}`;
			const cur = best.get(key);
			if (!cur || s.area > cur.area) best.set(key, s);
		}
		const minArea = 1400 / (k * k); // ≈ 37×37 px on screen
		return [...best.values()]
			.filter((s) => s.area > minArea && Number.isFinite(s.centroid[0]))
			.map((s) => ({ ...s, xy: transform.apply(s.centroid) }));
	});

	const districtLabels = $derived(
		districts
			.filter((d) => d.area * k * k > 2600 && (!selected || d.p.slug !== selectedSlug) && onScreen(d.bounds))
			.map((d) => ({ ...d, xy: transform.apply(d.centroid) }))
	);

	// ---- Zoom ----------------------------------------------------------------------
	let hasZoomed = false;

	function zoomToBounds([[x0, y0], [x1, y1]]: [[number, number], [number, number]], pad = 0.82) {
		if (!zoomBehavior || !width) return;
		const scale = Math.min(MAX_ZOOM, pad / Math.max((x1 - x0) / width, (y1 - y0) / height));
		const t = zoomIdentity
			.translate(width / 2, height / 2)
			.scale(scale)
			.translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
		// First zoom (e.g. opening a /district/<slug> link) jumps straight there; later ones animate
		if (!hasZoomed) select(svgEl).call(zoomBehavior.transform, t);
		else select(svgEl).transition().duration(750).call(zoomBehavior.transform, t);
		hasZoomed = true;
	}

	export function resetZoom() {
		if (!zoomBehavior) return;
		select(svgEl).transition().duration(750).call(zoomBehavior.transform, zoomIdentity);
	}

	export function zoomToMelbourne() {
		const a = projection(MELBOURNE[0])!;
		const b = projection(MELBOURNE[1])!;
		zoomToBounds(
			[
				[Math.min(a[0], b[0]), Math.min(a[1], b[1])],
				[Math.max(a[0], b[0]), Math.max(a[1], b[1])]
			],
			0.95
		);
	}

	onMount(() => {
		zoomBehavior = d3zoom<SVGSVGElement, unknown>()
			.scaleExtent([1, MAX_ZOOM])
			.on('zoom', (e) => (transform = e.transform));
		select(svgEl).call(zoomBehavior).on('dblclick.zoom', null);

		const ro = new ResizeObserver(([entry]) => {
			width = entry.contentRect.width;
			height = entry.contentRect.height;
		});
		ro.observe(container);
		return () => ro.disconnect();
	});

	// Zoom to the selected district whenever the selection (or map size) changes
	$effect(() => {
		if (!width || !zoomBehavior) return;
		if (selected) zoomToBounds(selected.bounds);
		else if (hasZoomed) resetZoom();
	});

	// ---- Tooltip -------------------------------------------------------------------
	type Hover =
		| { kind: 'district'; p: DistrictProps; x: number; y: number }
		| { kind: 'suburb'; p: SuburbPieceProps; x: number; y: number };
	let hover = $state<Hover | null>(null);

	function pointer(e: PointerEvent) {
		const r = container.getBoundingClientRect();
		return { x: e.clientX - r.left, y: e.clientY - r.top };
	}
	const districtName = (id: number) => districtById.get(id)?.p.district_name ?? '';
	const districtSlug = (id: number) => districtById.get(id)?.p.slug ?? '';

	const hoverResult = $derived(
		hover?.kind === 'district'
			? data.results[hover.p.slug]
			: hover?.kind === 'suburb'
				? data.results[districtSlug(hover.p.district_id)]
				: undefined
	);

	function fillFor(p: DistrictProps) {
		return colorByResult ? marginFill(data.results[p.slug]) : 'var(--map-land)';
	}
</script>

<div class="map" bind:this={container}>
	<!-- Clicking empty water deselects; keyboard users use Esc (handled in the layout) -->
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
	<svg
		bind:this={svgEl}
		{width}
		{height}
		role="application"
		aria-label="Map of Victorian Legislative Assembly districts"
		onclick={(e) => {
			if (e.target === svgEl) onselectdistrict(null);
		}}
	>
		<g>
			<!-- District fills -->
			<g class="districts">
				{#each districtShapes as d (d.p.district_id)}
					<path
						d={d.d}
						fill={fillFor(d.p)}
						class:dim={selected && d.p.slug !== selectedSlug}
						role="button"
						tabindex="-1"
						aria-label={d.p.district_name}
						onclick={() => onselectdistrict(d.p.slug)}
						onkeydown={(e) => e.key === 'Enter' && onselectdistrict(d.p.slug)}
						onpointermove={(e) => (hover = { kind: 'district', p: d.p, ...pointer(e) })}
						onpointerleave={() => (hover = null)}
					/>
				{/each}
			</g>

			<!-- Suburb pieces, clipped to their district -->
			<g class="suburbs" class:on-color={colorByResult}>
				{#each visiblePieces as s (s.i)}
					<path
						d={s.d}
						class:highlight={s.p.suburb_id === highlightSuburb}
						role="button"
						tabindex="-1"
						aria-label={s.p.suburb_name}
						onclick={(e) => {
							e.stopPropagation();
							onselectsuburb(s.p.suburb_id, districtSlug(s.p.district_id));
						}}
						onkeydown={(e) => e.key === 'Enter' && onselectsuburb(s.p.suburb_id, districtSlug(s.p.district_id))}
						onpointermove={(e) => (hover = { kind: 'suburb', p: s.p, ...pointer(e) })}
						onpointerleave={() => (hover = null)}
					/>
				{/each}
			</g>

			<!-- District outlines on top so they are never hidden by suburb fills -->
			<g class="outlines">
				{#each districtShapes as d (d.p.district_id)}
					<path d={d.d} />
				{/each}
				{#if selectedShape}
					<path class="selected" d={selectedShape.d} />
				{/if}
			</g>

			<!-- Labels -->
			<g class="labels">
				{#each districtLabels as d (d.p.district_id)}
					<text class="district-label" x={d.xy[0]} y={d.xy[1]}>{d.p.district_name}</text>
				{/each}
				{#each suburbLabels as s (s.i)}
					<text class="suburb-label" x={s.xy[0]} y={s.xy[1]}>
						{s.p.suburb_name}
					</text>
				{/each}
			</g>
		</g>
	</svg>

	{#if hover}
		<div class="tooltip" style:left="{hover.x + 14}px" style:top="{hover.y + 14}px">
			{#if hover.kind === 'district'}
				<strong>{hover.p.district_name}</strong>
				<span class="muted">{hover.p.region}</span>
			{:else}
				<strong>{hover.p.suburb_name}</strong>
				<span class="muted">
					{districtName(hover.p.district_id)} District
					{#if hover.p.area_share < 0.995}
						· {Math.round(hover.p.area_share * 100)}% of suburb
					{/if}
				</span>
			{/if}
			{#if hoverResult}
				{@const w = winnerOf(hoverResult)}
				{#if w}
					<span class="winner">
						<i style:background={partyColor(w.partyCode)}></i>
						{w.partyCode} · {w.name} · {hoverResult.tcp[0].pct.toFixed(1)}% 2CP
					</span>
					<span class="muted">{fmt.format(hoverResult.formal)} formal votes</span>
				{/if}
			{/if}
		</div>
	{/if}
</div>

<style>
	.map {
		/* absolutely positioned so the fixed-size <svg> never stops the grid column shrinking */
		position: absolute;
		inset: 0;
		overflow: hidden;
		background: var(--map-water);
	}
	svg {
		display: block;
		cursor: grab;
		touch-action: none;
	}
	svg:active {
		cursor: grabbing;
	}
	path {
		vector-effect: non-scaling-stroke;
	}
	.districts path {
		stroke: none;
		cursor: pointer;
		transition: opacity 0.2s;
	}
	.districts path:hover {
		filter: brightness(0.95);
	}
	.districts path.dim {
		opacity: 0.55;
	}
	.suburbs path {
		fill: transparent;
		stroke: var(--suburb-stroke);
		stroke-width: 0.8px;
		stroke-dasharray: 3 2;
		cursor: pointer;
	}
	.suburbs.on-color path {
		stroke: rgba(255, 255, 255, 0.85);
	}
	.suburbs path:hover {
		fill: rgba(255, 255, 255, 0.35);
	}
	.suburbs path.highlight {
		fill: rgba(255, 213, 74, 0.6);
		stroke: #8a6d00;
		stroke-dasharray: none;
		stroke-width: 1.5px;
	}
	.outlines path {
		fill: none;
		stroke: var(--district-stroke);
		stroke-width: 1px;
		pointer-events: none;
	}
	.outlines path.selected {
		stroke: var(--ink);
		stroke-width: 2.5px;
	}
	.labels text {
		text-anchor: middle;
		dominant-baseline: middle;
		pointer-events: none;
		paint-order: stroke;
		stroke: var(--halo);
		stroke-linejoin: round;
		fill: var(--ink);
	}
	.labels {
		font-size: 11px;
		stroke-width: 3px;
	}
	.district-label {
		font-weight: 600;
	}
	.suburb-label {
		font-size: 10px;
		fill: var(--ink-2);
	}
	.tooltip {
		position: absolute;
		pointer-events: none;
		display: flex;
		flex-direction: column;
		gap: 2px;
		max-width: 280px;
		padding: 8px 10px;
		background: var(--surface);
		color: var(--ink);
		border: 1px solid var(--border);
		border-radius: 6px;
		box-shadow: 0 4px 14px rgba(0, 0, 0, 0.12);
		font-size: 13px;
		z-index: 5;
	}
	.muted {
		color: var(--ink-2);
		font-size: 12px;
	}
	.winner {
		display: flex;
		align-items: center;
		gap: 6px;
		margin-top: 4px;
	}
	.winner i {
		width: 10px;
		height: 10px;
		border-radius: 2px;
		flex: none;
	}
</style>
