-- Format-aware simulation RPCs.
-- Updates create_simulation, auto_assign_lobby_roles, start_lobby_simulation, and switch_sim_round.

-- ── create_simulation: add sim_format parameter ───────────────────────────────
-- Drop old 5-param signature so the new one with defaults is unambiguous.
drop function if exists public.create_simulation(uuid, text, text, text, int);
drop function if exists public.create_simulation(uuid, text, text, text, int, text, jsonb);

create or replace function public.create_simulation(
    p_course_id           uuid,
    p_title               text,
    p_mode                text  default 'standard',
    p_end_mode            text  default 'workflow',
    p_duration_minutes    int   default null,
    p_sim_type            text  default 'assigned',
    p_lobby_template_ids  jsonb default null,
    p_sim_format          text  default 'full'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_caller_id uuid := (select auth.uid());
    v_sim_id    uuid;
    v_status    text;
begin
    if not private.is_active_account() then
        raise exception 'Account is inactive.';
    end if;

    if not private.is_staff() then
        raise exception 'Only instructors and admins can create simulations.';
    end if;

    if not public.is_admin() then
        if not exists (
            select 1 from public.courses
            where id = p_course_id and instructor_id = v_caller_id
        ) then
            raise exception 'You do not own this course.';
        end if;
    end if;

    if p_end_mode not in ('timer', 'workflow') then
        raise exception 'end_mode must be ''timer'' or ''workflow''.';
    end if;

    if p_mode not in ('standard', 'chaos') then
        raise exception 'mode must be ''standard'' or ''chaos''.';
    end if;

    if p_sim_type not in ('assigned', 'lobby') then
        raise exception 'sim_type must be ''assigned'' or ''lobby''.';
    end if;

    if p_sim_format not in ('full', 'fast_pace', 'instructor_patient') then
        raise exception 'sim_format must be ''full'', ''fast_pace'', or ''instructor_patient''.';
    end if;

    if p_end_mode = 'timer' and (p_duration_minutes is null or p_duration_minutes <= 0) then
        raise exception 'Timer mode requires a positive duration_minutes.';
    end if;

    if p_sim_type = 'lobby' and (p_lobby_template_ids is null or jsonb_array_length(p_lobby_template_ids) < 1) then
        raise exception 'Lobby simulations require at least one patient template.';
    end if;

    v_status := case when p_sim_type = 'lobby' then 'lobby' else 'draft' end;

    insert into public.simulations (
        course_id, instructor_id, title, mode, end_mode, duration_minutes,
        sim_type, sim_format, status, lobby_template_ids
    ) values (
        p_course_id, v_caller_id, p_title, p_mode, p_end_mode, p_duration_minutes,
        p_sim_type, p_sim_format, v_status, p_lobby_template_ids
    )
    returning id into v_sim_id;

    insert into public.simulation_events (simulation_id, actor_id, event_type, payload)
    values (v_sim_id, v_caller_id,
            case when p_sim_type = 'lobby' then 'lobby_opened' else 'sim_created' end,
            jsonb_build_object('title', p_title, 'sim_type', p_sim_type, 'sim_format', p_sim_format));

    return v_sim_id;
end;
$$;

grant execute on function public.create_simulation(uuid, text, text, text, int, text, jsonb, text) to authenticated;

-- ── auto_assign_lobby_roles: format-aware ─────────────────────────────────────
-- full:               floor(N/3) med + floor(N/3) fd + floor(N/3) actor + remainder = patient_actor
-- fast_pace:          floor(N/2) med + floor(N/2) actor                 + remainder = patient_actor
-- instructor_patient: floor(N/2) med + floor(N/2) fd                   + remainder = patient_actor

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
        raise exception 'Not enough templates. Need at least % for % med students.',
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
        elsif v_rn <= v_med_count + v_fd_count + v_actor_count then
            update public.simulation_lobby_members
            set assigned_role = 'patient_actor'
            where simulation_id = p_sim_id and user_id = v_user_id;
        else
            -- Remainder becomes patient_actor
            update public.simulation_lobby_members
            set assigned_role = 'patient_actor'
            where simulation_id = p_sim_id and user_id = v_user_id;
        end if;
    end loop;

    insert into public.simulation_events (simulation_id, actor_id, event_type, payload)
    values (p_sim_id, v_caller_id, 'roles_assigned',
            jsonb_build_object('med_count', v_med_count, 'fd_count', v_fd_count,
                               'actor_count', v_actor_count, 'sim_format', v_sim_format));
end;
$$;

-- ── start_lobby_simulation: pair actors, skip check-in without a front desk ───
-- full / fast_pace:   each encounter gets its own student actor; the instructor is only a fallback
-- instructor_patient: the instructor plays every patient
-- fast_pace has no front desk, so its encounters start checked in.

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

    -- Validate med members have templates
    if exists (
        select 1 from public.simulation_lobby_members
        where simulation_id = p_sim_id and assigned_role = 'med' and assigned_template_id is null
    ) then
        raise exception 'All med students must have a patient template assigned.';
    end if;

    if not exists (
        select 1 from public.simulation_lobby_members
        where simulation_id = p_sim_id and assigned_role = 'med'
    ) then
        raise exception 'At least one med student is required.';
    end if;

    v_instructor_id := v_sim.inst_id;

    if v_sim.sim_format = 'instructor_patient' then
        v_actor_arr := array[v_instructor_id];
    else
        select array_agg(user_id order by (user_id = v_instructor_id), joined_at, user_id)
        into v_actor_arr
        from public.simulation_lobby_members
        where simulation_id = p_sim_id and assigned_role = 'patient_actor';
    end if;

    -- Create round-1 participants for all lobby members
    for v_member in
        select user_id, assigned_role, assigned_template_id, discipline
        from public.simulation_lobby_members
        where simulation_id = p_sim_id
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
    where simulation_id = p_sim_id and assigned_role = 'med';

    -- Create round-1 encounters for each med student
    for v_i in 1..array_length(v_med_arr, 1) loop
        insert into public.simulation_encounters (
            simulation_id, template_id, assigned_med_id, patient_actor_id,
            arrival_type, round, status, checked_in_at
        ) values (
            p_sim_id,
            v_tpl_arr[v_i],
            v_med_arr[v_i],
            -- Reuse actors only when there are fewer actors than med students; null when there are none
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

-- ── switch_sim_round: format-aware ────────────────────────────────────────────
-- full:               fd→med (new templates), med→actor, actor→fd  (up to 3 rounds)
-- fast_pace:          actor→med (new templates), med→actor          (up to 2 rounds)
-- instructor_patient: fd→med (new templates), med→fd               (up to 2 rounds)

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
    where simulation_id = p_sim_id and round = v_sim.current_round and sim_role = 'front_desk';

    select array_agg(user_id order by id) into v_med_users
    from public.simulation_participants
    where simulation_id = p_sim_id and round = v_sim.current_round and sim_role = 'med';

    select array_agg(user_id order by id) into v_actor_users
    from public.simulation_participants
    where simulation_id = p_sim_id and round = v_sim.current_round and sim_role = 'patient_actor';

    if v_sim.sim_format = 'full' then
        -- fd→med, med→actor, actor→fd
        if v_fd_users is null or array_length(v_fd_users, 1) = 0 then
            raise exception 'No front_desk participants to rotate.';
        end if;
        if coalesce(array_length(v_avail_tids, 1), 0) < array_length(v_fd_users, 1) then
            raise exception 'Not enough unused templates. Have %, need %.',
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
            v_actor_id := case
                when v_med_users is not null and array_length(v_med_users, 1) >= v_i
                then v_med_users[v_i]
                else null
            end;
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
            raise exception 'No patient_actor participants to rotate.';
        end if;
        if coalesce(array_length(v_avail_tids, 1), 0) < array_length(v_actor_users, 1) then
            raise exception 'Not enough unused templates. Have %, need %.',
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
            v_actor_id := case
                when v_med_users is not null and array_length(v_med_users, 1) >= v_i
                then v_med_users[v_i]
                else null
            end;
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
            raise exception 'No front_desk participants to switch to med.';
        end if;
        if coalesce(array_length(v_avail_tids, 1), 0) < array_length(v_fd_users, 1) then
            raise exception 'Not enough unused templates. Have %, need %.',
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
        if v_actor_users is not null then
            foreach v_uid in array v_actor_users loop
                insert into public.simulation_participants (simulation_id, user_id, sim_role, round)
                values (p_sim_id, v_uid, 'patient_actor', v_new_round);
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
