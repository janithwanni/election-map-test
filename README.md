# Victorian State Elections 2022 & 2026 — district & suburb map

An interactive map of Victoria's 88 Legislative Assembly districts (2021 redivision, used at the 2022 and 2026 elections). It shows the 2026 count (provisional on election night), the final 2022 results, and a **Compare** mode for what changed. Clicking a district shows the suburbs inside it, **clipped to the district boundary**, along with the full **distribution of preferences**.

Built with SvelteKit (Svelte 5), D3 (`d3-geo`, `d3-zoom`) and TopoJSON. It builds as a static site.

## Quick start

```sh
npm install
npm run data:fetch   # download boundaries, VEC results and rail data into data/raw/ (one-off, ~5 min, ~600 MB)
npm run data         # build static/data/*.json from data/raw/ (needs GDAL's ogr2ogr for the rail step)
npm run dev
```

**Updating the 2026 count** (election night and the days after): `npm run data:live` re-downloads every district's live results from VEC and rebuilds `results-2026.json` and `booths-2026.json`. Then redeploy (`npm run deploy`). The deployed site caches these two files for only 60 seconds (`static/_headers`).

**Automatic updates:** `npm run live` does both on a loop: every 10 minutes (`-- --every=5` to change) it re-fetches the count and redeploys only if a result changed, stopping once all 88 seats are declared (`-- --no-deploy` just refreshes `static/data`). Keep it running in a terminal on a machine logged in to Wrangler. Open pages check `results-2026.json` every minute while the tab is visible and redraw in place when there's a new count, without losing the selected district or zoom.

The generated files in `static/data/` are small (about 2 MB in total). Commit them if you don't want every developer to run the fetch.

## Features

**Election: 2022 · 2026 · Compare.** Chooses the results shown. 2026 is the default. The choice is kept in the URL (`?year=2022`, `?year=compare&swing=GRN`).

- **2026 (provisional):** while VEC is counting, each seat is coloured by the candidate *leading* the 2CP counted so far, or the first-preference leader where no 2CP count is in yet. The toolbar shows VEC's latest update time, and each district shows how much of its enrolment has been counted and whether it has been declared. The distribution of preferences appears once VEC publishes it.
  - *Grey out seats under N% counted* (Options, districts view): leaves undeclared seats with less than N% of enrolment counted uncoloured, so an early lead doesn't look like a result. Kept in the URL (`?counted=20`).
- **Compare (2022 → 2026):** "Colour by" picks
  - *Seats changing hands* (districts view): seats where the 2026 leader's party differs from the 2022 winner's, in full colour; others pale.
  - *Swing to <party>* (every view): change in the party's share of first preferences, shown in the party's colour for a swing towards it and brown for a swing against (purple for One Nation, whose orange is close to brown). The scale fits the data (95th-percentile district swing, rounded up to 5 points). In the suburbs view both years use election-day booths in each suburb. In the booths view each 2026 booth is compared with the same voting centre in 2022 (matched by name, else within 300 m).
  - The district panel adds a 2022 → 2026 section: who held the seat and who leads now, the 2CP swing when the final pair is the same parties, and first preferences by party in both years. Suburb and booth cards show the same table.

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
| `scripts/build-geo.mjs` | Uses mapshaper to snap the layers and `-union` them into a flat mosaic. It then merges boundary slivers (see below), rebuilds the district outlines by dissolving the pieces, simplifies, and writes **one TopoJSON with shared arcs**, so suburb and district edges line up exactly. Validates 88 districts and area coverage (each within 1% of the official area) |
| `scripts/fetch-rail.mjs` | Streams the Department of Transport *Public Transport Lines and Stops* GeoJSON (every mode, about 500 MB) |
| `scripts/build-rail.mjs` | Filters to metro and V/Line trains with `ogr2ogr`, merges platform stops into 320 stations, and dissolves thousands of GTFS trip shapes into one simplified path per line. Writes `rail.topo.json` (about 0.2 MB) |
| `scripts/build-booths.mjs` | Joins VEC's per-booth 2CP pages, first preferences by polling place, and the 2022 voting-centre locations file (lat/long). Places each booth in its suburb using the full-detail locality polygons, then checks that booth 2CP totals add up to each district's ordinary-vote total. Writes `booths-2022.json` |
| `scripts/fetch-results-2026.mjs` | Downloads VEC's live 2026 district pages, first preferences by voting centre, the 2CP-by-voting-centre spreadsheets and the 2026 voting locations. Re-downloads everything on each run (`--cached` to skip files on disk) |
| `scripts/build-results-2026.mjs` | Builds `results-2026.json` (first preferences, 2CP counted so far, leading/declared candidate, count status) and `booths-2026.json` (booths that have reported). Places 2026 booths using the 2022 voting-centre coordinates (matched by name, then venue). The 2026 locations file has no coordinates, so a booth at a new venue is placed at the centre of the suburb in its address and flagged `approx` |
| `scripts/build-results.mjs` | Parses first preferences, parties, enrolment and every distribution count into `results-2022.json`. Validates that each count sums to the formal vote, that two candidates remain at the end, that the 2CP leader is the elected member, and that every district joins to the geometry |

Outputs in `static/data/`:

- `vic-2022.topo.json`, with two layers:
  - `districts`: `district_id`, `district_name`, `slug`, `region`.
  - `suburbPieces`: `district_id`, `suburb_id`, `suburb_name`, `area_share`.
- `districts-index.json`: each district's suburb list, used by the panel and search.
- `results-2022.json`: keyed by district slug. See `DistrictResult` in `src/lib/data/types.ts`.

Tuning: set `SIMPLIFY` to change detail, e.g. `SIMPLIFY=15% npm run data:geo`. The default is 8%.

### Boundary slivers

The district and locality layers were digitised separately. Where a district boundary is meant to follow a suburb boundary (a road, a river), the two lines can sit tens of metres apart, and the overlay produces long thin strips. One example is a 40 m strip of West Melbourne along the Yarra that fell "in" Albert Park. A piece counts as a sliver if it is smaller than 2,000 m², or if it is a thin strip holding a tiny share of its suburb: under 30 m wide and under 5% of the suburb, or under 45 m wide and under 1%. Each sliver is merged into a neighbour, preferring:

1. **The same suburb across the district line.** The district edge moves onto the suburb edge, so suburbs aren't split by noise.
2. **Otherwise, the same district.** The suburb edge moves onto the district edge.

Wider strips are kept. A 40–50 m strip is often a real row of house lots: the Camberwell houses on the south side of Toorak Rd are in Ashwood district, while the rest of Camberwell is in Hawthorn. Run with `DEBUG_SLIVERS=1` to list every merge over 20,000 m².

### Notes on results by suburb

VEC doesn't publish results by suburb, so suburb figures are an approximation built from booths:

- **Only election-day ("ordinary") votes can be placed on the map.** VEC reports early, postal and absent votes only as district-wide totals. These made up about half or more of all votes in 2022; in Brunswick, for example, election-day votes were 36% of the total. Early voters may lean differently from election-day voters.
- **Booth results show where people voted, not where they live.** A booth also draws voters from neighbouring suburbs.
- **Results are grouped by suburb piece** (the part of a suburb inside one district), not by whole suburb. A suburb split between, say, an ALP-v-GRN district and an ALP-v-LIB district can't sensibly have one combined 2CP. First preferences, though, are also summed **by party** across the whole suburb.
- About 1,070 of 5,648 suburb pieces contain a booth. The rest show as "no booth", mostly small rural localities and slivers of split suburbs.
- 41 booth results (2022) come from shared booths whose venue sits just outside the district they're reported for. These aren't attributed to a suburb.
- In Hawthorn, Kew, Mulgrave and Shepparton, VEC's booth-level 2CP count used a different pair of candidates from the final distribution. The panel notes this.
- Narracan's booths have 2CP results but no first preferences, because of its supplementary election.

### Notes on the 2026 provisional count

- VEC publishes first preferences and an indicative 2CP count on election night; the distribution of preferences comes later. Until a seat is declared, "winner" means the candidate leading the 2CP counted so far.
- Early in the count most counted votes are election-day and postal votes, which can lean differently from the final result. 2026 vote shares and district-level swings are labelled "counted so far".
- VEC's 2CP-by-voting-centre pages were down on election night. Booth 2CP comes from VEC's 2CP spreadsheet where it has been filled in. Booths and suburbs without a 2CP count are shaded by their first-preference leader and marked `*` in the lists.
- Booth tables sometimes give a hyphenated surname cut at the hyphen ("MURPHY" for "MURPHY-GINGER, Faith"). The parser accepts a unique surname prefix.
- One Nation (`ONP`) has its own colour from 2026. The Libertarian Party (formerly Liberal Democrats, `LDP`) is now purple, so it isn't confused with One Nation's orange.

### Notes on the 2022 results data

- In 39 districts the official count stopped early. Either the winner had an absolute majority on first preferences (10 seats), or a winner emerged with three or more candidates still in. For these seats the app uses **VEC's indicative full distribution**, so every district shows its count down to the final two. The panel labels these seats.
- **Narracan** uses the January 2023 supplementary election, because the 2022 poll there failed.
- VEC's files contain a few name typos, for example "STAFFORD, Kelly" against "Kellie". The parser falls back to matching on surname plus the first three letters of the given name.

## Code map

```
src/lib/data/      types, loader (TopoJSON → GeoJSON, both years), party colours and swing scales, booth → suburb aggregation, booth matching and party swings (booths.ts)
src/lib/map/ElectionMap.svelte   D3 projection + zoom; districts, clipped suburb pieces, labels, tooltip
src/lib/ui/        DistrictPanel, SuburbResults, BoothResults, PartySwing (2022 v 2026 table), PreferenceFlow, Search, Legend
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
