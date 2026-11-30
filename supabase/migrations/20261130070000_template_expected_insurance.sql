-- Adds expected insurance plan to patient templates so instructors can set
-- the correct plan and the grade modal can compare it against what was recorded.

alter table public.patient_templates
    add column if not exists expected_insurance_plan_id text null;
