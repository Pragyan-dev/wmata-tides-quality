-- How accurate WMATA's own arrival predictions were, by route, scheduled hour, trip
-- phase, and minutes before arrival. Counts add up, so any roll-up is
-- sum(accurate_predictions) / sum(predictions).
--
-- One prediction is one stop on one trip in one 30-second poll of TripUpdates. It is
-- compared with the arrival inferred from vehicle positions, using WMATA's published
-- rule (macros/predictions.sql). A prediction is scored when:
--   the feed gave an arrival time for a stop after the trip's first stop
--   the same vehicle has an inferred arrival there that passes metrics_quality_level
--   the poll was 0 to 30 minutes before that arrival
--
-- The first stop is left out because the feed predicts a departure there, not an arrival.
--
-- trip_phase comes from the feed, not from inferred times. WMATA lists a trip's first
-- stop until the bus leaves it, so a poll that still lists it is 'before_start'.

-- updates is read twice. Without `not materialized`, DuckDB writes a full day of
-- predictions to temporary files first.
with updates as not materialized (
    select
        fetch_ts_utc,
        strptime(start_date, '%Y%m%d')::date as service_date,
        trip_id,
        vehicle_id,
        stop_sequence,
        arrival_time
    from {{ source('rt', 'trip_updates') }}
    where trip_id is not null
      and vehicle_id is not null
      and stu_schedule_relationship = 'SCHEDULED'
      {{ collection_window('fetch_ts_utc') }}
),

visits as (
    select
        v.service_date,
        v.trip_id,
        v.vehicle_id,
        v.stop_sequence,
        v.is_first_stop,
        hour(v.scheduled_arrival_ts) as scheduled_hour,
        v.actual_arrival_ts as actual_ts,
        v.arrival_method as time_method,
        v.arrival_gap_s as interpolation_gap_s,
        tc.* exclude (service_date, vehicle_id)
    from {{ ref('int_stop_visits_inferred') }} v
    join {{ ref('dq_trip_checks') }} tc
        on tc.service_date = v.service_date
        and tc.trip_id_performed = v.trip_id || '-' || v.vehicle_id
),

arrivals as (
    select
        service_date, trip_id, vehicle_id, stop_sequence, route_id, scheduled_hour,
        epoch(actual_ts) as arrival_epoch
    from visits
    where not is_first_stop and {{ metrics_filter() }}
),

-- Polls in which a trip's first stop was still listed.
before_start as (
    select u.service_date, u.trip_id, u.vehicle_id, u.fetch_ts_utc
    from updates u
    join visits v using (service_date, trip_id, vehicle_id, stop_sequence)
    where v.is_first_stop
),

scored as (
    select
        a.service_date,
        a.route_id,
        a.scheduled_hour,
        case when b.trip_id is null then 'under_way' else 'before_start' end as trip_phase,
        {{ prediction_bin('a.arrival_epoch - u.fetch_ts_utc') }} as minutes_before_arrival,
        a.arrival_epoch - u.arrival_time as error_s
    from updates u
    join arrivals a using (service_date, trip_id, vehicle_id, stop_sequence)
    left join before_start b using (service_date, trip_id, vehicle_id, fetch_ts_utc)
    where u.arrival_time is not null
      and a.arrival_epoch - u.fetch_ts_utc between 0 and 1800
),

outcomes as (
    select *, {{ prediction_outcome('minutes_before_arrival', 'error_s') }} as outcome
    from scored
)

select
    service_date,
    route_id,
    scheduled_hour,
    trip_phase,
    minutes_before_arrival,
    count(*) as predictions,
    count(*) filter (where outcome = 'accurate') as accurate_predictions,
    count(*) filter (where outcome = 'early') as early_predictions,
    count(*) filter (where outcome = 'late') as late_predictions,
    round(100.0 * avg((outcome = 'accurate')::int), 2) as accuracy_pct
from outcomes
group by all
