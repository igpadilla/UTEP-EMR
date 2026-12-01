-- Each lobby format allows only its own roles. Enforced on auto-assign, manual override, start and switch.
-- Error messages use the on-screen names: med = Provider, patient_actor = Patient, template = patient case.
-- The instructor never takes a student role; in instructor_patient they play every patient.

create function private.sim_format_roles(p_format text)
returns text[]
language sql
immutable
set search_path = ''
as $$
    select case p_format
        when 'fast_pace'          then array['med', 'patient_actor']
        when 'instructor_patient' then array['med', 'front_desk']
        else                           array['med', 'front_desk', 'patient_actor']
    end;
$$;
revoke all on function private.sim_format_roles(text) from public, anon, authenticated;

create or replace function public.auto_assign_lobby_roles(p_sim_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
    v_caller_id      uuid := (select auth.uid());
    v_sim            record;
    v_instructor_id  uuid;
    v_discipline     text;
    v_sim_format     text;
    v_template_ids   uuid[];
    v_total          int;
    v_med_count      int;
    v_fd_count       int;
    v_actor_count    int;
    v_rn             int := 0;
    v_user_id        uuid;
begin
    if not private.is_active_account() then
        raise exception 'Account is inactive.';
    end if;

    if not private.can_manage_sim(p_sim_id) then
        raise exception 'Only course instructors and admins can assign roles.';
    end if;

    select s.*, c.discipline, c.instructor_id as inst_id
    into v_sim
    from public.simulations s
    join public.courses c on c.id = s.course_id
    where s.id = p_sim_id and s.status = 'lobby';

    if not found then
        raise exception 'Simulation is not in lobby status.';
    end if;

    v_instructor_id := v_sim.inst_id;
    v_discipline    := v_sim.discipline;
    v_sim_format    := v_sim.sim_format;

    select array_agg((value)::uuid order by random()) into v_template_ids
    from jsonb_array_elements_text(v_sim.lobby_template_ids);

    select count(*) into v_total
    from public.simulation_lobby_members
    where simulation_id = p_sim_id and user_id <> v_instructor_id;

    if v_total = 0 then
        raise exception 'No students in the lobby to assign roles to.';
    end if;

    if v_total < array_length(private.sim_format_roles(v_sim_format), 1) then
        raise exception 'This simulation format needs at least % students.',
            array_length(private.sim_format_roles(v_sim_format), 1);
    end if;

    -- Compute counts based on format
    if v_sim_format = 'full' then
        v_med_count   := v_total / 3;
        v_fd_count    := v_total / 3;
        v_actor_count := v_total / 3;
    elsif v_sim_format = 'fast_pace' then
        v_med_count   := v_total / 2;
        v_fd_count    := 0;
        v_actor_count := v_total / 2;
    else -- instructor_patient
        v_med_count   := v_total / 2;
        v_fd_count    := v_total / 2;
        v_actor_count := 0;
    end if;

    if array_length(v_template_ids, 1) < v_med_count then
        raise exception 'Not enough patient cases. Need at least % for % providers.',
            v_med_count, v_med_count;
    end if;

    -- Clear existing assignments for non-instructor members
    update public.simulation_lobby_members
    set assigned_role = null, assigned_template_id = null, discipline = null
    where simulation_id = p_sim_id and user_id <> v_instructor_id;

    for v_user_id in
        select user_id
        from public.simulation_lobby_members
        where simulation_id = p_sim_id and user_id <> v_instructor_id
        order by random()
    loop
        v_rn := v_rn + 1;
        if v_rn <= v_med_count then
            update public.simulation_lobby_members
            set assigned_role        = 'med',
                discipline           = v_discipline,
                assigned_template_id = v_template_ids[v_rn]
            where simulation_id = p_sim_id and user_id = v_user_id;
        elsif v_rn <= v_med_count + v_fd_count then
            update public.simulation_lobby_members
            set assigned_role = 'front_desk'
            where simulation_id = p_sim_id and user_id = v_user_id;
        else
            -- Remaining students: patients, or front desk when the instructor plays the patient
            update public.simulation_lobby_members
            set assigned_role = case when v_sim_format = 'instructor_patient'
                                     then 'front_desk' else 'patient_actor' end
            where simulation_id = p_sim_id and user_id = v_user_id;
        end if;
    end loop;

    insert into public.simulation_events (simulation_id, actor_id, event_type, payload)
    values (p_sim_id, v_caller_id, 'roles_assigned',
            jsonb_build_object('med_count', v_med_count, 'fd_count', v_fd_count,
                               'actor_count', v_actor_count, 'sim_format', v_sim_format));
end;
$$;

create or replace function public.override_lobby_assignment(
    p_sim_id      uuid,
    p_user_id     uuid,
    p_new_role    text,
    p_template_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_caller_id  uuid := (select auth.uid());
    v_discipline text;
begin
    if not private.is_active_account() then
        raise exception 'Account is inactive.';
    end if;

    if not private.can_manage_sim(p_sim_id) then
        raise exception 'Only course instructors and admins can override role assignments.';
    end if;

    if not exists (
        select 1 from public.simulations where id = p_sim_id and status = 'lobby'
    ) then
        raise exception 'Simulation is not in lobby status.';
    end if;

    if p_new_role not in ('front_desk', 'med', 'patient_actor', 'observer') then
        raise exception 'Invalid role: %', p_new_role;
    end if;

    if p_new_role <> all (private.sim_format_roles(
        (select sim_format from public.simulations where id = p_sim_id)
    )) then
        raise exception 'The % role is not part of this simulation format.', p_new_role;
    end if;

    if p_new_role = 'med' then
        select c.discipline into v_discipline
        from public.simulations s join public.courses c on c.id = s.course_id
        where s.id = p_sim_id;
    end if;

    update public.simulation_lobby_members
    set assigned_role        = p_new_role,
        assigned_template_id = case when p_new_role = 'med' then p_template_id else null end,
        discipline           = case when p_new_role = 'med' then v_discipline else null end
    where simulation_id = p_sim_id and user_id = p_user_id;

    if not found then
        raise exception 'User is not in the lobby.';
    end if;
end;
$$;

create or replace function public.start_lobby_simulation(p_sim_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_caller_id      uuid := (select auth.uid());
    v_sim            record;
    v_instructor_id  uuid;
    v_actor_arr      uuid[];
    v_member         record;
    v_med_arr        uuid[];
    v_tpl_arr        uuid[];
    v_i              int;
    v_roles          text[];
    v_missing        text;
begin
    if not private.is_active_account() then
        raise exception 'Account is inactive.';
    end if;

    if not private.can_manage_sim(p_sim_id) then
        raise exception 'Only course instructors and admins can start simulations.';
    end if;

    select s.*, c.discipline, c.instructor_id as inst_id
    into v_sim
    from public.simulations s
    join public.courses c on c.id = s.course_id
    where s.id = p_sim_id;

    if not found then
        raise exception 'Simulation not found.';
    end if;

    if v_sim.status <> 'lobby' then
        raise exception 'Simulation must be in lobby status to start (current: %).', v_sim.status;
    end if;

    if v_sim.sim_type <> 'lobby' then
        raise exception 'Use start_simulation for assigned simulations.';
    end if;

    -- Validate everyone has a role
    if exists (
        select 1 from public.simulation_lobby_members
        where simulation_id = p_sim_id and assigned_role is null
    ) then
        raise exception 'All lobby members must be assigned a role before starting.';
    end if;

    v_roles := private.sim_format_roles(v_sim.sim_format);

    -- Every student's role must belong to the format, and every role of the format must be filled
    if exists (
        select 1 from public.simulation_lobby_members
        where simulation_id = p_sim_id and user_id <> v_sim.inst_id
          and assigned_role <> all (v_roles)
    ) then
        raise exception 'Some students have a role that is not part of this simulation format. Randomly assign roles or change their role.';
    end if;

    select r into v_missing from unnest(v_roles) r
    where not exists (
        select 1 from public.simulation_lobby_members
        where simulation_id = p_sim_id and user_id <> v_sim.inst_id and assigned_role = r
    ) limit 1;
    if v_missing is not null then
        raise exception 'This simulation format needs at least one % student.',
            case v_missing when 'med' then 'Provider' when 'front_desk' then 'Front Desk' else 'Patient' end;
    end if;

    -- Validate med members have templates
    if exists (
        select 1 from public.simulation_lobby_members
        where simulation_id = p_sim_id and assigned_role = 'med' and assigned_template_id is null
    ) then
        raise exception 'All providers must have a patient case assigned.';
    end if;

    if not exists (
        select 1 from public.simulation_lobby_members
        where simulation_id = p_sim_id and assigned_role = 'med'
    ) then
        raise exception 'At least one provider is required.';
    end if;

    v_instructor_id := v_sim.inst_id;

    if v_sim.sim_format = 'instructor_patient' then
        v_actor_arr := array[v_instructor_id];
    else
        select array_agg(user_id order by joined_at, user_id)
        into v_actor_arr
        from public.simulation_lobby_members
        where simulation_id = p_sim_id and assigned_role = 'patient_actor'
          and user_id <> v_instructor_id;
    end if;

    -- Create round-1 participants. The instructor manages the sim and never takes a student role.
    for v_member in
        select user_id, assigned_role, assigned_template_id, discipline
        from public.simulation_lobby_members
        where simulation_id = p_sim_id and user_id <> v_instructor_id
        order by joined_at
    loop
        insert into public.simulation_participants (simulation_id, user_id, sim_role, discipline, round)
        values (
            p_sim_id,
            v_member.user_id,
            v_member.assigned_role,
            v_member.discipline,
            1
        );
    end loop;

    -- Gather med members and their templates
    select array_agg(user_id order by joined_at, user_id),
           array_agg(assigned_template_id order by joined_at, user_id)
    into v_med_arr, v_tpl_arr
    from public.simulation_lobby_members
    where simulation_id = p_sim_id and assigned_role = 'med' and user_id <> v_instructor_id;

    -- Create round-1 encounters for each med student
    for v_i in 1..array_length(v_med_arr, 1) loop
        insert into public.simulation_encounters (
            simulation_id, template_id, assigned_med_id, patient_actor_id,
            arrival_type, round, status, checked_in_at
        ) values (
            p_sim_id,
            v_tpl_arr[v_i],
            v_med_arr[v_i],
            -- Reuse actors only when there are fewer actors than med students
            v_actor_arr[(v_i - 1) % array_length(v_actor_arr, 1) + 1],
            'walk_in',
            1,
            case when v_sim.sim_format = 'fast_pace' then 'checked_in' else 'expected' end,
            case when v_sim.sim_format = 'fast_pace' then now() end
        );
    end loop;

    -- Activate
    update public.simulations
    set status     = 'active',
        started_at = now(),
        ends_at    = case when v_sim.end_mode = 'timer'
                          then now() + (v_sim.duration_minutes * interval '1 minute')
                          else null end
    where id = p_sim_id;

    insert into public.simulation_events (simulation_id, actor_id, event_type, payload)
    values (p_sim_id, v_caller_id, 'sim_started',
            jsonb_build_object('mode', v_sim.mode, 'end_mode', v_sim.end_mode, 'sim_type', 'lobby'));
end;
$$;

create or replace function public.switch_sim_round(p_sim_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
    v_caller_id   uuid := (select auth.uid());
    v_sim         record;
    v_discipline  text;
    v_used_tids   uuid[];
    v_all_tids    uuid[];
    v_avail_tids  uuid[];
    v_new_round   smallint;
    v_max_rounds  smallint;
    v_fd_users    uuid[];
    v_med_users   uuid[];
    v_actor_users uuid[];
    v_actor_id    uuid;
    v_i           int;
    v_uid         uuid;
begin
    if not private.is_active_account() then
        raise exception 'Account is inactive.';
    end if;

    if not private.can_manage_sim(p_sim_id) then
        raise exception 'Only course instructors and admins can switch rounds.';
    end if;

    select s.*, c.discipline, c.instructor_id as inst_id
    into v_sim
    from public.simulations s
    join public.courses c on c.id = s.course_id
    where s.id = p_sim_id;

    if not found then raise exception 'Simulation not found.'; end if;
    if v_sim.status <> 'active' then
        raise exception 'Simulation must be active to switch rounds.';
    end if;
    if v_sim.sim_type <> 'lobby' then
        raise exception 'Role switching is only available for lobby simulations.';
    end if;

    v_max_rounds := case when v_sim.sim_format = 'full' then 3 else 2 end;

    if v_sim.current_round >= v_max_rounds then
        raise exception 'Maximum rounds (%) reached for % format.', v_max_rounds, v_sim.sim_format;
    end if;

    if exists (
        select 1 from public.simulation_participants
        where simulation_id = p_sim_id and round = v_sim.current_round
          and user_id <> v_sim.inst_id
          and sim_role <> all (private.sim_format_roles(v_sim.sim_format))
    ) then
        raise exception 'Some students have a role that is not part of this simulation format.';
    end if;

    v_new_round  := v_sim.current_round + 1;
    v_discipline := v_sim.discipline;

    -- Templates already used across all rounds
    select array_agg(template_id) into v_used_tids
    from public.simulation_encounters
    where simulation_id = p_sim_id;

    -- All lobby templates
    select array(
        select (value)::uuid
        from jsonb_array_elements_text(v_sim.lobby_template_ids)
    ) into v_all_tids;

    -- Available (unused) templates
    select array(
        select t from unnest(v_all_tids) t
        where t <> all(coalesce(v_used_tids, array[]::uuid[]))
    ) into v_avail_tids;

    -- Current-round participants by role
    select array_agg(user_id order by id) into v_fd_users
    from public.simulation_participants
    where simulation_id = p_sim_id and round = v_sim.current_round and sim_role = 'front_desk'
      and user_id <> v_sim.inst_id;

    select array_agg(user_id order by id) into v_med_users
    from public.simulation_participants
    where simulation_id = p_sim_id and round = v_sim.current_round and sim_role = 'med'
      and user_id <> v_sim.inst_id;

    select array_agg(user_id order by id) into v_actor_users
    from public.simulation_participants
    where simulation_id = p_sim_id and round = v_sim.current_round and sim_role = 'patient_actor'
      and user_id <> v_sim.inst_id;

    if v_sim.sim_format = 'full' then
        -- fd→med, med→actor, actor→fd
        if v_fd_users is null or array_length(v_fd_users, 1) = 0 then
            raise exception 'No front desk students to rotate.';
        end if;
        if coalesce(array_length(v_avail_tids, 1), 0) < array_length(v_fd_users, 1) then
            raise exception 'Not enough unused patient cases. Have %, need %.',
                coalesce(array_length(v_avail_tids, 1), 0), array_length(v_fd_users, 1);
        end if;

        foreach v_uid in array v_fd_users loop
            insert into public.simulation_participants (simulation_id, user_id, sim_role, discipline, round)
            values (p_sim_id, v_uid, 'med', v_discipline, v_new_round);
        end loop;
        if v_med_users is not null then
            foreach v_uid in array v_med_users loop
                insert into public.simulation_participants (simulation_id, user_id, sim_role, round)
                values (p_sim_id, v_uid, 'patient_actor', v_new_round);
            end loop;
        end if;
        if v_actor_users is not null then
            foreach v_uid in array v_actor_users loop
                insert into public.simulation_participants (simulation_id, user_id, sim_role, round)
                values (p_sim_id, v_uid, 'front_desk', v_new_round);
            end loop;
        end if;
        -- Create encounters: old fd → med, matched with old med as actor
        for v_i in 1..array_length(v_fd_users, 1) loop
            -- Reuse actors when there are fewer actors than med students
            v_actor_id := v_med_users[(v_i - 1) % array_length(v_med_users, 1) + 1];
            insert into public.simulation_encounters (
                simulation_id, template_id, assigned_med_id, patient_actor_id,
                arrival_type, round, status
            ) values (
                p_sim_id, v_avail_tids[v_i], v_fd_users[v_i], v_actor_id,
                'walk_in', v_new_round, 'expected'
            );
        end loop;

    elsif v_sim.sim_format = 'fast_pace' then
        -- actor→med, med→actor
        if v_actor_users is null or array_length(v_actor_users, 1) = 0 then
            raise exception 'No patient students to rotate.';
        end if;
        if coalesce(array_length(v_avail_tids, 1), 0) < array_length(v_actor_users, 1) then
            raise exception 'Not enough unused patient cases. Have %, need %.',
                coalesce(array_length(v_avail_tids, 1), 0), array_length(v_actor_users, 1);
        end if;

        foreach v_uid in array v_actor_users loop
            insert into public.simulation_participants (simulation_id, user_id, sim_role, discipline, round)
            values (p_sim_id, v_uid, 'med', v_discipline, v_new_round);
        end loop;
        if v_med_users is not null then
            foreach v_uid in array v_med_users loop
                insert into public.simulation_participants (simulation_id, user_id, sim_role, round)
                values (p_sim_id, v_uid, 'patient_actor', v_new_round);
            end loop;
        end if;
        -- Create encounters: old actors → med, old med → actor
        for v_i in 1..array_length(v_actor_users, 1) loop
            -- Reuse actors when there are fewer actors than med students
            v_actor_id := v_med_users[(v_i - 1) % array_length(v_med_users, 1) + 1];
            insert into public.simulation_encounters (
                simulation_id, template_id, assigned_med_id, patient_actor_id,
                arrival_type, round, status, checked_in_at
            ) values (
                p_sim_id, v_avail_tids[v_i], v_actor_users[v_i], v_actor_id,
                'walk_in', v_new_round, 'checked_in', now()  -- no front desk in this format
            );
        end loop;

    else -- instructor_patient: fd→med, med→fd
        if v_fd_users is null or array_length(v_fd_users, 1) = 0 then
            raise exception 'No front desk students to rotate.';
        end if;
        if coalesce(array_length(v_avail_tids, 1), 0) < array_length(v_fd_users, 1) then
            raise exception 'Not enough unused patient cases. Have %, need %.',
                coalesce(array_length(v_avail_tids, 1), 0), array_length(v_fd_users, 1);
        end if;

        -- The instructor plays every patient, as in round 1
        v_actor_id := v_sim.inst_id;

        foreach v_uid in array v_fd_users loop
            insert into public.simulation_participants (simulation_id, user_id, sim_role, discipline, round)
            values (p_sim_id, v_uid, 'med', v_discipline, v_new_round);
        end loop;
        if v_med_users is not null then
            foreach v_uid in array v_med_users loop
                insert into public.simulation_participants (simulation_id, user_id, sim_role, round)
                values (p_sim_id, v_uid, 'front_desk', v_new_round);
            end loop;
        end if;
        for v_i in 1..array_length(v_fd_users, 1) loop
            insert into public.simulation_encounters (
                simulation_id, template_id, assigned_med_id, patient_actor_id,
                arrival_type, round, status
            ) values (
                p_sim_id, v_avail_tids[v_i], v_fd_users[v_i], v_actor_id,
                'walk_in', v_new_round, 'expected'
            );
        end loop;
    end if;

    update public.simulations set current_round = v_new_round where id = p_sim_id;

    insert into public.simulation_events (simulation_id, actor_id, event_type, payload)
    values (p_sim_id, v_caller_id, 'round_switched',
            jsonb_build_object('new_round', v_new_round, 'sim_format', v_sim.sim_format));
end;
$$;
