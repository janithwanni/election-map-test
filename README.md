# Victorian State Election 2022 — district & suburb map

An interactive map of Victoria's 88 Legislative Assembly districts (2021 redivision, used at the 2022 election). Clicking a district shows the suburbs inside it, **clipped to the district boundary**, along with the full **distribution of preferences**.

Built with SvelteKit (Svelte 5), D3 (`d3-geo`, `d3-zoom`) and TopoJSON. It builds as a static site.

## Quick start

```sh
npm install
npm run data:fetch   # download boundaries, VEC results and rail data into data/raw/ (one-off, ~5 min, ~600 MB)
npm run data         # build static/data/*.json from data/raw/ (needs GDAL's ogr2ogr for the rail step)
npm run dev
```

The generated files in `static/data/` are small (about 2 MB in total). Commit them if you don't want every developer to run the fetch.

## Features

**Results by: Districts · Suburbs · Booths.** The switch at the top changes both the map colouring and the side panel. The choice is kept in the URL (`/district/brunswick?view=booths`).

| View | Map | Panel |
|---|---|---|
| **Districts** | Districts coloured by winner and 2CP margin | District 2CP, first preferences, full preference distribution, suburb list |
| **Suburbs** | Suburb pieces coloured by their election-day booth totals | Selected suburb card, results-by-suburb list, then the district result |
| **Booths** | Every voting centre as a diamond sized by votes and coloured by leader | Selected booth card (2CP and first preferences per candidate), booth list, then the district result |

- **Districts coloured by result:** hue is the winning party, and depth is the winner's two-candidate-preferred (2CP) share, from 50% (pale) to 75%+ (full colour).
- **Suburbs within districts:** each locality is intersected with each district. A suburb split between districts appears in each one, clipped, with the share of its area that falls in each.
- **District panel:**
  - 2CP bar.
  - First preferences.
  - Every count of the preference distribution. A thin bar on each count shows where the excluded candidate's ballots flowed.
  - The suburb list, plus a table view of the counts.
- **Train lines and stations:** metro lines are solid and V/Line lines dashed, drawn in neutral ink so they never read as a party colour. Stations are train-badge icons: dark for metro, purple for V/Line. V/Line stations show at every zoom; metro stations appear once you zoom in. This is the *current* network from Department of Transport open data, not the 2022 one.
- **Results by suburb:** set "Colour by" to *Suburb (election-day booths)*, or open a district's *Results by suburb* list, or pick a suburb. Each election-day voting centre is placed in the suburb it sits in, and its counts are added up per **suburb piece** (suburb ∩ district). The panel's suburb card shows each district's 2CP at those booths, a booth-by-booth list, and first preferences by party summed across the whole suburb. Booth markers (diamonds) can be switched on as a separate layer.
- **Search** by suburb or district. Picking a suburb highlights it and opens the district that holds most of it.
- **Linkable views:** `/district/<slug>`, for example `/district/brunswick`.
- **Mobile-friendly:** stacked toolbar, an Options drawer, a collapsible legend, pinch-zoom, and tap for station or line names. District details open in a bottom sheet you can expand; the map centres the selected district above it.
- Metro Melbourne quick zoom, a "show all suburbs" toggle, Esc to deselect, and light and dark themes.

## Deploying to Cloudflare

The site builds to static files (`build/`), served by a Cloudflare Worker with static assets (`wrangler.jsonc`):

```sh
npx wrangler login    # once
npm run deploy        # vite build + wrangler deploy
npm run cf:preview    # run the production build locally under the Cloudflare runtime
```

- **Routing:** `not_found_handling: "single-page-application"` serves `index.html` for client-side routes like `/district/brunswick`.
- **Caching:** `static/_headers` caches hashed `_app/immutable/*` files for a year and `/data/*.json` for a day.
- **Builds from Git** (Workers Builds or Pages): build command `npm run build`, output directory `build`, Node 22 (`.node-version`). The generated `static/data/*.json` files are committed, so CI doesn't need the 600 MB raw downloads or GDAL.

## Data pipeline

| Script | What it does |
|---|---|
| `scripts/fetch-geo.mjs` | Downloads Vicmap Admin **Lower House districts** (`STATE_ASSEMBLY_2022`) and **Locality polygons** from the Vicmap Admin ArcGIS FeatureServer as GeoJSON |
| `scripts/fetch-results.mjs` | Downloads VEC 2022 district result pages, the official distribution-of-preferences pages, and VEC's *indicative full distributions* (xls/xlsx) |
| `scripts/build-geo.mjs` | Uses mapshaper to snap the layers, `-union` them into a flat mosaic, drop slivers smaller than 2,000 m² and fill the gaps they leave, rebuild the district outlines by dissolving the pieces, simplify, and write **one TopoJSON with shared arcs**, so suburb and district edges line up exactly. Validates 88 districts and area coverage |
| `scripts/fetch-rail.mjs` | Streams the Department of Transport *Public Transport Lines and Stops* GeoJSON (every mode, about 500 MB) |
| `scripts/build-rail.mjs` | Filters to metro and V/Line trains with `ogr2ogr`, merges platform stops into 320 stations, and dissolves thousands of GTFS trip shapes into one simplified path per line. Writes `rail.topo.json` (about 0.2 MB) |
| `scripts/build-booths.mjs` | Joins VEC's per-booth 2CP pages, first preferences by polling place, and the 2022 voting-centre locations file (lat/long). Places each booth in its suburb using the full-detail locality polygons, then checks that booth 2CP totals add up to each district's ordinary-vote total. Writes `booths-2022.json` |
| `scripts/build-results.mjs` | Parses first preferences, parties, enrolment and every distribution count into `results-2022.json`. Validates that each count sums to the formal vote, that two candidates remain at the end, that the 2CP leader is the elected member, and that every district joins to the geometry |

Outputs in `static/data/`:

- `vic-2022.topo.json`, with two layers:
  - `districts`: `district_id`, `district_name`, `slug`, `region`.
  - `suburbPieces`: `district_id`, `suburb_id`, `suburb_name`, `area_share`.
- `districts-index.json`: each district's suburb list, used by the panel and search.
- `results-2022.json`: keyed by district slug. See `DistrictResult` in `src/lib/data/types.ts`.

Tuning: set `SIMPLIFY` to change detail, e.g. `SIMPLIFY=15% npm run data:geo`. The default is 8%.

### Notes on results by suburb

VEC doesn't publish results by suburb, so suburb figures are an approximation built from booths:

- **Only election-day ("ordinary") votes can be placed on the map.** VEC reports early, postal and absent votes only as district-wide totals. These made up about half or more of all votes in 2022; in Brunswick, for example, election-day votes were 36% of the total. Early voters may lean differently from election-day voters.
- **Booth results show where people voted, not where they live.** A booth also draws voters from neighbouring suburbs.
- **Results are grouped by suburb piece** (the part of a suburb inside one district), not by whole suburb. A suburb split between, say, an ALP-v-GRN district and an ALP-v-LIB district can't sensibly have one combined 2CP. First preferences, though, are also summed **by party** across the whole suburb.
- About 1,070 of 5,648 suburb pieces contain a booth. The rest show as "no booth", mostly small rural localities and slivers of split suburbs.
- 31 booth results come from shared booths whose venue sits just outside the district they're reported for. These aren't attributed to a suburb.
- In Hawthorn, Kew, Mulgrave and Shepparton, VEC's booth-level 2CP count used a different pair of candidates from the final distribution. The panel notes this.
- Narracan's booths have 2CP results but no first preferences, because of its supplementary election.

### Notes on the results data

- In 39 districts the official count stopped early. Either the winner had an absolute majority on first preferences (10 seats), or a winner emerged with three or more candidates still in. For these seats the app uses **VEC's indicative full distribution**, so every district shows its count down to the final two. The panel labels these seats.
- **Narracan** uses the January 2023 supplementary election, because the 2022 poll there failed.
- VEC's files contain a few name typos, for example "STAFFORD, Kelly" against "Kellie". The parser falls back to matching on surname plus the first three letters of the given name.

## Code map

```
src/lib/data/      types, loader (TopoJSON → GeoJSON), party colours, booth → suburb aggregation (booths.ts)
src/lib/map/ElectionMap.svelte   D3 projection + zoom; districts, clipped suburb pieces, labels, tooltip
src/lib/ui/        DistrictPanel, SuburbResults, PreferenceFlow, Search, Legend
src/routes/        +layout.svelte holds the app; /district/[slug] selects a district
```

### Map behaviour and performance

- **Zoom rules:** selecting a district zooms in (or pans) to it but never zooms out. Deselecting (×, Esc, clicking the water) leaves the zoom alone. Only **Reset view** (top-right of the map) or **Whole state** zooms back out.
- **Two transforms:** `transform` is the live zoom; `drawT` is the zoom the paths were last projected at. During a gesture or animation the path layer is moved with one CSS transform (no re-projection). Paths are re-projected when the gesture ends, or mid-gesture if the scale changes more than 2× or the pan exceeds the pre-drawn margin.
- **Re-projection is lean:** d3's adaptive resampling and antimeridian pre-clipping are turned off (neither is needed for Victoria), points closer than about 0.7 px are dropped, and coordinates are rounded to 1 decimal place.
- **Suburbs view:** about 5,600 pieces are merged into one path per (quantised) fill colour plus one boundary path. The suburb under the pointer is found in JS (bounding box, then `geoContains`).
- **Precomputed state:** fills, booth styles and point base positions are computed once per view or selection, never per frame. Booth markers move with the path layer.
- **No `will-change` on the path layer:** Chrome mis-paints a promoted layer that extends past the map's clipped edges.
- **Measured** with Playwright and 4× CPU throttling: the 95th-percentile frame while zooming is about 18 ms in every view (it was 69–280 ms). Selecting districts, suburbs and booths causes no long tasks.

The map uses **geometric zoom**: paths are re-projected with the zoom applied and clipped to the viewport. It does not scale an SVG group, because at the 100×+ zoom needed for inner-city districts, state-wide paths overflow the browser's rasteriser.

## Attribution

- Boundaries: Vicmap Admin, Department of Energy, Environment and Climate Action (CC BY 4.0).
- Train lines and stations: Department of Transport and Planning, *Public Transport Lines and Stops* (CC BY 4.0).
- Results: Victorian Electoral Commission (CC BY 4.0).
