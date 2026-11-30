-- get_sim_patients also returns the identity and contact fields the front desk verifies, and the patient script.
-- Only people playing a patient, or running the sim, get the script: the rest must ask the patient.
-- expected_insurance_plan_id stays out: it is the front desk answer key.
drop function if exists public.get_sim_patients(uuid);

create function public.get_sim_patients(p_sim_id uuid)
returns table (id uuid, patient_id uuid, first_name text, last_name text,
               age integer, sex text, chief_complaint text, clinical_baseline jsonb,
               date_of_birth date, phone_number text, email text, address text,
               emergency_contact_name text, emergency_contact_phone text, patient_script text)
language sql stable security definer set search_path = '' as $$
    select distinct t.id, t.patient_id, t.first_name, t.last_name,
           t.age, t.sex, t.chief_complaint, t.clinical_baseline,
           t.date_of_birth, t.phone_number, t.email, t.address,
           t.emergency_contact_name, t.emergency_contact_phone,
           case when private.can_manage_sim(p_sim_id)
                  or private.sim_role(p_sim_id) in ('patient_actor', 'observer')
                then t.patient_script end
    from public.simulation_encounters se
    join public.patient_templates t on t.id = se.template_id
    where se.simulation_id = p_sim_id
      and (private.is_sim_participant(p_sim_id) or private.can_manage_sim(p_sim_id));
$$;
revoke all on function public.get_sim_patients(uuid) from public, anon;
grant execute on function public.get_sim_patients(uuid) to authenticated;
