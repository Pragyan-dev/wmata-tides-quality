# Running on a server

The collector and the nightly dashboard build run on one small Ubuntu 24.04 server. The unit files assume the user `azureuser` and the repo in `/home/azureuser/wmata`, with the data disk mounted at `data/`.

| File | What it does |
|---|---|
| `wmata.service` | Runs the collector. systemd restarts it 10 seconds after a crash and starts it at boot. |
| `wmata-nightly.service` | Runs `scripts/nightly_dashboard.py`, then `scripts/publish_dashboard.sh` if the build succeeded. It has a memory cap and the lowest CPU priority, so it cannot starve the collector. |
| `wmata-nightly.timer` | Starts the nightly build at 4:00 AM Eastern, one hour after the service day ends. |

Install the packages and units:

```sh
.venv/bin/pip install -c requirements-lock.txt requests gtfs-realtime-bindings pyarrow python-dotenv duckdb dbt-duckdb
sudo cp deploy/wmata*.service deploy/wmata-nightly.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now wmata wmata-nightly.timer
```

Check on it:

```sh
.venv/bin/python -m collector status
systemctl list-timers wmata-nightly.timer
journalctl -u wmata-nightly -n 30
```

The nightly build writes the finished site to `data/nightly/site/`. If the collector made under 95% of the day's polls, or any dbt test fails, nothing is published and the public site keeps its last good day.

Publishing adds one commit to the `gh-pages` branch. The server needs an SSH key of its own, added under the repo's Settings, Deploy keys, with write access. A deploy key can write to every branch, so protect `main` with a ruleset.

The nightly script does the same work as the Dagster job without its web server, which would take memory the collector needs. Dagster is still the way to run and inspect days on a laptop.
