-- Remainder students (odd group size) become patient_actor, not observer.
create or replace function public.auto_assign_lobby_roles(p_sim_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
    v_caller_id   uuid := auth.uid();
    v_instructor_id uuid;
    v_discipline  text;
    v_template_ids uuid[];
    v_total       int;
    v_med_count   int;
    v_fd_count    int;
    v_rn          int := 0;
    v_user_id     uuid;
begin
    select instructor_id into v_instructor_id
    from public.simulations where id = p_sim_id;

    if v_caller_id <> v_instructor_id and not public.is_admin() then
        raise exception 'Only course instructors and admins can assign roles.';
    end if;

    select c.discipline into v_discipline
    from public.simulations s
    join public.courses c on c.id = s.course_id
    where s.id = p_sim_id;

    select count(*) into v_total
    from public.simulation_lobby_members
    where simulation_id = p_sim_id and user_id <> v_instructor_id;

    select array_agg(tid order by random()) into v_template_ids
    from unnest((
        select lobby_template_ids from public.simulations where id = p_sim_id
    )) as tid;

    if array_length(v_template_ids, 1) < (v_total / 2) then
        raise exception 'Not enough templates. Need at least % for % med students.',
            (v_total / 2), (v_total / 2);
    end if;

    v_med_count := v_total / 2;
    v_fd_count  := v_total / 2;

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
            -- Odd remainder becomes patient_actor, not observer
            update public.simulation_lobby_members
            set assigned_role = 'patient_actor'
            where simulation_id = p_sim_id and user_id = v_user_id;
        end if;
    end loop;

    insert into public.simulation_events (simulation_id, actor_id, event_type, payload)
    values (p_sim_id, v_caller_id, 'roles_assigned',
            jsonb_build_object('med_count', v_med_count, 'fd_count', v_fd_count));
end;
$$;
