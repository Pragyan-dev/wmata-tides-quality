import csv
import importlib.util
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

ROOT = Path(__file__).resolve().parent.parent
ET = ZoneInfo("America/New_York")

spec = importlib.util.spec_from_file_location("nightly", ROOT / "scripts/nightly_dashboard.py")
nightly = importlib.util.module_from_spec(spec)
spec.loader.exec_module(nightly)


def write_log(path, start, polls, failed_trip_updates=0):
    with path.open("w", newline="") as f:
        out = csv.writer(f)
        out.writerow(["fetch_ts_utc", "feed", "http_status"])
        for i in range(polls):
            ts = int(start.timestamp()) + 30 * i
            out.writerow([ts, "vehicle_positions", 200])
            out.writerow([ts, "trip_updates", 503 if i < failed_trip_updates else 200])


def test_last_finished_day_changes_at_3_am():
    assert nightly.last_finished_day(datetime(2026, 12, 24, 2, 59, tzinfo=ET)) == date(2026, 12, 22)
    assert nightly.last_finished_day(datetime(2026, 12, 24, 3, 0, tzinfo=ET)) == date(2026, 12, 23)


def test_coverage_uses_the_worse_feed(tmp_path):
    start, end = nightly.service_window(date(2026, 12, 23))
    write_log(tmp_path / "f.csv", start, 2880, failed_trip_updates=288)
    assert nightly.coverage_pct(tmp_path / "f.csv", start, end) == 90.0


def test_coverage_expects_fewer_polls_on_a_23_hour_day(tmp_path):
    # Clocks go forward on March 14, 2027, inside the March 13 service day.
    start, end = nightly.service_window(date(2027, 3, 13))
    write_log(tmp_path / "f.csv", start, 23 * 120)
    assert nightly.coverage_pct(tmp_path / "f.csv", start, end) == 100.0


def test_low_coverage_keeps_the_last_good_site(tmp_path, monkeypatch):
    start, _ = nightly.service_window(date(2026, 11, 6))
    write_log(tmp_path / "f.csv", start, 100)
    (tmp_path / "nightly" / "site").mkdir(parents=True)
    (tmp_path / "nightly" / "site" / "index.html").write_text("good")
    monkeypatch.setattr(nightly.config, "FETCH_LOG", tmp_path / "f.csv")
    monkeypatch.setattr(nightly, "NIGHTLY", tmp_path / "nightly")
    with pytest.raises(SystemExit, match="last good day"):
        nightly.build(date(2026, 11, 6), 95.0, 1)
    assert (tmp_path / "nightly" / "site" / "index.html").read_text() == "good"


def test_unfinished_day_is_refused():
    with pytest.raises(SystemExit, match="not finished"):
        nightly.build(datetime.now(ET).date(), 0, 1)


def test_inputs_hold_only_the_two_dates_of_the_window(tmp_path, monkeypatch):
    for d in ("2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"):
        for feed in nightly.FEEDS:
            (tmp_path / "parsed" / feed / f"date={d}").mkdir(parents=True)
    monkeypatch.setattr(nightly.config, "PARSED_DIR", tmp_path / "parsed")
    monkeypatch.setattr(nightly.config, "DATA_DIR", tmp_path)
    inputs = nightly.link_inputs(date(2026, 12, 23), tmp_path / "work")
    found = sorted(p.name for p in (inputs / "parsed" / "trip_updates").iterdir())
    assert found == ["date=2026-12-23", "date=2026-12-24"]


def test_existing_site_is_replaced(tmp_path):
    for name, text in (("site", "old"), ("new", "new")):
        (tmp_path / name).mkdir()
        (tmp_path / name / "x").write_text(text)
    nightly.replace_dir(tmp_path / "new", tmp_path / "site")
    assert (tmp_path / "site" / "x").read_text() == "new"
    assert [p.name for p in tmp_path.iterdir()] == ["site"]
