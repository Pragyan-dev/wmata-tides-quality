{# WMATA's rule for an accurate arrival prediction (Metro Service Excellence Report
   definitions, July 2026, page 7). Each row: minutes before the actual arrival when the
   prediction was made, then how many seconds the bus may arrive before or after the
   predicted time. Predictions made more than 30 minutes before arrival are not scored. #}
{% macro prediction_bins() -%}
    {{ return([
        {'label': '0-3',   'from_s': 0,   'to_s': 180,  'early_s': 60,  'late_s': 60},
        {'label': '3-6',   'from_s': 180, 'to_s': 360,  'early_s': 90,  'late_s': 120},
        {'label': '6-12',  'from_s': 360, 'to_s': 720,  'early_s': 150, 'late_s': 210},
        {'label': '12-30', 'from_s': 720, 'to_s': 1800, 'early_s': 240, 'late_s': 360},
    ]) }}
{%- endmacro %}

{# Label of the time bin, or null outside 0 to 30 minutes. Exactly 3 minutes is '3-6';
   exactly 30 minutes is still '12-30'. #}
{% macro prediction_bin(seconds_before_arrival) -%}
    (case
        when {{ seconds_before_arrival }} < 0 or {{ seconds_before_arrival }} > 1800 then null
        {%- for bin in prediction_bins() %}
        {% if loop.last %}else{% else %}when {{ seconds_before_arrival }} < {{ bin.to_s }} then{% endif %} '{{ bin.label }}'
        {%- endfor %}
    end)
{%- endmacro %}

{# 'accurate', 'early' (the bus came sooner than allowed, so a rider who trusted the
   prediction misses it), or 'late'. error_s is actual minus predicted arrival. #}
{% macro prediction_outcome(bin_label, error_s) -%}
    (case {{ bin_label }}
        {%- for bin in prediction_bins() %}
        when '{{ bin.label }}' then
            case when {{ error_s }} < -{{ bin.early_s }} then 'early'
                 when {{ error_s }} > {{ bin.late_s }} then 'late'
                 else 'accurate' end
        {%- endfor %}
    end)
{%- endmacro %}
