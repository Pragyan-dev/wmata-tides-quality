"""Build the web dashboard for one finished service day.

    .venv/bin/python scripts/nightly_dashboard.py [--date 2026-12-23]

Steps, stopping at the first failure so the last good site stays in place:
    1. Check that the collector made at least 95% of the day's polls.
    2. Unpack the static GTFS schedule.
    3. Run dbt build (models and tests) on that day's files only.
    4. Export the metrics to CSV.
    5. Write the finished site to data/nightly/site/.

A service day runs from 3:00 AM to 3:00 AM America/New_York, as in the Dagster job.
scripts/publish_dashboard.sh puts the site online. deploy/ has the systemd timer that
runs both on the server.
"""

import argparse
import json
import os
import shutil
import subprocess
import sys
from datetime import date, datetime, time, timedelta
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "scripts"), str(ROOT / "web_dashboard")]

from build_snapshot import write_snapshot  # noqa: E402
from export_powerbi import export_all  # noqa: E402

from collector import config  # noqa: E402
from collector.load_static import load_static  # noqa: E402

NIGHTLY = config.DATA_DIR / "nightly"
FEEDS = ("vehicle_positions", "trip_updates")
DAY_STARTS = time(3)


def service_window(day: date) -> tuple[datetime, datetime]:
    """3 AM to 3 AM local time. Handles 23 and 25 hour days."""
    return tuple(
        datetime.combine(d, DAY_STARTS, config.AGENCY_TZ) for d in (day, day + timedelta(days=1))
    )


def last_finished_day(now: datetime) -> date:
    return (now.astimezone(config.AGENCY_TZ) - timedelta(hours=DAY_STARTS.hour)).date() - timedelta(
        days=1
    )


def coverage_pct(fetch_log: Path, start: datetime, end: datetime) -> float:
    """Successful polls as a share of expected polls, for whichever feed did worse."""
    after, before = start.timestamp(), end.timestamp()
    ok = dict(
        duckdb.execute(
            """
            select feed, count(*) from read_csv(?, header = true, all_varchar = true)
            where http_status = '200'
              and cast(fetch_ts_utc as bigint) >= ? and cast(fetch_ts_utc as bigint) < ?
            group by feed
            """,
            [str(fetch_log), after, before],
        ).fetchall()
    )
    expected = (before - after) / config.POLL_SECONDS
    return round(100 * min(ok.get(feed, 0) for feed in FEEDS) / expected, 1)


def link_inputs(day: date, work: Path) -> Path:
    """A data folder holding links to this day's files only.

    dbt reads every file under data_dir, so pointing it at the full archive would get
    slower every day. The day after is included because the window ends at 3 AM.
    """
    inputs = work / "input"
    for feed in FEEDS:
        (inputs / "parsed" / feed).mkdir(parents=True)
        for d in (day, day + timedelta(days=1)):
            source = config.PARSED_DIR / feed / f"date={d}"
            if source.exists():
                (inputs / "parsed" / feed / source.name).symlink_to(source.resolve())
    for name in ("static", "logs"):
        (inputs / name).symlink_to((config.DATA_DIR / name).resolve())
    return inputs


def run_dbt(inputs: Path, warehouse: Path, start: datetime, end: datetime, threads: int) -> None:
    dbt_vars = {
        "data_dir": str(inputs),
        "collected_after": start.isoformat(),
        "collected_before": end.isoformat(),
    }
    work = warehouse.parent
    subprocess.run(
        [str(Path(sys.executable).parent / "dbt"), "build", "--profiles-dir", ".",
         "--threads", str(threads), "--vars", json.dumps(dbt_vars),
         "--target-path", str(work / "target"), "--log-path", str(work / "logs")],
        cwd=ROOT / "dbt_project",
        env={**os.environ, "WMATA_DUCKDB_PATH": str(warehouse)},
        check=True,
    )  # fmt: skip


def replace_dir(new: Path, current: Path) -> None:
    old = current.with_name(current.name + ".old")
    shutil.rmtree(old, ignore_errors=True)
    if current.exists():
        current.rename(old)
    new.rename(current)
    shutil.rmtree(old, ignore_errors=True)


def build(day: date, min_coverage: float, threads: int) -> Path:
    start, end = service_window(day)
    if datetime.now(config.AGENCY_TZ) < end:
        raise SystemExit(f"{day} is not finished: it ends at {end:%Y-%m-%d %H:%M %Z}")
    coverage = coverage_pct(config.FETCH_LOG, start, end)
    print(f"{day}: {coverage}% of polls collected", flush=True)
    if coverage < min_coverage:
        raise SystemExit(f"under {min_coverage}%, so the dashboard keeps its last good day")

    work = NIGHTLY / "work"
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir(parents=True)
    load_static()
    warehouse = work / "warehouse.duckdb"
    run_dbt(link_inputs(day, work), warehouse, start, end, threads)

    exports = NIGHTLY / "exports" / str(day)
    export_all(str(warehouse), exports)
    site = work / "site"
    shutil.copytree(ROOT / "web_dashboard" / "dist", site)
    write_snapshot(
        exports, warehouse, site / "snapshot.js", {"date": str(day), "coverage": coverage}
    )
    replace_dir(site, NIGHTLY / "site")
    shutil.rmtree(work)  # the warehouse can be rebuilt from the raw files
    print(f"site for {day} written to {NIGHTLY / 'site'}")
    return NIGHTLY / "site"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--date", type=date.fromisoformat, help="default: last finished day")
    parser.add_argument("--min-coverage", type=float, default=95.0)
    parser.add_argument("--threads", type=int, default=2)
    args = parser.parse_args()
    day = args.date or last_finished_day(datetime.now(config.AGENCY_TZ))
    build(day, args.min_coverage, args.threads)


if __name__ == "__main__":
    main()
