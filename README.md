# Victorian State Election 2022 — district & suburb map

An interactive map of Victoria's 88 Legislative Assembly districts (2021 redivision, used at the 2022 election). Clicking a district shows the suburbs inside it, **clipped to the district boundary**, along with the full **distribution of preferences**.

Built with SvelteKit (Svelte 5), D3 (`d3-geo`, `d3-zoom`) and TopoJSON. It builds as a static site.

## Quick start

```sh
npm install
npm run data:fetch   # download boundaries + VEC results into data/raw/ (one-off, ~3 min)
npm run data         # build static/data/*.json from data/raw/
npm run dev
```

The generated files in `static/data/` are small (about 2 MB in total). Commit them if you don't want every developer to run the fetch.

## Features

- **Districts coloured by result:** hue is the winning party, and depth is the winner's two-candidate-preferred (2CP) share, from 50% (pale) to 75%+ (full colour).
- **Suburbs within districts:** each locality is intersected with each district. A suburb split between districts appears in each one, clipped, with the share of its area that falls in each.
- **District panel:**
  - 2CP bar.
  - First preferences.
  - Every count of the preference distribution. A thin bar on each count shows where the excluded candidate's ballots flowed.
  - The suburb list, plus a table view of the counts.
- **Search** by suburb or district. Picking a suburb highlights it and opens the district that holds most of it.
- **Linkable views:** `/district/<slug>`, for example `/district/brunswick`.
- Metro Melbourne quick zoom, a "show all suburbs" toggle, Esc to deselect, and light and dark themes.

## Data pipeline

| Script | What it does |
|---|---|
| `scripts/fetch-geo.mjs` | Downloads Vicmap Admin **Lower House districts** (`STATE_ASSEMBLY_2022`) and **Locality polygons** from the Vicmap Admin ArcGIS FeatureServer as GeoJSON |
| `scripts/fetch-results.mjs` | Downloads VEC 2022 district result pages, the official distribution-of-preferences pages, and VEC's *indicative full distributions* (xls/xlsx) |
| `scripts/build-geo.mjs` | Uses mapshaper to snap the layers, `-union` them into a flat mosaic, drop slivers smaller than 2,000 m² and fill the gaps they leave, rebuild the district outlines by dissolving the pieces, simplify, and write **one TopoJSON with shared arcs**, so suburb and district edges line up exactly. Validates 88 districts and area coverage |
| `scripts/build-results.mjs` | Parses first preferences, parties, enrolment and every distribution count into `results-2022.json`. Validates that each count sums to the formal vote, that two candidates remain at the end, that the 2CP leader is the elected member, and that every district joins to the geometry |

Outputs in `static/data/`:

- `vic-2022.topo.json`, with two layers:
  - `districts`: `district_id`, `district_name`, `slug`, `region`.
  - `suburbPieces`: `district_id`, `suburb_id`, `suburb_name`, `area_share`.
- `districts-index.json`: each district's suburb list, used by the panel and search.
- `results-2022.json`: keyed by district slug. See `DistrictResult` in `src/lib/data/types.ts`.

Tuning: set `SIMPLIFY` to change detail, e.g. `SIMPLIFY=15% npm run data:geo`. The default is 8%.

### Notes on the results data

- In 39 districts the official count stopped early. Either the winner had an absolute majority on first preferences (10 seats), or a winner emerged with three or more candidates still in. For these seats the app uses **VEC's indicative full distribution**, so every district shows its count down to the final two. The panel labels these seats.
- **Narracan** uses the January 2023 supplementary election, because the 2022 poll there failed.
- VEC's files contain a few name typos, for example "STAFFORD, Kelly" against "Kellie". The parser falls back to matching on surname plus the first three letters of the given name.

## Code map

```
src/lib/data/      types, loader (TopoJSON → GeoJSON), party colours
src/lib/map/ElectionMap.svelte   D3 projection + zoom; districts, clipped suburb pieces, labels, tooltip
src/lib/ui/        DistrictPanel, PreferenceFlow, Search, Legend
src/routes/        +layout.svelte holds the app; /district/[slug] selects a district
```

The map uses **geometric zoom**: paths are re-projected with the zoom applied and clipped to the viewport. It does not scale an SVG group, because at the 100×+ zoom needed for inner-city districts, state-wide paths overflow the browser's rasteriser.

## Attribution

- Boundaries: Vicmap Admin, Department of Energy, Environment and Climate Action (CC BY 4.0).
- Results: Victorian Electoral Commission (CC BY 4.0).
