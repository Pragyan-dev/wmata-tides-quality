-- Known answers for WMATA's prediction accuracy rule at the edge of every bin.
-- Returns a row for every case that is wrong.

with cases(seconds_before_arrival, error_s, expected_bin, expected_outcome) as (
    values
        (-1, 0, null, null),
        (0, 60, '0-3', 'accurate'),
        (179, 61, '0-3', 'late'),
        (179, -60, '0-3', 'accurate'),
        (179, -61, '0-3', 'early'),
        (180, 120, '3-6', 'accurate'),
        (180, 121, '3-6', 'late'),
        (359, -90, '3-6', 'accurate'),
        (359, -91, '3-6', 'early'),
        (360, 210, '6-12', 'accurate'),
        (360, 211, '6-12', 'late'),
        (719, -150, '6-12', 'accurate'),
        (719, -151, '6-12', 'early'),
        (720, 360, '12-30', 'accurate'),
        (720, 361, '12-30', 'late'),
        (1800, -240, '12-30', 'accurate'),
        (1800, -241, '12-30', 'early'),
        (1801, 0, null, null)
),

scored as (
    select *, {{ prediction_bin('seconds_before_arrival') }} as bin from cases
)

select *
from scored
where bin is distinct from expected_bin
   or {{ prediction_outcome('bin', 'error_s') }} is distinct from expected_outcome
