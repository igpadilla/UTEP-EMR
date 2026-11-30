-- Add discharge follow-up notes to simulation encounters.

alter table public.simulation_encounters
    add column if not exists discharge_notes text null;

-- Replace discharge_encounter to accept optional follow-up notes. The old (uuid) version must go:
-- with both, a call that passes only the encounter id fails with "function is not unique".
drop function if exists public.discharge_encounter(uuid);

create or replace function public.discharge_encounter(
    p_encounter_id uuid,
    p_notes        text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_caller_id uuid := (select auth.uid());
    v_enc       record;
begin
    if not private.is_active_account() then
        raise exception 'Account is inactive.';
    end if;

    select * into v_enc from public.simulation_encounters where id = p_encounter_id;
    if not found then
        raise exception 'Encounter not found.';
    end if;

    -- Front desk participant or a sim manager
    if private.sim_role(v_enc.simulation_id) is distinct from 'front_desk'
       and not private.can_manage_sim(v_enc.simulation_id) then
        raise exception 'Only front desk participants can discharge patients.';
    end if;

    if not exists (
        select 1 from public.simulations
        where id = v_enc.simulation_id and status = 'active'
    ) then
        raise exception 'Simulation is not active.';
    end if;

    if v_enc.status <> 'med_complete' then
        raise exception 'Patient must be med_complete before discharge (current: %).', v_enc.status;
    end if;

    update public.simulation_encounters
    set status          = 'discharged',
        discharged_at   = now(),
        discharged_by   = v_caller_id,
        discharge_notes = nullif(trim(p_notes), '')
    where id = p_encounter_id;

    insert into public.simulation_events (
        simulation_id, encounter_id, actor_id, event_type, payload
    ) values (
        v_enc.simulation_id, p_encounter_id, v_caller_id, 'discharged',
        jsonb_build_object(
            'encounter_id', p_encounter_id,
            'has_notes', (nullif(trim(p_notes), '') is not null)
        )
    );
end;
$$;

grant execute on function public.discharge_encounter(uuid, text) to authenticated;
