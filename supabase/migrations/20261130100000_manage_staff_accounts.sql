alter table public.profiles drop constraint profiles_account_type_check;
alter table public.profiles add constraint profiles_account_type_check
    check (account_type in ('admin', 'pending_admin', 'instructor', 'pending_instructor', 'student', 'patient'));

alter policy "Admins read the PHI audit log" on public.phi_audit_log
    using ((select public.is_admin()));

create table private.active_admin_guard (
    singleton boolean primary key check (singleton)
);
insert into private.active_admin_guard values (true);
revoke all on private.active_admin_guard from public, anon, authenticated, service_role;

create function private.protect_admin_access() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
    if tg_op = 'UPDATE' then
        if old.account_type in ('pending_admin', 'pending_instructor')
            and new.account_type in ('admin', 'instructor') and new.must_change_password then
            raise exception 'Set a new password before activating this staff account';
        end if;
        if new.account_type = 'admin' and new.active then
            return new;
        end if;
    end if;

    if old.account_type = 'admin' and old.active then
        update private.active_admin_guard set singleton = true where singleton;
        if not exists (
            select 1 from public.profiles
            where user_id <> old.user_id and account_type = 'admin' and active
        ) then
            raise exception 'Cannot remove the last active admin';
        end if;
    end if;

    if tg_op = 'DELETE' then return old; end if;
    return new;
end;
$$;
revoke all on function private.protect_admin_access() from public, anon, authenticated, service_role;

create trigger protect_admin_access
    before update of account_type, active or delete on public.profiles
    for each row execute function private.protect_admin_access();

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
    creator uuid := (new.raw_app_meta_data ->> 'emr_admin_creator')::uuid;
    staff_type text := new.raw_app_meta_data ->> 'emr_account_type';
begin
    if creator is null then
        insert into public.profiles(user_id) values (new.id);
        return new;
    end if;

    perform 1 from public.profiles
    where user_id = creator and account_type = 'admin' and active and not must_change_password
    for share;
    if not found then
        raise exception 'Only active admins can create staff accounts';
    end if;
    if staff_type is null or staff_type not in ('admin', 'instructor') then
        raise exception 'Invalid staff account type';
    end if;

    insert into public.profiles(user_id, first_name, last_name, account_type, must_change_password)
    values (new.id, new.raw_app_meta_data ->> 'emr_first_name', new.raw_app_meta_data ->> 'emr_last_name', 'pending_' || staff_type, true)
    on conflict (user_id) do update
    set first_name = excluded.first_name, last_name = excluded.last_name, account_type = excluded.account_type,
        must_change_password = true, updated_at = now()
    where profiles.account_type = 'student';
    if not found then
        raise exception 'Unable to initialize the staff profile';
    end if;

    insert into public.phi_audit_log(actor_id, action, table_name, record_id)
    values (creator, 'ACCOUNT_CREATED', 'profiles', new.id::text);
    return new;
end;
$$;

create trigger initialize_staff_profile after update of raw_app_meta_data on auth.users
    for each row when (old.raw_app_meta_data ->> 'emr_admin_creator' is null
        and new.raw_app_meta_data ->> 'emr_admin_creator' is not null)
    execute function public.handle_new_user();

create function private.finish_staff_setup() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
    update public.profiles
    set account_type = case account_type when 'pending_admin' then 'admin' else 'instructor' end,
        must_change_password = false, updated_at = now()
    where user_id = new.id and account_type in ('pending_admin', 'pending_instructor') and active;
    return new;
end;
$$;
revoke all on function private.finish_staff_setup() from public, anon, authenticated, service_role;

create trigger finish_staff_setup after update of encrypted_password on auth.users
    for each row when (nullif(old.encrypted_password, '') is not null
        and nullif(new.encrypted_password, '') is not null and old.encrypted_password <> new.encrypted_password)
    execute function private.finish_staff_setup();

create or replace function public.set_must_change_password_false() returns void
language sql security definer set search_path = ''
as $$
    update public.profiles set must_change_password = false
    where user_id = auth.uid() and account_type not in ('pending_admin', 'pending_instructor') and must_change_password;
$$;

create function private.search_account_directory(p_types text[], p_key text, p_search text, p_status text, p_page integer)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
    result jsonb;
    search_text text := lower(trim(coalesce(p_search, '')));
begin
    if length(search_text) > 254 then
        raise exception 'Search must contain at most 254 characters.';
    end if;
    if p_status is null or p_status not in ('all', 'active', 'inactive') then
        raise exception 'Status must be all, active, or inactive.';
    end if;
    if p_page is null or p_page < 1 then
        raise exception 'Page must be a positive whole number.';
    end if;

    with matched as materialized (
        select p.user_id, p.first_name, p.last_name, p.active, p.created_at, u.email,
               p.account_type in ('pending_admin', 'pending_instructor') as pending_setup
        from public.profiles p join auth.users u on u.id = p.user_id
        where p.account_type = any(p_types)
          and (p_status = 'all' or p.active = (p_status = 'active'))
          and (search_text = ''
               or strpos(lower(concat_ws(' ', p.first_name, p.last_name)), search_text) > 0
               or strpos(lower(coalesce(u.email, '')), search_text) > 0)
    ), counts as (
        select count(*) as total from matched
    ), paging as (
        select total, least(p_page::bigint, greatest(1, (total + 24) / 25)) as page from counts
    ), selected as (
        select * from matched order by created_at desc, user_id
        limit 25 offset (select (page - 1) * 25 from paging)
    )
    select jsonb_build_object(
        p_key, coalesce((select jsonb_agg(
            case when p_key = 'students' then to_jsonb(s) - 'pending_setup' else to_jsonb(s) end
            order by s.created_at desc, s.user_id) from selected s), '[]'::jsonb),
        'total', total, 'page', page, 'pageSize', 25
    ) into result from paging;
    return result;
end;
$$;
revoke all on function private.search_account_directory(text[], text, text, text, integer)
    from public, anon, authenticated, service_role;

create or replace function public.search_student_accounts(p_search text default '', p_status text default 'all', p_page integer default 1)
returns jsonb language sql stable security definer set search_path = ''
as $$
    select private.search_account_directory(array['student'], 'students', p_search, p_status, p_page);
$$;

create function public.search_staff_accounts(p_account_type text, p_search text default '', p_status text default 'all', p_page integer default 1)
returns jsonb language sql stable security definer set search_path = ''
as $$
    select private.search_account_directory(
        case p_account_type
            when 'admin' then array['admin', 'pending_admin']
            when 'instructor' then array['instructor', 'pending_instructor']
            else array[]::text[]
        end, 'accounts', p_search, p_status, p_page
    );
$$;
revoke all on function public.search_staff_accounts(text, text, text, integer) from public, anon, authenticated;
grant execute on function public.search_staff_accounts(text, text, text, integer) to service_role;
