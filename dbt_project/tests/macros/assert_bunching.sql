-- Known answers for bunching at the default threshold (120 s). Returns a row for every
-- case that is wrong. A negative headway means the later-scheduled bus left first.

with cases as (
    select 0 as actual_headway_s, true as expected
    union all select 119, true
    union all select 120, false
    union all select -119, true
    union all select -120, false
    -- Route C83, 2026-12-23: one bus ran an hour late, the other left 28 minutes before it.
    union all select -1689, false
)

select *
from cases
where {{ is_bunched('actual_headway_s') }} <> expected
