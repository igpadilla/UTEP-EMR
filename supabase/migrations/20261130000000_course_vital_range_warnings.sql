-- Per-course setting: should students see vital-sign range warnings (High / Low / Critical)
-- on the case copies they work in this course? Off for every course unless the instructor turns it on.
alter table public.courses
    add column vital_range_warnings boolean not null default false;

comment on column public.courses.vital_range_warnings is
    'When true, case charts in this course flag vital signs outside the normal ranges. Off by default.';
