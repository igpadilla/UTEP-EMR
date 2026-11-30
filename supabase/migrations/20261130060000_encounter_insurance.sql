-- Adds insurance plan tracking to simulation encounters.

alter table public.simulation_encounters
    add column if not exists insurance_plan_id text null;

-- Front desk or instructor can record the patient's insurance plan.
create or replace function public.set_encounter_insurance(
    p_encounter_id uuid,
    p_plan_id      text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_enc record;
begin
    if not private.is_active_account() then
        raise exception 'Account is inactive.';
    end if;

    select * into v_enc from public.simulation_encounters where id = p_encounter_id;
    if not found then
        raise exception 'Encounter not found.';
    end if;

    if private.sim_role(v_enc.simulation_id) is distinct from 'front_desk'
       and not private.can_manage_sim(v_enc.simulation_id) then
        raise exception 'Only front desk participants can update insurance.';
    end if;

    if not exists (
        select 1 from public.simulations
        where id = v_enc.simulation_id and status = 'active'
    ) then
        raise exception 'Simulation is not active.';
    end if;

    update public.simulation_encounters
    set insurance_plan_id = nullif(trim(p_plan_id), '')
    where id = p_encounter_id;
end;
$$;

grant execute on function public.set_encounter_insurance(uuid, text) to authenticated;
