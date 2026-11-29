<script lang="ts" module>
	/** What the map is colouring: districts (final results), suburbs (booth totals) or individual booths */
	export type ResultsView = 'districts' | 'suburbs' | 'booths';
</script>

<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { geoContains, geoMercator, geoPath, type GeoStream } from 'd3-geo';
	import { thinStream } from './thin.ts';
	import { zoom as d3zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from 'd3-zoom';
	import { select } from 'd3-selection';
	import 'd3-transition';
	import type { Booth, DistrictProps, ElectionData, StationProps, SuburbPieceProps, YearData } from '#lib/data/types.ts';
	import {
		changedFill,
		fmt,
		leadFill,
		marginFill,
		partyColor,
		pieceFill,
		signed,
		swingFill,
		underCounted,
		winnerOf,
		NO_DATA,
		PARTY_LABELS,
		type CompareMetric
	} from '#lib/data/parties.ts';
	import { boothFormal, byParty, leadOf, matchBooth, partyPct, pieceKey } from '#lib/data/booths.ts';

	type Props = {
		data: ElectionData;
		selectedSlug: string | null;
		highlightSuburb: string | null;
		showAllSuburbs: boolean;
		view: ResultsView;
		showRail: boolean;
		/** Index into data.booths */
		selectedBooth: number | null;
		/** Compare with an earlier election: colour by seats changing hands or one party's swing */
		compare?: { metric: CompareMetric; prev: YearData; max?: number } | null;
		/** Districts view: leave provisional seats with less than this % of enrolment counted uncoloured */
		minCounted?: number | null;
		/** Pixels covered at the bottom of the map (mobile bottom sheet); zooms centre above it */
		bottomInset?: number;
		onselectdistrict: (slug: string | null) => void;
		onselectsuburb: (suburbId: string, districtSlug: string) => void;
		onselectbooth: (index: number, districtSlug: string) => void;
		/** Reset view: deselect everything and zoom back out to the whole state */
		onreset: () => void;
	};
	let {
		data,
		selectedSlug,
		highlightSuburb,
		showAllSuburbs,
		view,
		showRail,
		selectedBooth,
		compare = null,
		minCounted = null,
		bottomInset = 0,
		onselectdistrict,
		onselectsuburb,
		onselectbooth,
		onreset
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
	let zoomBehavior: ZoomBehavior<HTMLDivElement, unknown> | undefined;

	// ---- Two transforms (the key to smooth zooming) --------------------------------
	// `transform` is the live zoom, updated on every frame of a gesture or animation.
	// `drawT` is the zoom the SVG paths were last projected at. During a gesture the path layer is
	// just moved/scaled by the difference between the two (a cheap compositor transform); paths are
	// re-projected only when the gesture ends or the difference gets large (detail would blur, or
	// the clipped edges would come into view). Point layers (labels, stations, booths) are cheap and
	// are positioned from the live transform every frame.
	let transform = $state.raw<ZoomTransform>(zoomIdentity);
	let drawT = $state.raw<ZoomTransform>(zoomIdentity);
	const k = $derived(transform.k);

	// Paths are projected this far beyond each edge so panning doesn't reveal blank space
	const margin = $derived(Math.round(Math.max(width, height) * 0.6));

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

	// Paths are projected with the zoom applied (geometric zoom) and clipped near the viewport.
	// Scaling a <g> by 100×+ instead leaves state-wide paths at ±100,000 px, which overflows the
	// browser rasteriser's fixed-point range and paints garbage.
	const zoomPath = $derived.by(() => {
		const [tx, ty] = projection.translate();
		const { k: dk, x, y } = drawT;
		const proj = geoMercator()
			.scale(projection.scale() * dk)
			.translate([x + dk * tx, y + dk * ty])
			.precision(0) // no adaptive resampling: the data is already dense
			// Skip d3's default antimeridian pre-clipping: Victoria is nowhere near the date line, and
			// its per-polygon point-in-sphere test was the single biggest cost of re-drawing suburbs
			.preclip((stream) => stream)
			.clipExtent([
				[-margin, -margin],
				[width + margin, height + margin]
			]);
		// Drop projected points closer than ~0.7px to the previous one: invisible detail that would
		// otherwise make thousands of paths slower to build, parse and paint when zoomed out
		const thinned = { stream: (out: GeoStream) => proj.stream(thinStream(out, 0.5)) };
		return geoPath(thinned).digits(1);
	});

	// Live transform relative to the one the paths were drawn at
	const layerTransform = $derived.by(() => {
		const s = transform.k / drawT.k;
		return `translate(${transform.x - s * drawT.x}px, ${transform.y - s * drawT.y}px) scale(${s})`;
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

	// Is a base-space bounding box within the drawn area (viewport + margin) at zoom `t`?
	function inView([[x0, y0], [x1, y1]]: [number, number][], t: ZoomTransform, pad: number) {
		const [a, b] = [t.apply([x0, y0]), t.apply([x1, y1])];
		return b[0] >= -pad && a[0] <= width + pad && b[1] >= -pad && a[1] <= height + pad;
	}

	// ---- Compare: first-preference swing to one party ----------------------------------
	/** Swing (points) to `code` between two first-preference vote sets */
	function swingBetween(
		code: string,
		beforeFp: Record<string, number> | null | undefined,
		beforeResult: ElectionData['results'][string] | undefined,
		afterFp: Record<string, number> | null | undefined,
		afterResult: ElectionData['results'][string] | undefined
	) {
		const b = partyPct(byParty(beforeFp, beforeResult), code as never);
		const a = partyPct(byParty(afterFp, afterResult), code as never);
		return a == null || b == null ? null : a - b;
	}
	const districtSwing = (slug: string) => {
		if (!compare || compare.metric === 'changed') return null;
		const before = compare.prev.results[slug];
		const after = data.results[slug];
		return swingBetween(compare.metric, before?.rounds[0]?.totals, before, after?.rounds[0]?.totals, after);
	};
	const pieceSwing = (slug: string, suburbId: string) => {
		if (!compare || compare.metric === 'changed') return null;
		const before = compare.prev.pieceResults.get(pieceKey(slug, suburbId));
		const after = data.pieceResults.get(pieceKey(slug, suburbId));
		if (!before || !after) return null;
		return swingBetween(compare.metric, before.fp, compare.prev.results[slug], after.fp, data.results[slug]);
	};

	// ---- Fills: computed once per view/data, never per frame ------------------------
	const districtFills = $derived(
		new Map(
			districts.map((d) => {
				const slug = d.p.slug;
				if (view !== 'districts') return [slug, 'var(--map-land)'];
				if (underCounted(data.results[slug], minCounted)) return [slug, NO_DATA];
				if (!compare) return [slug, marginFill(data.results[slug])];
				if (compare.metric === 'changed') return [slug, changedFill(compare.prev.results[slug], data.results[slug])];
				return [slug, swingFill(compare.metric, districtSwing(slug), compare.max)];
			})
		)
	);
	const pieceFills = $derived.by(() => {
		if (view !== 'suburbs') return null;
		return pieces.map((s) => {
			const slug = districtSlug(s.p.district_id);
			if (compare && compare.metric !== 'changed') return swingFill(compare.metric, pieceSwing(slug, s.p.suburb_id), compare.max);
			return pieceFill(data.pieceResults.get(pieceKey(slug, s.p.suburb_id)), data.results[slug]);
		});
	});

	// ---- Paths (re-projected only when drawT changes) --------------------------------
	const districtShapes = $derived(
		districts.map((d) => ({ ...d, d: inView(d.bounds, drawT, margin) ? (zoomPath(d.f) ?? '') : '' }))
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
			.filter((s) => inView(s.bounds, drawT, margin))
			.map((s) => ({ ...s, d: zoomPath(s.f) ?? '' }))
			.filter((s) => s.d)
	);

	// Suburbs view: ~5,600 filled pieces. Instead of one DOM element each, pieces are merged into one
	// path per fill colour (fills are quantised, so ~40 paths) plus one path for all boundaries, and
	// the piece under the pointer is found in JS (see pieceAt). Far cheaper to build, paint and hit-test.
	const suburbChoropleth = $derived.by(() => {
		if (view !== 'suburbs' || !pieceFills) return null;
		const byFill = new Map<string, string[]>();
		const outlines: string[] = [];
		for (const s of visiblePieces) {
			const fill = pieceFills[s.i];
			let list = byFill.get(fill);
			if (!list) byFill.set(fill, (list = []));
			list.push(s.d);
			outlines.push(s.d);
		}
		return { fills: [...byFill].map(([fill, ds]) => ({ fill, d: ds.join('') })), outline: outlines.join('') };
	});
	const highlightPieces = $derived(highlightSuburb ? visiblePieces.filter((s) => s.p.suburb_id === highlightSuburb) : []);

	/** Suburb piece under a screen point (suburbs view hit-testing) */
	function pieceAt(sx: number, sy: number) {
		const [bx, by] = transform.invert([sx, sy]);
		const lonlat = projection.invert?.([bx, by]);
		if (!lonlat) return null;
		for (const s of pieces) {
			const [[x0, y0], [x1, y1]] = s.bounds;
			if (bx < x0 || bx > x1 || by < y0 || by > y1) continue;
			if (geoContains(s.f, lonlat)) return s;
		}
		return null;
	}
	let hoverFrame = 0;
	function suburbHover(e: PointerEvent) {
		if (view !== 'suburbs' || e.pointerType !== 'mouse') return;
		const pos = pointer(e);
		cancelAnimationFrame(hoverFrame);
		// at most one hit-test per frame
		hoverFrame = requestAnimationFrame(() => {
			const s = pieceAt(pos.x, pos.y);
			hover = s ? { kind: 'suburb', p: s.p, ...pos } : hover?.kind === 'suburb' ? null : hover;
		});
	}
	function suburbClick(e: MouseEvent) {
		if (view !== 'suburbs') return;
		const pos = pointer(e);
		const s = pieceAt(pos.x, pos.y);
		if (!s) return;
		e.stopPropagation();
		onselectsuburb(s.p.suburb_id, districtSlug(s.p.district_id));
	}

	const railShapes = $derived(
		showRail && width
			? data.railLines.features.map((f, i) => ({ i, p: f.properties, d: zoomPath(f) ?? '' })).filter((r) => r.d)
			: []
	);

	// ---- Point layers: base positions once per resize, screen positions per frame -----
	const onScreenXY = (xy: [number, number], pad = 20) =>
		xy[0] > -pad && xy[0] < width + pad && xy[1] > -pad && xy[1] < height + pad;

	const stationBase = $derived(
		width ? data.stations.features.map((f, i) => ({ i, p: f.properties, base: projection(f.geometry.coordinates as [number, number])! })) : []
	);
	// Station icons: V/Line from state scale (a little later on phones); metro once zoomed in.
	// Icon size grows with zoom; names appear when there's room.
	const stationSize = $derived(k >= 12 ? 18 : k >= 4 ? 15 : 12);
	const stationPoints = $derived.by(() => {
		if (!showRail) return [];
		const narrow = width < 600;
		const out = [];
		for (const s of stationBase) {
			const metro = s.p.kind === 'metro';
			if (metro ? k < 2 : k < (narrow ? 1.8 : 1)) continue;
			const xy = transform.apply(s.base);
			if (!onScreenXY(xy)) continue;
			out.push({ ...s, xy, label: k >= (s.p.kind === 'regional' ? 3 : narrow ? 22 : 10) });
		}
		return out;
	});

	// Booth styling depends on the view and selected district only, so it's computed once per change
	const boothBase = $derived.by(() => {
		if (view !== 'booths' || !width) return [];
		return data.booths
			.map((b, i) => {
				// Colour by the selected district's count if the booth served it, else its first district
				const r = b.results.find((x) => x.slug === selectedSlug) ?? b.results[0];
				const votes = boothFormal(r);
				const lead = leadOf(r.tcp, r.fp);
				let color = lead ? leadFill(lead, data.results[r.slug]) : '#888';
				if (compare && compare.metric !== 'changed') {
					const prev = matchBooth(b, r.slug, compare.prev.booths);
					const swing = prev
						? swingBetween(compare.metric, prev.result.fp, compare.prev.results[r.slug], r.fp, data.results[r.slug])
						: null;
					color = swingFill(compare.metric, swing, compare.max);
				}
				return {
					i,
					b,
					r,
					base: projection([b.lon, b.lat])!,
					// Marker size ~ √votes so area tracks turnout
					size0: Math.max(5, Math.min(16, Math.sqrt(votes) / 4)),
					color,
					dim: !!selectedSlug && !b.results.some((x) => x.slug === selectedSlug)
				};
			})
			// Small booths drawn over big ones; selected booth last (on top)
			.sort((a, b) => (a.i === selectedBooth ? 1 : b.i === selectedBooth ? -1 : b.size0 - a.size0));
	});
	// Booths live in the composited path layer (positioned at drawT, moved with it during gestures):
	// ~1,650 markers would otherwise each be updated on every animation frame
	const boothPoints = $derived.by(() => {
		const boost = Math.min(1.6, 0.8 + Math.log2(drawT.k) * 0.12); // a little bigger as you zoom in
		const out = [];
		for (const b of boothBase) {
			const xy = drawT.apply(b.base);
			if (onScreenXY(xy, margin)) out.push({ ...b, xy, size: b.size0 * boost });
		}
		return out;
	});

	// One label per suburb per district (on its largest piece), only if it fits on screen
	const suburbLabelCandidates = $derived.by(() => {
		const best = new Map<string, (typeof visiblePieces)[number]>();
		for (const s of visiblePieces) {
			const key = `${s.p.district_id}:${s.p.suburb_id}`;
			const cur = best.get(key);
			if (!cur || s.area > cur.area) best.set(key, s);
		}
		return [...best.values()].filter((s) => Number.isFinite(s.centroid[0]));
	});
	const suburbLabels = $derived.by(() => {
		const minArea = 1400 / (k * k); // ≈ 37×37 px on screen
		const out = [];
		for (const s of suburbLabelCandidates) {
			if (s.area <= minArea) continue;
			const xy = transform.apply(s.centroid);
			if (onScreenXY(xy, 0)) out.push({ i: s.i, name: s.p.suburb_name, xy });
		}
		return out;
	});
	const districtLabels = $derived.by(() => {
		const out = [];
		for (const d of districts) {
			if (d.area * k * k <= 2600 || d.p.slug === selectedSlug) continue;
			const xy = transform.apply(d.centroid);
			if (onScreenXY(xy, 0)) out.push({ id: d.p.district_id, name: d.p.district_name, xy });
		}
		return out;
	});

	// ---- Zoom ----------------------------------------------------------------------
	let hasZoomed = false;
	let redrawFrame = 0;

	function scheduleRedraw() {
		if (redrawFrame) return;
		redrawFrame = requestAnimationFrame(() => {
			redrawFrame = 0;
			drawT = transform;
		});
	}

	function onZoom(t: ZoomTransform) {
		transform = t;
		// Re-project mid-gesture only when the cheap layer transform has drifted too far
		const s = t.k / drawT.k;
		const dx = Math.abs(t.x - s * drawT.x);
		const dy = Math.abs(t.y - s * drawT.y);
		if (s > 2 || s < 0.5 || dx > margin * 0.8 || dy > margin * 0.8) scheduleRedraw();
	}

	function go(t: ZoomTransform, animate = true) {
		if (!zoomBehavior) return;
		if (!hasZoomed || !animate) select(container).call(zoomBehavior.transform, t);
		else select(container).transition().duration(650).call(zoomBehavior.transform, t);
		hasZoomed = true;
	}

	function fitTransform([[x0, y0], [x1, y1]]: [number, number][], pad = 0.82) {
		const visibleHeight = Math.max(120, height - bottomInset);
		const scale = Math.min(MAX_ZOOM, pad / Math.max((x1 - x0) / width, (y1 - y0) / visibleHeight));
		return { scale, visibleHeight, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
	}

	/**
	 * Bring a district into view without ever zooming out: zoom in if it's too small to see well,
	 * otherwise keep the zoom level and only pan (and only if it isn't already fully visible).
	 */
	function focusBounds(bounds: [number, number][]) {
		if (!zoomBehavior || !width) return;
		const { scale, visibleHeight, cx, cy } = fitTransform(bounds);
		const cur = transform;
		const k2 = Math.max(cur.k, scale);
		const centred = zoomIdentity.translate(width / 2, visibleHeight / 2).scale(k2).translate(-cx, -cy);
		if (k2 > cur.k * 1.02 || !hasZoomed) return go(centred);
		const [[a0, a1], [b0, b1]] = [cur.apply(bounds[0]), cur.apply(bounds[1])];
		const fullyVisible = a0 >= 0 && a1 >= 0 && b0 <= width && b1 <= visibleHeight;
		if (!fullyVisible) go(centred);
	}

	/** Zoom back out to the whole state (only on an explicit reset) */
	export function resetZoom() {
		go(zoomIdentity);
	}

	export function zoomToMelbourne() {
		const a = projection(MELBOURNE[0])!;
		const b = projection(MELBOURNE[1])!;
		const { scale, visibleHeight, cx, cy } = fitTransform(
			[
				[Math.min(a[0], b[0]), Math.min(a[1], b[1])],
				[Math.max(a[0], b[0]), Math.max(a[1], b[1])]
			],
			0.95
		);
		go(zoomIdentity.translate(width / 2, visibleHeight / 2).scale(scale).translate(-cx, -cy));
	}

	onMount(() => {
		zoomBehavior = d3zoom<HTMLDivElement, unknown>()
			.scaleExtent([1, MAX_ZOOM])
			.on('start', (e) => {
				// A pan/pinch dismisses a tapped (sticky) tooltip on touch screens
				if (e.sourceEvent?.type === 'touchstart' || e.sourceEvent?.type === 'pointerdown') hover = null;
			})
			.on('zoom', (e) => onZoom(e.transform))
			.on('end', () => scheduleRedraw());
		select(container).call(zoomBehavior).on('dblclick.zoom', null);

		const ro = new ResizeObserver(([entry]) => {
			width = entry.contentRect.width;
			height = entry.contentRect.height;
		});
		ro.observe(container);
		return () => {
			ro.disconnect();
			cancelAnimationFrame(redrawFrame);
		};
	});

	// Bring the selected district into view when the selection (or map size / mobile sheet) changes.
	// Deselecting never zooms out; that's what the Reset view button is for.
	$effect(() => {
		if (!width || !zoomBehavior || !selected) return;
		const bounds = selected.bounds;
		void bottomInset;
		untrack(() => focusBounds(bounds));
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

</script>

<div
	class="map"
	bind:this={container}
	role="application"
	aria-label="Map of Victorian Legislative Assembly districts"
>
	<!-- Path layers in their own <svg>, moved during gestures with a CSS transform: the browser
	     composites it as one bitmap on the GPU instead of repainting thousands of paths per frame.
	     It extends `margin` px past each edge so panning doesn't reveal unpainted space. -->
	<!-- Clicking empty water deselects; keyboard users use Esc (handled in the layout) -->
	<div
		class="paths-layer"
		style:left="{-margin}px"
		style:top="{-margin}px"
		style:width="{width + 2 * margin}px"
		style:height="{height + 2 * margin}px"
		style:transform={layerTransform}
		style:transform-origin="{margin}px {margin}px"
	>
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<svg
		bind:this={svgEl}
		width={width + 2 * margin}
		height={height + 2 * margin}
		viewBox="{-margin} {-margin} {width + 2 * margin} {height + 2 * margin}"
		onclick={(e) => {
			if (e.target === svgEl) onselectdistrict(null);
			else suburbClick(e);
		}}
		onpointermove={suburbHover}
	>
			<!-- District fills -->
			<g class="districts">
				{#each districtShapes as d (d.p.district_id)}
					<path
						d={d.d}
						fill={districtFills.get(d.p.slug)}
						class:dim={selected && d.p.slug !== selectedSlug}
						role="button"
						tabindex="-1"
						aria-label={d.p.district_name}
						onclick={() => onselectdistrict(d.p.slug)}
						onkeydown={(e) => e.key === 'Enter' && onselectdistrict(d.p.slug)}
						onpointermove={(e) => view !== 'suburbs' && (hover = { kind: 'district', p: d.p, ...pointer(e) })}
						onpointerleave={(e) => e.pointerType === 'mouse' && (hover = null)}
					/>
				{/each}
			</g>

			<!-- Suburb pieces, clipped to their district -->
			{#if suburbChoropleth}
				<g class="suburbs filled grouped">
					{#each suburbChoropleth.fills as f (f.fill)}
						<path d={f.d} fill={f.fill} />
					{/each}
					<path class="mesh" d={suburbChoropleth.outline} />
					{#each highlightPieces as s (s.i)}
						<path class="highlight" d={s.d} />
					{/each}
				</g>
			{:else}
			<g class="suburbs" class:on-color={view !== 'booths'}>
				{#each visiblePieces as s (s.i)}
					<path
						d={s.d}
						fill="transparent"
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
			{/if}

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
							role="button"
							tabindex="-1"
							aria-label="{r.p.line} line"
							onkeydown={() => {}}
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
	</svg>
	</div>

	<!-- Point layers (stations, labels), positioned from the live zoom every frame -->
	<svg class="points-layer" {width} {height}>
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
							role="button"
							tabindex="-1"
							aria-label="{st.p.name} station"
							onkeydown={() => {}}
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
				{#each districtLabels as d (d.id)}
					<text class="district-label" x={d.xy[0]} y={d.xy[1]}>{d.name}</text>
				{/each}
				{#each suburbLabels as s (s.i)}
					<text class="suburb-label" x={s.xy[0]} y={s.xy[1]}>{s.name}</text>
				{/each}
				{#each stationPoints.filter((s) => s.label) as st (st.i)}
					<text class="station-label" x={st.xy[0] + stationSize / 2 + 3} y={st.xy[1]}>{st.p.name}</text>
				{/each}
			</g>
	</svg>

	{#if k > 1.01 || selectedSlug || highlightSuburb || selectedBooth != null}
		<button class="reset" onclick={onreset} title="Deselect and zoom out to the whole state">
			<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
				<path d="M3 8a5 5 0 1 0 1.6-3.7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
				<path d="M2.6 2.2v3.4H6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
			</svg>
			Reset view
		</button>
	{/if}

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
					{@const lead = leadOf(r.tcp, r.fp)}
					<span class="muted small">
						{data.indexBySlug.get(r.slug)?.name} District · election day{lead?.kind === 'fp' ? ' · first preferences' : ''}
					</span>
					{#each (lead?.shares ?? []).slice(0, lead?.kind === 'fp' ? 3 : 2) as sh (sh.id)}
						{@const c = candidate(r.slug, sh.id)}
						<span class="winner">
							<i style:background={partyColor(c?.partyCode ?? 'OTH')}></i>
							{c?.partyCode} {c?.name} · {sh.pct.toFixed(1)}% ({fmt.format(sh.votes)})
						</span>
					{/each}
					{#if compare && compare.metric !== 'changed'}
						{@const prev = matchBooth(hover.b, r.slug, compare.prev.booths)}
						{@const sw = prev
							? swingBetween(compare.metric, prev.result.fp, compare.prev.results[r.slug], r.fp, data.results[r.slug])
							: null}
						<span class="muted small">
							{sw == null
								? `No matching ${compare.prev.year} booth`
								: `${compare.metric} first-preference swing since ${compare.prev.year}: ${signed(sw)} pts`}
						</span>
					{/if}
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
					{@const lead = leadOf(hoverPiece.tcp, hoverPiece.fp, hoverPiece.tcpComplete)}
					<span class="muted small">
						Election-day {lead?.kind === 'fp' ? 'first preferences' : '2CP'} · {hoverPiece.booths.length} booth{hoverPiece.booths.length > 1 ? 's' : ''}
					</span>
					{#each (lead?.shares ?? []).slice(0, lead?.kind === 'fp' ? 3 : 2) as sh (sh.id)}
						{@const c = candidate(hoverPiece.slug, sh.id)}
						<span class="winner">
							<i style:background={partyColor(c?.partyCode ?? 'OTH')}></i>
							{c?.partyCode} {c?.name} · {sh.pct.toFixed(1)}%
						</span>
					{/each}
					{#if compare && compare.metric !== 'changed'}
						{@const sw = pieceSwing(hoverPiece.slug, hoverPiece.suburb_id)}
						<span class="muted small">
							{sw == null
								? `No booth here in ${compare.prev.year}`
								: `${compare.metric} first-preference swing since ${compare.prev.year}: ${signed(sw)} pts`}
						</span>
					{/if}
				{:else}
					<span class="muted small">No election-day booth in this part of the suburb</span>
				{/if}
			{:else if hoverResult && (hover.kind === 'district' || hover.kind === 'suburb')}
				{@const w = winnerOf(hoverResult)}
				{@const live = hoverResult.live}
				{#if w}
					<span class="winner">
						<i style:background={partyColor(w.partyCode)}></i>
						{live && !live.declared ? 'Leading: ' : ''}{w.partyCode} · {w.name}
						{#if hoverResult.tcp[0]}· {hoverResult.tcp[0].pct.toFixed(1)}% 2CP{/if}
					</span>
					<span class="muted">
						{fmt.format(hoverResult.formal)} formal votes{live?.turnoutPct != null ? ` · ${live.turnoutPct}% of enrolment counted` : ''}
					</span>
					{#if hover.kind === 'district' && view === 'districts' && underCounted(hoverResult, minCounted)}
						<span class="muted small">Not coloured: under {minCounted}% counted</span>
					{/if}
				{/if}
				{#if compare && hover.kind === 'district'}
					{@const before = winnerOf(compare.prev.results[hover.p.slug])}
					{#if compare.metric === 'changed'}
						<span class="muted small">
							{compare.prev.year}: {before?.partyCode}{w && before && w.partyCode !== before.partyCode
								? ` → ${live && !live.declared ? 'leading' : 'won'} by ${PARTY_LABELS[w.partyCode]}`
								: ' · no change'}
						</span>
					{:else}
						{@const sw = districtSwing(hover.p.slug)}
						<span class="muted small">
							{compare.metric} first-preference swing since {compare.prev.year}: {sw == null ? 'n/a' : `${signed(sw)} pts`}
						</span>
					{/if}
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
	.map {
		cursor: grab;
		touch-action: none;
	}
	.map:active {
		cursor: grabbing;
	}
	/* Moved with a CSS transform during gestures (no re-projection). Deliberately NOT promoted with
	   `will-change: transform`: Chrome mis-paints a promoted layer that extends past the map's
	   clipped edges (only a thin strip renders). Repainting is cheap now that the suburbs view draws
	   ~40 grouped paths rather than ~5,600 individual ones. */
	.paths-layer {
		position: absolute;
	}
	.paths-layer svg {
		display: block;
	}
	.points-layer {
		position: absolute;
		inset: 0;
		display: block;
		overflow: visible;
		pointer-events: none; /* only its markers take events; the paths below get the rest */
	}
	.points-layer :global(rect),
	.points-layer :global(use) {
		pointer-events: auto;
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
		opacity: 0.88;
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
		stroke: var(--ink);
		stroke-dasharray: none;
	}
	.suburbs:not(.filled) path:hover {
		fill: rgba(255, 255, 255, 0.35);
	}
	.suburbs.grouped path {
		pointer-events: none; /* hit-testing is done in JS for this layer */
	}
	.suburbs.grouped .mesh {
		fill: none;
		stroke: var(--surface);
		stroke-width: 0.5px;
		stroke-opacity: 0.7;
	}
	.suburbs.grouped .highlight {
		fill: rgba(255, 213, 74, 0.6);
		stroke: #8a6d00;
		stroke-width: 1.5px;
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
	.reset {
		position: absolute;
		top: 10px;
		right: 10px;
		z-index: 4;
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 7px 12px;
		min-height: 36px;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: var(--surface);
		color: var(--ink);
		font-size: 13px;
		font-weight: 600;
		box-shadow: 0 2px 10px rgba(0, 0, 0, 0.14);
		cursor: pointer;
	}
	.reset:hover {
		border-color: var(--ink-2);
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
