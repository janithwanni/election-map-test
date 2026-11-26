<script lang="ts" module>
	/** What the map is colouring: districts (final results), suburbs (booth totals) or individual booths */
	export type ResultsView = 'districts' | 'suburbs' | 'booths';
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import { geoMercator, geoPath } from 'd3-geo';
	import { zoom as d3zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from 'd3-zoom';
	import { select } from 'd3-selection';
	import 'd3-transition';
	import type { Booth, DistrictProps, ElectionData, StationProps, SuburbPieceProps } from '#lib/data/types.ts';
	import { fmt, marginFill, partyColor, pieceFill, shareFill, winnerOf } from '#lib/data/parties.ts';
	import { pieceKey, tcpShares } from '#lib/data/booths.ts';

	type Props = {
		data: ElectionData;
		selectedSlug: string | null;
		highlightSuburb: string | null;
		showAllSuburbs: boolean;
		view: ResultsView;
		showRail: boolean;
		/** Index into data.booths */
		selectedBooth: number | null;
		/** Pixels covered at the bottom of the map (mobile bottom sheet); zooms centre above it */
		bottomInset?: number;
		onselectdistrict: (slug: string | null) => void;
		onselectsuburb: (suburbId: string, districtSlug: string) => void;
		onselectbooth: (index: number, districtSlug: string) => void;
	};
	let {
		data,
		selectedSlug,
		highlightSuburb,
		showAllSuburbs,
		view,
		showRail,
		selectedBooth,
		bottomInset = 0,
		onselectdistrict,
		onselectsuburb,
		onselectbooth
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
					area: basePath.area(f),
					bounds: basePath.bounds(f)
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

	// In the suburbs view every piece is drawn (and filled); otherwise only those of interest
	const visiblePieces = $derived(
		pieces
			.filter(
				(s) =>
					view === 'suburbs' ||
					showAllSuburbs ||
					(selected && s.p.district_id === selected.p.district_id) ||
					(highlightSuburb && s.p.suburb_id === highlightSuburb)
			)
			.filter((s) => onScreen(s.bounds))
			.map((s) => ({ ...s, d: zoomPath(s.f) ?? '' }))
			.filter((s) => s.d)
	);

	function pieceFillFor(p: SuburbPieceProps) {
		if (view !== 'suburbs') return 'transparent';
		const slug = districtSlug(p.district_id);
		return pieceFill(data.pieceResults.get(pieceKey(slug, p.suburb_id)), data.results[slug]);
	}

	// ---- Rail ------------------------------------------------------------------------
	const railShapes = $derived(
		showRail && width
			? data.railLines.features.map((f, i) => ({ i, p: f.properties, d: zoomPath(f) ?? '' })).filter((r) => r.d)
			: []
	);
	// Station icons: V/Line always; metro once zoomed in past state scale (they're dense in Melbourne).
	// Icon size grows with zoom; names appear when there's room.
	const stationSize = $derived(k >= 12 ? 18 : k >= 4 ? 15 : 12);
	const stationPoints = $derived.by(() => {
		if (!showRail || !width) return [];
		return data.stations.features
			// On narrow screens wait until zoomed in a little before showing any station
			.filter((f) => (f.properties.kind !== 'metro' ? k >= (width < 600 ? 1.8 : 1) : k >= 2))
			.map((f, i) => {
				const xy = transform.apply(projection(f.geometry.coordinates as [number, number])!);
				return { i, p: f.properties, xy, label: k >= (f.properties.kind === 'regional' ? 3 : width < 600 ? 22 : 10) };
			})
			.filter((s) => s.xy[0] > -20 && s.xy[0] < width + 20 && s.xy[1] > -20 && s.xy[1] < height + 20);
	});

	// ---- Booths (election-day voting centres): only in the booths view ------------------
	const boothPoints = $derived.by(() => {
		if (view !== 'booths' || !width) return [];
		// Marker size ~ √votes so area tracks turnout; scaled up a little as you zoom in
		const zoomBoost = Math.min(1.6, 0.8 + Math.log2(k) * 0.12);
		return data.booths
			.map((b, i) => {
				// Colour by the selected district's count if the booth served it, else its first district
				const r = b.results.find((x) => x.slug === selectedSlug) ?? b.results[0];
				const shares = tcpShares(r.tcp);
				const votes = shares.reduce((a, x) => a + x.votes, 0);
				const cand = data.results[r.slug]?.candidates.find((c) => c.id === shares[0]?.id);
				const xy = transform.apply(projection([b.lon, b.lat])!);
				const size = Math.max(5, Math.min(16, Math.sqrt(votes) / 4)) * zoomBoost;
				return {
					i,
					b,
					r,
					xy,
					size,
					color: cand ? shareFill(cand.partyCode, shares[0].pct) : '#888',
					dim: !!selectedSlug && !b.results.some((x) => x.slug === selectedSlug)
				};
			})
			.filter((s) => s.xy[0] > -20 && s.xy[0] < width + 20 && s.xy[1] > -20 && s.xy[1] < height + 20)
			// Draw the selected booth last (on top); small booths over big ones
			.sort((a, b) => (a.i === selectedBooth ? 1 : b.i === selectedBooth ? -1 : b.size - a.size));
	});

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
		const visibleHeight = Math.max(120, height - bottomInset);
		const scale = Math.min(MAX_ZOOM, pad / Math.max((x1 - x0) / width, (y1 - y0) / visibleHeight));
		const t = zoomIdentity
			.translate(width / 2, visibleHeight / 2)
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
			.on('start', (e) => {
				// A pan/pinch dismisses a tapped (sticky) tooltip on touch screens
				if (e.sourceEvent?.type === 'touchstart' || e.sourceEvent?.type === 'pointerdown') hover = null;
			})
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
		void bottomInset; // re-centre when the mobile sheet opens/closes
		if (selected) zoomToBounds(selected.bounds);
		else if (hasZoomed) resetZoom();
	});

	// ---- Tooltip -------------------------------------------------------------------
	type Hover =
		| { kind: 'district'; p: DistrictProps; x: number; y: number }
		| { kind: 'suburb'; p: SuburbPieceProps; x: number; y: number }
		| { kind: 'rail'; line: string; lineKind: string; x: number; y: number }
		| { kind: 'station'; p: StationProps; x: number; y: number }
		| { kind: 'booth'; b: Booth; x: number; y: number };
	let hover = $state<Hover | null>(null);

	function pointer(e: PointerEvent | MouseEvent) {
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
	const hoverPiece = $derived(
		hover?.kind === 'suburb'
			? data.pieceResults.get(pieceKey(districtSlug(hover.p.district_id), hover.p.suburb_id))
			: undefined
	);
	const candidate = (slug: string, id: string) => data.results[slug]?.candidates.find((c) => c.id === id);

	function fillFor(p: DistrictProps) {
		return view === 'districts' ? marginFill(data.results[p.slug]) : 'var(--map-land)';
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
		<defs>
			<!-- Train badge: rounded square with a white train-front glyph. Metro = dark, V/Line = purple -->
			{#each [['icon-metro', 'var(--station-metro)'], ['icon-vline', 'var(--station-vline)']] as [id, bg] (id)}
				<symbol {id} viewBox="0 0 16 16">
					<rect x="0.75" y="0.75" width="14.5" height="14.5" rx="3.5" fill={bg} stroke="#fff" stroke-width="1.5" />
					<rect x="4" y="2.6" width="8" height="8.6" rx="2" fill="#fff" />
					<rect x="5.2" y="4" width="5.6" height="3" rx="0.7" fill={bg} />
					<circle cx="6" cy="9.3" r="0.85" fill={bg} />
					<circle cx="10" cy="9.3" r="0.85" fill={bg} />
					<path d="M5.6 11.2 4.3 13.6M10.4 11.2 11.7 13.6" stroke="#fff" stroke-width="1.3" stroke-linecap="round" />
				</symbol>
			{/each}
		</defs>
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
						onpointerleave={(e) => e.pointerType === 'mouse' && (hover = null)}
					/>
				{/each}
			</g>

			<!-- Suburb pieces, clipped to their district -->
			<g class="suburbs" class:on-color={view !== 'booths'} class:filled={view === 'suburbs'}>
				{#each visiblePieces as s (s.i)}
					<path
						d={s.d}
						fill={pieceFillFor(s.p)}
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
						onpointerleave={(e) => e.pointerType === 'mouse' && (hover = null)}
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

			<!-- Train lines (neutral ink so they never read as party colours) -->
			{#if showRail}
				<g class="rail">
					{#each railShapes as r (r.i)}
						<path class="rail-halo" d={r.d} />
					{/each}
					{#each railShapes as r (r.i)}
						<path
							class="rail-line {r.p.kind}"
							d={r.d}
							role="img"
							aria-label="{r.p.line} line"
							onpointermove={(e) => (hover = { kind: 'rail', line: r.p.line, lineKind: r.p.kind, ...pointer(e) })}
							onclick={(e) => (hover = { kind: 'rail', line: r.p.line, lineKind: r.p.kind, ...pointer(e) })}
							onpointerleave={(e) => e.pointerType === 'mouse' && (hover = null)}
						/>
					{/each}
				</g>
			{/if}

			<!-- Election-day booths (booths view): diamonds sized by votes, coloured by leader & margin -->
			{#if boothPoints.length}
				<g class="booths">
					{#each boothPoints as bp (bp.i)}
						<rect
							x={bp.xy[0] - bp.size / 2}
							y={bp.xy[1] - bp.size / 2}
							width={bp.size}
							height={bp.size}
							transform="rotate(45 {bp.xy[0]} {bp.xy[1]})"
							fill={bp.color}
							class:selected={bp.i === selectedBooth}
							class:dim={bp.dim}
							role="button"
							tabindex="-1"
							aria-label="{bp.b.name} voting centre"
							onclick={(e) => {
								e.stopPropagation();
								onselectbooth(bp.i, bp.r.slug);
							}}
							onkeydown={(e) => e.key === 'Enter' && onselectbooth(bp.i, bp.r.slug)}
							onpointermove={(e) => (hover = { kind: 'booth', b: bp.b, ...pointer(e) })}
							onpointerleave={(e) => e.pointerType === 'mouse' && (hover = null)}
						/>
					{/each}
				</g>
			{/if}

			<!-- Station icons on top of everything except labels -->
			{#if stationPoints.length}
				<g class="stations">
					{#each stationPoints as st (st.i)}
						<use
							href={st.p.kind === 'metro' ? '#icon-metro' : '#icon-vline'}
							x={st.xy[0] - stationSize / 2}
							y={st.xy[1] - stationSize / 2}
							width={stationSize}
							height={stationSize}
							role="img"
							aria-label="{st.p.name} station"
							onpointermove={(e) => (hover = { kind: 'station', p: st.p, ...pointer(e) })}
							onclick={(e) => {
								e.stopPropagation();
								hover = { kind: 'station', p: st.p, ...pointer(e) };
							}}
							onpointerleave={(e) => e.pointerType === 'mouse' && (hover = null)}
						/>
					{/each}
				</g>
			{/if}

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
				{#each stationPoints.filter((s) => s.label) as st (st.i)}
					<text class="station-label" x={st.xy[0] + stationSize / 2 + 3} y={st.xy[1]}>{st.p.name}</text>
				{/each}
			</g>
		</g>
	</svg>

	{#if hover}
		<div
			class="tooltip"
			style:left="{Math.max(4, Math.min(hover.x + 14, width - 284))}px"
			style:top="{hover.y + 14 > height - 160 ? Math.max(4, hover.y - 150) : hover.y + 14}px"
		>
			{#if hover.kind === 'rail'}
				<strong>{hover.line} line</strong>
				<span class="muted">{hover.lineKind === 'metro' ? 'Metro Trains' : 'V/Line regional'}</span>
			{:else if hover.kind === 'station'}
				<strong>{hover.p.name} Station</strong>
				<span class="muted">{hover.p.kind === 'metro' ? 'Metro' : hover.p.kind === 'regional' ? 'V/Line' : 'Metro & V/Line'}</span>
			{:else if hover.kind === 'booth'}
				<strong>{hover.b.name} voting centre</strong>
				<span class="muted">{hover.b.venue}{hover.b.suburb_name ? ` · ${hover.b.suburb_name}` : ''}</span>
				{#each hover.b.results as r (r.slug)}
					{@const shares = tcpShares(r.tcp)}
					<span class="muted small">{data.indexBySlug.get(r.slug)?.name} District · election day</span>
					{#each shares as sh (sh.id)}
						{@const c = candidate(r.slug, sh.id)}
						<span class="winner">
							<i style:background={partyColor(c?.partyCode ?? 'OTH')}></i>
							{c?.partyCode} {c?.name} · {sh.pct.toFixed(1)}% ({fmt.format(sh.votes)})
						</span>
					{/each}
				{/each}
			{:else if hover.kind === 'district'}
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
			{#if hover.kind === 'suburb' && view === 'suburbs'}
				{#if hoverPiece}
					<span class="muted small">Election-day 2CP · {hoverPiece.booths.length} booth{hoverPiece.booths.length > 1 ? 's' : ''}</span>
					{#each tcpShares(hoverPiece.tcp) as sh (sh.id)}
						{@const c = candidate(hoverPiece.slug, sh.id)}
						<span class="winner">
							<i style:background={partyColor(c?.partyCode ?? 'OTH')}></i>
							{c?.partyCode} {c?.name} · {sh.pct.toFixed(1)}%
						</span>
					{/each}
				{:else}
					<span class="muted small">No election-day booth in this part of the suburb</span>
				{/if}
			{:else if hoverResult && (hover.kind === 'district' || hover.kind === 'suburb')}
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
		stroke: var(--suburb-stroke);
		stroke-width: 0.8px;
		stroke-dasharray: 3 2;
		cursor: pointer;
	}
	.suburbs.on-color path {
		stroke: rgba(255, 255, 255, 0.85);
	}
	.suburbs path:hover {
		filter: brightness(1.12);
		stroke-dasharray: none;
	}
	.suburbs:not(.filled) path:hover {
		fill: rgba(255, 255, 255, 0.35);
	}
	.suburbs.filled path {
		stroke-dasharray: none;
		stroke-width: 0.5px;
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
	.rail-halo {
		fill: none;
		stroke: var(--halo);
		stroke-width: 4px;
		pointer-events: none;
	}
	.rail-line {
		fill: none;
		stroke: var(--rail);
		stroke-width: 1.8px;
		stroke-linejoin: round;
		stroke-linecap: round;
	}
	.rail-line.regional {
		stroke-width: 1.4px;
		stroke-dasharray: 5 3;
	}
	.rail-line:hover {
		stroke-width: 3.5px;
	}
	.stations use {
		cursor: default;
		filter: drop-shadow(0 1px 1.5px rgba(0, 0, 0, 0.35));
	}
	.stations use:hover {
		transform-box: fill-box;
		transform-origin: center;
		transform: scale(1.25);
	}
	.booths rect {
		/* dark outline so the marker reads against any fill */
		stroke: var(--ink);
		stroke-width: 1px;
		cursor: pointer;
	}
	.booths rect:hover {
		stroke-width: 2px;
	}
	.booths rect.dim {
		opacity: 0.35;
	}
	.booths rect.selected {
		stroke: #ffd54a;
		stroke-width: 3px;
		paint-order: stroke;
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
	.station-label {
		font-size: 10.5px;
		font-weight: 600;
		text-anchor: start !important;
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
	.small {
		font-size: 11px;
		margin-top: 4px;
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
