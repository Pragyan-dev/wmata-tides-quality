import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

spec = importlib.util.spec_from_file_location(
    "build_snapshot", ROOT / "web_dashboard/build_snapshot.py"
)
snapshot = importlib.util.module_from_spec(spec)
spec.loader.exec_module(snapshot)


def prediction(route, hour, phase, minutes, counts):
    n, accurate, early = counts
    return {
        "route_id": route,
        "scheduled_hour": str(hour),
        "trip_phase": phase,
        "minutes_before_arrival": minutes,
        "predictions": str(n),
        "accurate_predictions": str(accurate),
        "early_predictions": str(early),
    }


def test_prediction_counts_roll_up_by_minutes_and_by_hour():
    by_minutes, by_hour = snapshot.prediction_counts(
        [
            prediction("D60", 8, "under_way", "0-3", (10, 9, 1)),
            prediction("D60", 9, "under_way", "0-3", (20, 15, 2)),
            prediction("D60", 9, "before_start", "12-30", (5, 4, 0)),
            prediction("C53", 9, "under_way", "3-6", (7, 7, 0)),
        ]
    )
    assert by_minutes == [
        ["C53", 1, 1, 7, 7, 0],
        ["D60", 0, 3, 5, 4, 0],
        ["D60", 1, 0, 30, 24, 3],
    ]
    assert by_hour == [["C53", 9, 7, 7, 0], ["D60", 8, 10, 9, 1], ["D60", 9, 25, 19, 2]]
