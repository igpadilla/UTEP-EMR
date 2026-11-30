alter table public.patient_templates
  add column if not exists patient_script text;
