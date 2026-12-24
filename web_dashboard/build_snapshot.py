"""Build the web dashboard's aggregate data from the validated Power BI exports."""

import csv
import json
from collections import defaultdict
from pathlib import Path
from statistics import median

import duckdb

HERE = Path(__file__).resolve().parent
EXPORTS = HERE.parent / "data" / "powerbi"
WAREHOUSE = EXPORTS.parent / "warehouse.duckdb"
LEVELS = ("loose", "moderate", "strict")
PHASES = ("before_start", "under_way")
MINUTES = ("0-3", "3-6", "6-12", "12-30")


def rows(exports, name):
    with (exports / f"{name}.csv").open(newline="", encoding="utf-8") as source:
        return list(csv.DictReader(source))


def simplify_shape(points):
    """Keep bends within about six meters of the original shape near Washington, DC."""
    projected = [(lon * 86_600, lat * 111_200) for lat, lon in points]
    keep = {0, len(points) - 1}
    segments = [(0, len(points) - 1)]
    while segments:
        start, end = segments.pop()
        x, y = projected[start]
        dx = projected[end][0] - x
        dy = projected[end][1] - y
        length_squared = dx * dx + dy * dy
        farthest = None
        max_distance_squared = 6**2
        for index in range(start + 1, end):
            offset_x = projected[index][0] - x
            offset_y = projected[index][1] - y
            along = 0.0
            if length_squared:
                along = (offset_x * dx + offset_y * dy) / length_squared
                along = max(0.0, min(1.0, along))
            distance_squared = (offset_x - along * dx) ** 2 + (offset_y - along * dy) ** 2
            if distance_squared > max_distance_squared:
                farthest = index
                max_distance_squared = distance_squared
        if farthest is not None:
            keep.add(farthest)
            segments.extend([(start, farthest), (farthest, end)])
    return [[round(lat, 5), round(lon, 5)] for lat, lon in (points[i] for i in sorted(keep))]


def route_shapes(warehouse, route_ids, service_dates):
    """Read the scheduled shapes from the same service dates and GTFS versions as the metrics."""
    with duckdb.connect(str(warehouse), read_only=True) as con:
        paths = con.execute(
            """
            with routes as (
                select distinct s.route_id, s.feed_version, t.shape_id
                from intermediate.int_scheduled_trips s
                join staging.stg_gtfs__trips t using (feed_version, trip_id)
                where s.service_date in (select unnest(?)::date)
                  and s.route_id in (select unnest(?))
            )
            select route_id, list([shape_pt_lat, shape_pt_lon] order by shape_pt_sequence)
            from routes
            join staging.stg_gtfs__shapes using (feed_version, shape_id)
            group by route_id, feed_version, shape_id
            having count(*) >= 2
            order by route_id, feed_version, shape_id
            """,
            [sorted(service_dates), sorted(route_ids)],
        ).fetchall()
    shapes = defaultdict(list)
    for route_id, points in paths:
        shapes[route_id].append(simplify_shape(points))
    return shapes


def prediction_counts(records):
    """Prediction, accurate, and early counts by route, phase, and minutes before arrival,
    and by route and hour. Two small lists instead of every combination, to keep the page light."""
    by_minutes = defaultdict(lambda: [0] * 3)
    by_hour = defaultdict(lambda: [0] * 3)
    for row in records:
        route = row["route_id"]
        phase = PHASES.index(row["trip_phase"])
        minutes = MINUTES.index(row["minutes_before_arrival"])
        values = [
            int(row[name]) for name in ("predictions", "accurate_predictions", "early_predictions")
        ]
        for counts in (
            by_minutes[(route, phase, minutes)],
            by_hour[(route, int(row["scheduled_hour"]))],
        ):
            for i, value in enumerate(values):
                counts[i] += value
    return (
        [[*key, *counts] for key, counts in sorted(by_minutes.items())],
        [[*key, *counts] for key, counts in sorted(by_hour.items())],
    )


def build_snapshot(exports=EXPORTS, warehouse=WAREHOUSE):
    """Publish counts and public stop coordinates, without individual trip or ping records."""
    timepoints = defaultdict(lambda: [0] * 10)
    service_dates = set()
    for row in rows(exports, "fact_timepoint_events"):
        service_dates.add(row["service_date"])
        key = (row["route_id"], row["stop_id"], int(row["scheduled_hour"]))
        counts = timepoints[key]
        counts[0] += 1
        eligible = [
            bool(row["actual_ts"]),
            row["passes_moderate"] == "true",
            row["passes_strict"] == "true",
        ]
        for level, include in enumerate(eligible):
            if include:
                offset = 1 + 3 * level
                counts[offset] += 1
                counts[offset + 1] += row["is_on_time"] == "true"
                counts[offset + 2] += row["is_early"] == "true"

    sensitivity = rows(exports, "dq_otp_sensitivity")
    for level, reference in enumerate(sensitivity):
        offset = 1 + 3 * level
        assert reference["filter_level"] == LEVELS[level]
        assert sum(v[offset] for v in timepoints.values()) == int(reference["timepoint_events"])
        assert sum(v[offset + 1] for v in timepoints.values()) == int(reference["on_time_events"])

    headways = defaultdict(list)
    for row in rows(exports, "fact_headways"):
        headways[row["route_id"]].append(row)
        headways[""].append(row)
    headway_counts = {}
    for route, group in headways.items():
        frequent = [row for row in group if row["is_frequent"] == "true"]
        headway_counts[route] = [
            len(group),
            sum(row["is_bunched"] == "true" for row in group),
            len(frequent),
            sum(row["is_headway_on_time"] == "true" for row in frequent),
            median(float(row["headway_ratio"]) for row in group if row["headway_ratio"]),
        ]

    predictions, prediction_hours = prediction_counts(rows(exports, "prediction_accuracy"))

    stop_ids = {key[1] for key in timepoints}
    route_ids = (
        {key[0] for key in timepoints} | set(headways) | {row[0] for row in predictions}
    ) - {""}
    return {
        "routes": {
            row["route_id"]: row["route_long_name"]
            for row in rows(exports, "dim_routes")
            if row["route_id"] in route_ids
        },
        "routeShapes": route_shapes(warehouse, route_ids, service_dates),
        "stops": {
            row["stop_id"]: [row["stop_name"], float(row["stop_lat"]), float(row["stop_lon"])]
            for row in rows(exports, "dim_stops")
            if row["stop_id"] in stop_ids and row["stop_lat"] and row["stop_lon"]
        },
        "timepoints": [[*key, *counts] for key, counts in timepoints.items()],
        "headways": headway_counts,
        "predictions": predictions,
        "predictionHours": prediction_hours,
        "checks": [
            [
                row["route_id"],
                row["check_level"],
                row["check_name"],
                int(row["n_checked"]),
                int(row["n_flagged"]),
            ]
            for row in rows(exports, "data_quality")
        ],
    }


def write_snapshot(
    exports=EXPORTS, warehouse=WAREHOUSE, out=HERE / "dist" / "snapshot.js", day=None
):
    """Write snapshot.js. `day` is {"date", "coverage"} for a full service day; the page
    shows it in the header. Without it the page keeps the dates typed in index.html."""
    snapshot = build_snapshot(exports, warehouse)
    if day:
        snapshot["day"] = day
    payload = json.dumps(snapshot, ensure_ascii=True, separators=(",", ":"))
    Path(out).write_text(f"const snapshot = {payload};\n", encoding="utf-8")


if __name__ == "__main__":
    write_snapshot()
