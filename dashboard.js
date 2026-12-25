"use strict";

const byId = id => document.getElementById(id);
const labels = ["Loose", "Moderate", "Strict"];
const integer = new Intl.NumberFormat("en-US");
const count = value => integer.format(value);
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });
const shortCount = value => compact.format(value);
const visits = value => count(value) + (value === 1 ? " timepoint" : " timepoints");
const rate = (part, whole) => whole ? part / whole : null;
const percent = (value, digits = 1) => value === null ? "—" : (100 * value).toFixed(digits) + "%";
const escape = value => String(value).replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[character]);
const empty = message => '<p class="empty">' + escape(message) + '</p>';
const routeName = id => id + (snapshot.routes[id] ? " · " + snapshot.routes[id] : "");
const route = byId("route");
const stop = byId("stop");
const mapSurface = byId("stop-map");
const streetMap = streetMapProjection(stopMap);
mapSurface.innerHTML = chart(streetMap.width, streetMap.height, "WMATA routes and timepoint stops on a Washington region street map",
  '<g id="street-tiles" aria-hidden="true" data-source="https://tile.openstreetmap.org/{z}/{x}/{y}.png"></g>' +
  '<g id="route-path" role="img"></g><g id="stop-markers"></g>'
);
const scheduleTiles = setupStreetTiles(mapSurface.querySelector("svg"), streetMap, byId("map-status"));
const mapNavigation = setupMapNavigation(mapSurface, streetMap, scheduleTiles);

function aggregate(records, level, keyIndex) {
  const groups = new Map();
  const offset = 4 + 3 * level;
  for (const row of records) {
    const key = keyIndex === null ? "" : row[keyIndex];
    const total = groups.get(key) ?? { scheduled: 0, inferred: 0, eligible: 0, onTime: 0, early: 0 };
    total.scheduled += row[3];
    total.inferred += row[4];
    total.eligible += row[offset];
    total.onTime += row[offset + 1];
    total.early += row[offset + 2];
    groups.set(key, total);
  }
  return groups;
}

function metricCards(items) {
  return items.map(([label, value, explanation]) =>
    '<div class="kpi"><strong>' + escape(value) + '</strong><span>' + escape(label) + '</span>' +
    (explanation ? '<small>' + escape(explanation) + '</small>' : '') + '</div>'
  ).join("");
}

function chart(width, height, title, content) {
  return '<svg class="chart" viewBox="0 0 ' + width + ' ' + height +
    '" role="group" aria-label="' + escape(title) + '">' + content + '</svg>';
}

const hourName = hour => (hour % 12 || 12) + (hour < 12 ? " AM" : " PM");

function renderHours(records, level) {
  drawHours([...aggregate(records, level, 2)].map(([hour, value]) => [hour, value.eligible, value.onTime, value.early]), {
    chartId: "hour-chart", noteId: "hour-detail", enough: 30, units: "timepoints", describe: visits,
    late: "late", early: "early", mostLate: "Most late", mostEarly: "Most early",
    title: "Share of timepoints early and late by scheduled hour in Eastern time"
  });
}

// Rows are [hour, counted, good, early]. Late bars rise from the zero line and early bars
// drop from it, so both can be compared. Hours with fewer than `enough` counted are faded
// and never named as the peak.
function drawHours(rows, { chartId, noteId, enough, units, describe, late: lateWord, early: earlyWord, mostLate, mostEarly, title }) {
  const sinceThree = hour => (hour + 21) % 24; // a service day starts at 3 AM
  const hours = rows
    .filter(([, n]) => n)
    .sort(([a], [b]) => sinceThree(a) - sinceThree(b))
    .map(([hour, n, good, early]) => ({ hour, n, early: early / n, late: (n - good - early) / n }));
  const target = byId(chartId);
  const note = byId(noteId);
  if (!hours.length) {
    target.innerHTML = empty("No " + units + " to show for this selection.");
    note.textContent = "";
    return;
  }
  const highest = key => Math.max(...hours.map(item => item[key]));
  const tick = Math.max(highest("early"), highest("late")) > .5 ? .25 : .1;
  const above = Math.max(1, Math.ceil(highest("late") / tick));
  const below = Math.max(1, Math.ceil(highest("early") / tick));
  const width = 540, top = 10, plot = 200;
  const unit = plot / ((above + below) * tick);
  const zero = top + above * tick * unit;
  const step = (width - 51) / hours.length;
  const roomy = hours.length <= 8; // a full day has too many bars to label each one
  let content = "";
  for (let i = -below; i <= above; i++) {
    const y = zero - i * tick * unit;
    content += '<line class="grid' + (i ? "" : " zero") + '" x1="42" x2="534" y1="' + y + '" y2="' + y + '"/>' +
      '<text x="35" y="' + (y + 4) + '" text-anchor="end">' + Math.round(Math.abs(i * tick) * 100) + '%</text>';
  }
  hours.forEach(({ hour, n, early, late }, index) => {
    const x = 44 + step * (index + .5);
    const bar = (y, share, color) => '<rect x="' + (x - step * .32) + '" y="' + y + '" width="' + step * .64 +
      '" height="' + share * unit + '" fill="var(--' + color + ')"/>';
    const detail = hourName(hour) + ": " + percent(late) + " " + lateWord + ", " + percent(early) + " " + earlyWord + ", " + describe(n);
    content += '<g role="img" data-detail="' + escape(detail) + '" aria-label="' + escape(detail) + '"' +
      (n < enough ? ' opacity=".4"' : '') + '><title>' + escape(detail) + '</title>' +
      '<rect x="' + (x - step / 2) + '" y="' + top + '" width="' + step + '" height="' + plot + '" fill="transparent"/>' +
      bar(zero - late * unit, late, "brick") + bar(zero, early, "gold") + '</g>' +
      (roomy || hour % 3 === 0 ? '<text x="' + x + '" y="' + (top + plot + 24) + '" text-anchor="middle">' + hourName(hour) + '</text>' : '');
  });
  target.innerHTML = chart(width, top + plot + 30, title, content);

  const counted = hours.filter(item => item.n >= enough);
  const peak = key => counted.reduce((best, item) => item[key] > best[key] ? item : best);
  // In a partial-day snapshot the edge hours hold only late or early buses, so no peak is named.
  const summary = (!snapshot.day
    ? "The first and last hours are cut off by the collection window."
    : counted.length
    ? mostLate + ": " + hourName(peak("late").hour) + " (" + percent(peak("late").late) + "). " +
      mostEarly + ": " + hourName(peak("early").hour) + " (" + percent(peak("early").early) + ")."
    : "") +
    (counted.length < hours.length ? " Faded hours have fewer than " + count(enough) + " " + units + "." : "");
  note.textContent = summary.trim();
  target.onpointerover = event => {
    note.textContent = event.target.closest("[data-detail]")?.dataset.detail ?? summary.trim();
  };
  target.onpointerleave = () => { note.textContent = summary.trim(); };
}

function renderRoutes(records, level) {
  const groups = [...aggregate(records, level, 0)]
    .filter(([, item]) => item.eligible)
    .sort((a, b) => b[1].eligible - a[1].eligible).slice(0, 8);
  const header = '<div class="bar-row bar-heading"><span>Route</span><span>Outcome mix</span><span>On time</span><span>Counted</span></div>';
  byId("route-chart").innerHTML = groups.length ? header + groups.map(([id, value]) => {
    const parts = [value.onTime, value.early, value.eligible - value.onTime - value.early];
    const breakdown = parts.map(part => percent(rate(part, value.eligible)));
    const description = breakdown[0] + ' on time, ' + breakdown[1] + ' early, ' +
      breakdown[2] + ' late, ' + visits(value.eligible);
    return '<div class="bar-row"><button class="route-button" data-route="' + escape(id) +
      '" aria-label="Show ' + escape(routeName(id)) + ' on the map" title="' + escape(routeName(id)) + '">' +
      escape(id) + '</button><span class="stack" role="img" aria-label="' + description +
      '" title="' + description + '">' + breakdown.map((width, i) =>
        '<i class="' + ["on-time", "early", "late"][i] + '" style="width:' + width + '"></i>'
      ).join("") + '</span><span>' + breakdown[0] + '</span><span>' + count(value.eligible) + '</span></div>';
  }).join("") : empty("No timepoints to show for this selection.");
}

const checkUnits = { feed: "feed checks", ping: "bus positions", trip: "trips", stop_visit: "stop visits" };
const checkNames = {
  failed_fetch: "download failed",
  empty_feed: "response was empty",
  stale_feed: "data had not changed since the last check",
  missed_polls: "a scheduled check was missed",
  missing_position: "Bus position has no coordinates",
  outside_service_area: "Bus position is far outside the service area",
  impossible_speed: "Bus position implies an impossible speed",
  stale_ping: "Bus position is out of date",
  off_route: "Bus is more than 100 meters from its route",
  trip_not_in_static: "Trip is not in the schedule",
  stop_not_in_static: "Stop is not in the schedule",
  too_few_pings: "Trip has too few usable positions",
  coverage_gap: "Bus sent no position for over 2 minutes",
  overlaps_feed_gap: "Trip ran while the collector missed a check",
  cut_by_window: "Trip crosses the start or end of the service day",
  incomplete_timepoints: "Trip is missing a time for at least one timepoint",
  trip_has_impossible_speed: "Trip includes an impossible speed",
  trip_has_stale_ping: "Trip includes an out-of-date position",
  scheduled_trip_not_observed: "No bus was seen running a scheduled trip",
  no_inferred_visit: "No time could be measured at a stop",
  timepoint_no_inferred_visit: "No time could be measured at a timepoint"
};

// Feed checks are named "<feed>:<check>". A check added later still shows, under its own name.
function checkName(name) {
  const [check, feed] = name.split(":").reverse();
  const label = checkNames[check] ?? check.replaceAll("_", " ");
  return feed ? (feed === "trip_updates" ? "Trip updates feed: " : "Vehicle positions feed: ") + label : label;
}

function table(headers, body) {
  return '<div class="table-wrap"><table><thead><tr>' +
    headers.map(label => '<th scope="col">' + escape(label) + '</th>').join("") +
    '</tr></thead><tbody>' + body.map(cells => '<tr>' +
      cells.map(cell => '<td>' + escape(cell) + '</td>').join("") +
      '</tr>').join("") + '</tbody></table></div>';
}

function renderRoutePath(id) {
  const paths = snapshot.routeShapes?.[id] ?? [];
  const line = paths.map(points => "M " + points.map(([lat, lon]) => {
    const [x, y] = streetMap.project(lat, lon);
    return x.toFixed(2) + "," + y.toFixed(2);
  }).join(" ")).join(" ");
  const layer = byId("route-path");
  layer.innerHTML = line
    ? '<path class="route-outline" d="' + line + '"/><path class="route-line" d="' + line + '"/>'
    : "";
  layer.setAttribute("aria-label", "Scheduled path for " + routeName(id));
  layer.setAttribute("aria-hidden", String(!line));
  const legend = byId("map-route-legend");
  legend.hidden = !line;
  legend.textContent = line ? "Scheduled path for " + id : "";
}

function renderStops(records, level) {
  const groups = [...aggregate(records, level, 1)]
    .filter(([id, item]) => item.eligible && snapshot.stops[id])
    .sort((a, b) => b[1].eligible - a[1].eligible);
  const available = new Map(groups);
  byId("map-count").textContent = groups.length
    ? count(groups.length) + (groups.length === 1 ? " stop" : " stops")
    : "No stops to show";
  const priorStop = stop.value;
  stop.replaceChildren(new Option("Choose a stop", ""));
  for (const [id] of groups.slice().sort((a, b) => snapshot.stops[a[0]][0].localeCompare(snapshot.stops[b[0]][0]))) {
    stop.add(new Option(snapshot.stops[id][0] + " · " + id, id));
  }
  stop.value = available.has(priorStop) ? priorStop : "";
  stop.disabled = groups.length === 0;

  const points = groups.slice().reverse().map(([id, value]) => {
    const [name, lat, lon] = snapshot.stops[id];
    const [x, y] = streetMap.project(lat, lon);
    const otp = rate(value.onTime, value.eligible);
    const detail = name + ' · ' + percent(otp) + ' on time · ' + visits(value.eligible);
    return '<circle class="datum" data-stop="' + escape(id) + '" role="img" aria-label="' +
      escape(detail) + '" cx="' + x.toFixed(2) + '" cy="' + y.toFixed(2) + '" r="' +
      Math.min(8, 1.9 + Math.sqrt(value.eligible) * .48) + '" fill="' +
      (otp >= .75 ? "var(--blue)" : "var(--brick)") + '" fill-opacity=".78" stroke="#fff" stroke-width="1"><title>' +
      escape(detail) + '</title></circle>';
  }).join("");
  byId("stop-markers").innerHTML = points;
  byId("stop-table").innerHTML = groups.length ? table(["Stop", "Counted", "On time"], groups.slice(0, 7).map(([id, value]) => [
    snapshot.stops[id][0], count(value.eligible), percent(rate(value.onTime, value.eligible))
  ])) : empty("No stops to show for this selection.");
  updateStop(available);
  renderRoutePath(route.value);
  mapNavigation.refresh(route.value);
  stop.onchange = () => {
    updateStop(available);
    mapNavigation.reveal(mapSurface.querySelector(".datum.selected"));
  };
  mapSurface.onclick = event => {
    const id = event.target.closest("[data-stop]")?.dataset.stop;
    if (id) {
      stop.value = id;
      updateStop(available);
    }
  };
}

function updateStop(groups) {
  const selected = groups.get(stop.value);
  byId("stop-detail-title").textContent = selected ? snapshot.stops[stop.value][0] : "Stop details";
  byId("stop-detail").textContent = selected ?
    visits(selected.eligible) + " · " + percent(rate(selected.onTime, selected.eligible)) + " on time" :
    "Choose a stop on the map or from the list.";
  mapSurface.querySelectorAll("[data-stop]").forEach(dot => {
    dot.classList.toggle("selected", dot.dataset.stop === stop.value);
  });
}

function renderHeadways(id) {
  const [pairs, bunched, frequent, onTime, ratio] = snapshot.headways[id] ?? [0, 0, 0, 0, null];
  let typicalGap = "No gaps to compare.";
  if (ratio !== null) {
    const difference = Math.round(ratio * 100) - 100;
    if (ratio < 0) typicalGap = "The later-scheduled bus typically left first.";
    else if (difference === 0) typicalGap = "About as long as scheduled.";
    else typicalGap = Math.abs(difference) + "% " + (difference < 0 ? "shorter" : "longer") + " than scheduled.";
  }
  byId("headway-scope").textContent = (id ? routeName(id) : "All routes") + " · Moderate quality";
  byId("headway-kpis").innerHTML = metricCards([
    ["Bus gaps measured", count(pairs), "The same bus can contribute at several stops."],
    ["Bunching rate", percent(rate(bunched, pairs)), pairs
      ? count(bunched) + " of " + count(pairs) + " gaps were under 2 minutes."
      : "No gaps to compare."],
    ["Gaps within the limit", percent(rate(onTime, frequent)), frequent
      ? count(onTime) + " of " + count(frequent) + " gaps between buses scheduled up to 12 minutes apart."
      : "No measured gaps between buses scheduled up to 12 minutes apart."],
    ["Typical gap vs. schedule", percent(ratio, 0), typicalGap]
  ]);
  byId("headway-comparison").hidden = Boolean(id);
  if (id) return;

  const enough = 30; // one bunched pair would dominate the rate on routes with fewer gaps
  const ranked = Object.entries(snapshot.headways)
    .filter(([key, [n]]) => key && n >= enough)
    .sort(([, a], [, b]) => b[1] / b[0] - a[1] / a[0]).slice(0, 10);
  byId("bunching-note").textContent = "The " + ranked.length + " routes with the highest rates, among routes with at least " +
    enough + " measured gaps. Choose a route to see it on the map.";
  if (!ranked.length) {
    byId("bunching").innerHTML = empty("No route has enough bus gaps to compare.");
    return;
  }
  byId("bunching").innerHTML = rankTable(ranked, [pairs, bunched], "Bunched", "Gaps", count);
}

// Routes with their share of flagged records, longest bar first, under the all-route share.
// `ranked` holds [route, [counted, flagged]], already sorted.
function rankTable(ranked, all, flaggedLabel, countedLabel, format) {
  const highest = Math.max(ranked[0][1][1] / ranked[0][1][0], rate(all[1], all[0])) || 1;
  const row = (label, name, [n, b], average) => '<div class="rank-row' + (average ? " average" : "") + '">' + label +
    '<span class="rank-name">' + escape(name) + '</span><span class="stack" aria-hidden="true"><i class="on-time" style="width:' +
    percent(b / n / highest) + '"></i></span><strong>' + percent(b / n) + '</strong><span class="rank-count">' +
    format(b) + ' of ' + format(n) + '</span></div>';
  return '<div class="rank-row rank-heading"><span>Route</span><span class="rank-name"></span><span></span><span>' + flaggedLabel +
    '</span><span class="rank-count">' + countedLabel + '</span></div>' +
    row("<span>All</span>", "Every route", all, true) +
    ranked.map(([key, values]) => row('<button class="route-button" data-route="' + escape(key) + '" aria-label="Show ' +
      escape(routeName(key)) + ' on the map">' + escape(key) + '</button>', snapshot.routes[key] ?? "", values)).join("");
}

// WMATA's own figure for the quarter, from its Service Excellence Report (FY2027 Q1).
const officialPredictions = "WMATA reported 88.8% for all buses, July to September 2026.";
const minuteBins = ["0–3", "3–6", "6–12", "12–30"];

// Rows of snapshot.predictions are [route, phase, minutes, predictions, accurate, early].
function renderPredictions(id) {
  const chosen = snapshot.predictions.filter(row => !id || row[0] === id);
  const total = rows => rows.reduce((sum, row) => sum.map((value, i) => value + row[3 + i]), [0, 0, 0]);
  const [n, accurate, early] = total(chosen);
  const phases = [0, 1].map(phase => chosen.filter(row => row[1] === phase));
  const [before, after] = phases.map(rows => { const [all, good] = total(rows); return rate(good, all); });
  byId("predictions-scope").textContent = (id ? routeName(id) : "All routes") + " · Moderate quality · " + count(n) + " predictions";
  byId("prediction-kpis").innerHTML = metricCards([
    ["Accurate predictions", percent(rate(accurate, n)), officialPredictions],
    ["Bus came too soon", percent(rate(early, n)), "A rider who trusted the prediction could miss the bus."],
    ["Bus came too late", percent(rate(n - accurate - early, n)), "The rider waited longer than the rule allows."],
    ["Accurate before the trip starts", percent(before), after === null
      ? "No predictions after the first stop."
      : percent(after) + " once the bus has left its first stop."]
  ]);

  const outcomes = ([all, good, soon]) => {
    const shares = [good, soon, all - good - soon].map(part => percent(rate(part, all)));
    const description = shares[0] + " accurate, " + shares[1] + " too soon, " + shares[2] + " too late, " + count(all) + " predictions";
    return '<span class="stack" role="img" aria-label="' + description + '" title="' + description + '">' +
      shares.map((width, i) => '<i class="' + ["on-time", "early", "late"][i] + '" style="width:' + width + '"></i>').join("") +
      '</span><span>' + shares[0] + '</span><span>' + shortCount(all) + '</span>';
  };
  byId("prediction-minutes").innerHTML = n ? phases.map((rows, phase) => {
    const bins = minuteBins.map((label, bin) => [label, total(rows.filter(row => row[2] === bin))]).filter(([, [all]]) => all);
    return '<h4 class="bar-group">' + ["Before the bus leaves its first stop", "After it leaves"][phase] + '</h4>' + (bins.length
      ? '<div class="bar-row bar-heading"><span>Minutes</span><span>Outcome mix</span><span>Accurate</span><span>Counted</span></div>' +
        bins.map(([label, values]) => '<div class="bar-row"><span>' + label + '</span>' + outcomes(values) + '</div>').join("")
      : empty("No predictions to show."));
  }).join("") : empty("No predictions to show for this selection.");

  const hours = new Map();
  for (const [key, hour, ...values] of snapshot.predictionHours) {
    if (id && key !== id) continue;
    hours.set(hour, (hours.get(hour) ?? [0, 0, 0]).map((value, i) => value + values[i]));
  }
  // One bus reaching one stop is scored in up to 60 polls, so these floors are about 17 and
  // 85 arrivals.
  drawHours([...hours].map(([hour, values]) => [hour, ...values]), {
    chartId: "prediction-hours", noteId: "prediction-hour-detail", enough: 1000, units: "predictions",
    describe: value => count(value) + " predictions", late: "too late", early: "too soon",
    mostLate: "Most often too late", mostEarly: "Most often too soon",
    title: "Share of inaccurate predictions by scheduled hour in Eastern time"
  });

  byId("prediction-comparison").hidden = Boolean(id);
  if (id) return;
  const enough = 5000;
  const routes = new Map();
  for (const [key, , , all, good] of snapshot.predictions) {
    const [counted, wrong] = routes.get(key) ?? [0, 0];
    routes.set(key, [counted + all, wrong + all - good]);
  }
  const ranked = [...routes].filter(([, [counted]]) => counted >= enough)
    .sort(([, a], [, b]) => b[1] / b[0] - a[1] / a[0]).slice(0, 10);
  byId("prediction-routes-note").textContent = "The " + ranked.length + " routes with the highest share of inaccurate predictions, among routes with at least " +
    count(enough) + " scored. Choose a route to see it on the map.";
  byId("prediction-routes").innerHTML = ranked.length
    ? rankTable(ranked, [n, n - accurate], "Inaccurate", "Predictions", shortCount)
    : empty("No route has enough predictions to compare.");
}

function renderQuality(records, id) {
  const all = labels.map((_, index) => aggregate(records, index, null).get(""));
  const loose = all[0]?.eligible ?? 0;
  const header = '<div class="sensitivity-row sensitivity-heading"><span>Filter</span><span>Timepoints kept</span><span>On time</span></div>';
  byId("sensitivity").innerHTML = header + labels.map((label, i) => {
    const value = all[i];
    const n = value?.eligible ?? 0;
    const share = percent(rate(n, loose));
    return '<div class="sensitivity-row"><strong>' + label + '</strong><div><span class="stack" role="img" aria-label="' +
      (loose ? share + ' kept' : 'No timepoints') + '"><i class="on-time" style="width:' +
      (loose ? share : "0%") + '"></i></span><small>' + count(n) + ' · ' + share +
      ' kept</small></div><strong>' + percent(rate(value?.onTime, n), 2) + '</strong></div>';
  }).join("");
  const strict = all[2]?.eligible ?? 0;
  if (strict && loose) {
    const shift = 100 * (all[2].onTime / strict - all[0].onTime / loose);
    byId("quality-insight").textContent = 'Strict keeps ' + percent(rate(strict, loose)) +
      ' of the timepoints in Loose. The on-time rate moves by ' + (shift >= 0 ? "+" : "−") +
      Math.abs(shift).toFixed(2) + ' percentage points.';
  } else {
    byId("quality-insight").textContent = "This selection has no Strict timepoints to compare.";
  }

  const checks = new Map();
  for (const [key, level, name, checked, flagged] of snapshot.checks) {
    if (id && key !== id) continue;
    const check = checks.get(level + ":" + name) ?? { level, name, checked: 0, flagged: 0 };
    check.checked += checked;
    check.flagged += flagged;
    checks.set(level + ":" + name, check);
  }
  const top = [...checks.values()].filter(value => value.checked)
    .sort((a, b) => b.flagged / b.checked - a.flagged / a.checked).slice(0, 7);
  byId("check-table").innerHTML = top.length
    ? '<table><thead><tr><th scope="col">Check</th><th scope="col">Flagged</th></tr></thead><tbody>' +
      top.map(item => '<tr><td>' + escape(checkName(item.name)) + '<small>' + count(item.flagged) + ' of ' +
        count(item.checked) + ' ' + checkUnits[item.level] + '</small></td><td>' +
        percent(rate(item.flagged, item.checked)) + '</td></tr>').join("") + '</tbody></table>'
    : empty("No checks for this route.");
}

// The page's main question, answered for all routes from the day's own numbers.
function renderAnswer() {
  const [loose, , strict] = labels.map((_, level) => aggregate(snapshot.timepoints, level, null).get(""));
  if (!loose?.eligible || !strict?.eligible) {
    byId("answer").textContent = "There is not enough data on this day to say.";
    return;
  }
  const before = rate(loose.onTime, loose.eligible);
  const after = rate(strict.onTime, strict.eligible);
  const points = 100 * Math.abs(after - before);
  const verdict = points < .5 ? "Barely." : points < 2 ? "A little." : "Yes.";
  byId("answer").innerHTML = '<strong>' + verdict + '</strong> Buses were ' + percent(before) +
    ' on time using all the measured data, and ' + percent(after) + ' after the strictest quality filter removed ' +
    percent(1 - strict.eligible / loose.eligible, 0) + ' of it.';
  byId("answer-note").textContent = "All routes, " + (snapshot.day ? "one day of service, " : "") + visits(loose.eligible) + ".";
}

function render() {
  const id = route.value;
  const level = Number(document.querySelector('input[name="level"]:checked').value);
  const records = id ? snapshot.timepoints.filter(row => row[0] === id) : snapshot.timepoints;
  const total = aggregate(records, level, null).get("") ??
    { scheduled: 0, inferred: 0, eligible: 0, onTime: 0, early: 0 };
  byId("kpis").innerHTML = metricCards([
    ["On-time performance", percent(rate(total.onTime, total.eligible))],
    ["Early, over 2 minutes", percent(rate(total.early, total.eligible))],
    ["Late, over 7 minutes", percent(rate(total.eligible - total.onTime - total.early, total.eligible))],
    ["Timepoints counted", count(total.eligible)],
    ["Timepoints with a measured time", percent(rate(total.inferred, total.scheduled))]
  ]);
  renderHours(records, level);
  renderRoutes(records, level);
  renderStops(records, level);
  renderHeadways(id);
  renderPredictions(id);
  renderQuality(records, id);
}

if (snapshot.day) {
  const { date, coverage } = snapshot.day;
  byId("data-date").dateTime = date;
  byId("data-date").textContent = new Date(date + "T12:00:00Z").toLocaleDateString("en-US",
    { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
  byId("data-window").textContent = "Full service day, 3 AM to 3 AM ET · " + coverage + "% of feed checks succeeded";
}
for (const id of Object.keys(snapshot.routes).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
  route.add(new Option(routeName(id), id));
}
route.addEventListener("change", render);
document.querySelectorAll('input[name="level"]').forEach(input => input.addEventListener("change", render));
for (const id of ["route-chart", "bunching", "prediction-routes"]) {
  byId(id).addEventListener("click", event => {
    const button = event.target.closest("[data-route]");
    if (button) {
      route.value = button.dataset.route;
      render();
      byId("stops").scrollIntoView({ block: "start" });
      mapSurface.focus({ preventScroll: true });
    }
  });
}
renderAnswer();
render();
