# WMATA Bus Reliability

From the project root, run `python3 -m http.server 8765 --bind 127.0.0.1 --directory web_dashboard/dist` and open [the local dashboard](http://127.0.0.1:8765/). It uses static HTML, CSS, JavaScript, and an aggregate snapshot.

The snapshot uses pings collected on November 6, 2026 from 11:00 to 14:00 Eastern time. It comes from the same dbt outputs as the Power BI report. The route filter applies across the dashboard. The quality filter changes on-time performance and stop results. The headway and prediction extracts use Moderate quality observations.

To rebuild the same dashboard snapshot from the pipeline output, run these commands from the project root.

```sh
scripts/build_snapshot.sh
.venv/bin/python scripts/export_powerbi.py
.venv/bin/python web_dashboard/build_snapshot.py
```

The last command checks the eligible and on-time counts for each quality level against the sensitivity export. It writes route, stop, and hour aggregates to `dist/snapshot.js`. The site also includes public stop names and coordinates, route headway summaries, and quality check counts. For a different collection window, update the dates in `dist/index.html` before publishing.

The Stops map requests visible OpenStreetMap tiles at the current zoom level and projects GTFS stop coordinates onto the same map. An internet connection is required for the tiles. [OpenStreetMap tile policy](https://operations.osmfoundation.org/policies/tiles/), [Report a basemap issue](https://www.openstreetmap.org/fixthemap)

Choose a route to highlight its scheduled paths and frame them with the observed stops. The paths come from the GTFS schedule versions for the dates in the dashboard snapshot. Use the zoom buttons and drag the map to explore, or focus the map and use the arrow keys to pan. Full region resets the view without changing the filters.

The dashboard draws on TransitMatters' route-first explorer and King County Metro's system and route performance views. [TransitMatters Data Dashboard](https://dashboard.transitmatters.org/), [King County Metro rider dashboard](https://kingcounty.gov/en/dept/metro/about/data-and-reports/performance-reports)
