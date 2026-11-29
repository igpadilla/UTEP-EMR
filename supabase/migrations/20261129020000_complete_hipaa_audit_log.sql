-- Completes the HIPAA audit trail:
--   * where each entry came from (IP address and browser), read from the API request in the database
--   * an EXPORT entry for patient file downloads, and a details note on entries
--   * case-copy entries linked to the original patient
--   * audit triggers on patient templates and course enrollments (enrollments decide who sees cases)
--   * indexes and a faster, field-by-field admin search with a date range and paging
--   * an admin view of Supabase sign-in activity

alter table public.phi_audit_log
    add column ip_address text,
    add column user_agent text,
    add column details text;

create index phi_audit_log_time_idx on public.phi_audit_log (occurred_at desc, id desc);
create index phi_audit_log_actor_idx on public.phi_audit_log (actor_id, occurred_at desc);
create index phi_audit_log_patient_idx on public.phi_audit_log (patient_id, occurred_at desc);


-- The caller's IP address and browser, from the headers PostgREST passes to the database.
-- Empty outside an API request (for example in migrations or tests).
create function private.request_header(p_name text) returns text
language plpgsql stable set search_path = '' as $$
begin
    return nullif(current_setting('request.headers', true), '')::json ->> p_name;
exception when others then
    return null;
end;
$$;

create function private.request_ip() returns text
language sql stable set search_path = '' as $$
    select nullif(trim(split_part(coalesce(private.request_header('cf-connecting-ip'),
        private.request_header('x-forwarded-for'), private.request_header('x-real-ip')), ',', 1)), '');
$$;

create function private.request_user_agent() returns text
language sql stable set search_path = '' as $$
    select left(private.request_header('user-agent'), 300);
$$;

revoke all on function private.request_header(text), private.request_ip(), private.request_user_agent() from public, anon, authenticated;


-- Same as before, plus: IP and browser, the original patient for case copies,
-- and the student as the affected account for course enrollments.
create or replace function private.log_phi_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
    old_row jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
    new_row jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
    row_data jsonb := coalesce(new_row, old_row);
begin
    -- Skip saves that changed nothing but updated_at
    if tg_op = 'UPDATE' and (new_row - 'updated_at') = (old_row - 'updated_at') then return null; end if;

    insert into public.phi_audit_log (actor_id, action, table_name, record_id, patient_id, changed_fields, ip_address, user_agent)
    values (
        auth.uid(),
        tg_op,
        tg_table_name,
        case when tg_table_name = 'course_enrollments' then row_data->>'student_id'
             else coalesce(row_data->>'id', row_data->>'note_id', row_data->>'user_id') end,
        case tg_table_name
            when 'patients' then row_data->>'id'
            when 'diagnostic_results' then (
                select o.patient_id::text from public.diagnostic_orders o where o.id = (row_data->>'order_id')::uuid)
            when 'assigned_cases' then coalesce(row_data->>'patient_id', private.case_source_patient((row_data->>'id')::uuid)::text)
            else row_data->>'patient_id'
        end,
        case when tg_op = 'UPDATE' then (
            select array_agg(key) from jsonb_each(new_row)
            where value is distinct from old_row->key and key <> 'updated_at'
        ) end,
        private.request_ip(),
        private.request_user_agent()
    );
    return null;
end;
$$;

create trigger audit_patient_templates after insert or update or delete on public.patient_templates
    for each row execute function private.log_phi_change();
create trigger audit_course_enrollments after insert or update or delete on public.course_enrollments
    for each row execute function private.log_phi_change();


-- Viewing a record: same as before, plus IP and browser and the original patient for case copies.
create or replace function public.log_record_view(record_table text, record_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
    if auth.uid() is null or record_table not in ('patients', 'assigned_cases', 'diagnostic_results') then
        raise exception 'Cannot log this view.';
    end if;
    insert into public.phi_audit_log (actor_id, action, table_name, record_id, patient_id, ip_address, user_agent)
    values (auth.uid(), 'VIEW', record_table, record_id::text,
            case record_table
                when 'patients' then record_id::text
                when 'assigned_cases' then private.case_source_patient(record_id)::text
                when 'diagnostic_results' then (
                    select o.patient_id::text from public.diagnostic_results r
                    join public.diagnostic_orders o on o.id = r.order_id where r.id = record_id)
            end,
            private.request_ip(), private.request_user_agent());
end;
$$;


-- Downloading the patient registry as a file. The app logs this before the file is created.
create function public.log_patient_export(p_format text, p_count int) returns void
language plpgsql security definer set search_path = '' as $$
begin
    if auth.uid() is null or not private.is_staff() then
        raise exception 'Only staff can export patient records.';
    end if;
    if lower(p_format) not in ('csv', 'xml') or p_count is null or p_count < 0 then
        raise exception 'Cannot log this export.';
    end if;
    insert into public.phi_audit_log (actor_id, action, table_name, details, ip_address, user_agent)
    values (auth.uid(), 'EXPORT', 'patients', format('%s file, %s patient record(s)', upper(p_format), p_count),
            private.request_ip(), private.request_user_agent());
end;
$$;

revoke execute on function public.log_patient_export(text, int) from public, anon;
grant execute on function public.log_patient_export(text, int) to authenticated;


-- Admin Audit Log: search by person, patient, action and record type within a date range, one page at a time.
-- Filters run on the log's indexes first; names are added only for the rows on the page.
drop function public.get_phi_audit_log(text, text, date, date, int);

create function public.get_phi_audit_log(
    p_who       text        default null,   -- part of the person's name
    p_patient   text        default null,   -- part of the patient's name
    p_action    text        default null,   -- e.g. VIEW, UPDATE, EXPORT, ACCOUNT_DEACTIVATED
    p_record    text        default null,   -- table name, e.g. patients, assigned_cases
    p_from      timestamptz default null,   -- from this moment
    p_to        timestamptz default null,   -- up to (not including) this moment
    p_page      int         default 1,
    p_page_size int         default 50
) returns table (
    id bigint, occurred_at timestamptz, who text, action text, record text, patient text, account text,
    case_student text, changed_fields text[], details text, ip_address text, user_agent text, has_more boolean
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
    page_size int := least(greatest(coalesce(p_page_size, 50), 1), 200);
    who_ids uuid[];
    patient_ids text[];
begin
    if not exists (select 1 from public.profiles where user_id = auth.uid() and account_type = 'admin' and active) then
        raise exception 'Only admins can view the audit log.';
    end if;

    if nullif(trim(p_who), '') is not null then
        select coalesce(array_agg(p.user_id), '{}') into who_ids from public.profiles p
        where concat_ws(' ', p.first_name, p.last_name) ilike '%' || trim(p_who) || '%';
    end if;
    if nullif(trim(p_patient), '') is not null then
        select coalesce(array_agg(p.id::text), '{}') into patient_ids from public.patients p
        where concat_ws(' ', p.first_name, p.last_name) ilike '%' || trim(p_patient) || '%';
    end if;

    return query
    with page as (
        select l.* from public.phi_audit_log l
        where (who_ids is null or l.actor_id = any(who_ids))
          and (patient_ids is null or l.patient_id = any(patient_ids))
          and (nullif(p_action, '') is null or l.action = p_action)
          and (nullif(p_record, '') is null or l.table_name = p_record)
          and (p_from is null or l.occurred_at >= p_from)
          and (p_to is null or l.occurred_at < p_to)
        order by l.occurred_at desc, l.id desc
        limit page_size + 1 offset (greatest(coalesce(p_page, 1), 1) - 1) * page_size
    ), more as (
        select count(*) > page_size as has_more from page
    )
    select l.id, l.occurred_at,
           nullif(trim(concat(who.first_name, ' ', who.last_name)), ''),
           l.action,
           case l.table_name when 'assigned_cases' then 'Case copy' when 'patients' then 'Patient record'
                             when 'profiles' then 'Account' when 'profile_roles' then 'Account role'
                             when 'course_enrollments' then 'Course enrollment' when 'patient_templates' then 'Case template'
                             when 'diagnostic_results' then 'Lab/imaging result' when 'diagnostic_orders' then 'Lab/imaging order'
                             when 'vital_sign_sets' then 'Vitals' when 'clinical_notes' then 'Clinical note'
                             else initcap(replace(l.table_name, '_', ' ')) end,
           nullif(trim(concat(coalesce(pt.first_name, src.first_name), ' ', coalesce(pt.last_name, src.last_name))), ''),
           nullif(trim(concat(acct.first_name, ' ', acct.last_name)), ''),
           nullif(trim(concat(stu.first_name, ' ', stu.last_name)), ''),
           l.changed_fields, l.details, l.ip_address, l.user_agent, more.has_more
    from (select * from page order by occurred_at desc, id desc limit page_size) l
    cross join more
    left join public.profiles who  on who.user_id = l.actor_id
    left join public.patients pt   on pt.id::text = l.patient_id
    left join public.profiles acct on l.table_name in ('profiles', 'profile_roles', 'course_enrollments') and acct.user_id::text = l.record_id
    left join public.assigned_cases ac on l.table_name = 'assigned_cases' and ac.id::text = l.record_id
    left join public.profiles stu  on stu.user_id = ac.student_id
    left join public.patients src  on pt.id is null and src.id = private.case_source_patient(ac.id)
    order by l.occurred_at desc, l.id desc;
end;
$$;

revoke execute on function public.get_phi_audit_log(text, text, text, text, timestamptz, timestamptz, int, int) from public, anon;
grant execute on function public.get_phi_audit_log(text, text, text, text, timestamptz, timestamptz, int, int) to authenticated;


-- Admin view of Supabase Auth's own sign-in log (sign-ins, sign-outs, password and account changes).
-- Token refreshes are hidden unless asked for, since every open session adds them.
create function public.get_auth_audit_log(
    p_who       text        default null,   -- part of the name or email
    p_event     text        default null,   -- e.g. login, logout, user_updated_password
    p_from      timestamptz default null,
    p_to        timestamptz default null,
    p_page      int         default 1,
    p_page_size int         default 50
) returns table (occurred_at timestamptz, who text, email text, event text, ip_address text, has_more boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
    page_size int := least(greatest(coalesce(p_page_size, 50), 1), 200);
begin
    if not exists (select 1 from public.profiles where user_id = auth.uid() and account_type = 'admin' and active) then
        raise exception 'Only admins can view the audit log.';
    end if;
    if to_regclass('auth.audit_log_entries') is null then
        return;
    end if;

    return query
    with page as (
        select e.created_at, e.payload, e.ip_address from auth.audit_log_entries e
        left join public.profiles p on p.user_id::text = e.payload->>'actor_id'
        where (nullif(p_event, '') is null and e.payload->>'action' not in ('token_refreshed', 'token_revoked')
               or e.payload->>'action' = p_event)
          and (nullif(trim(p_who), '') is null
               or concat_ws(' ', p.first_name, p.last_name, e.payload->>'actor_username') ilike '%' || trim(p_who) || '%')
          and (p_from is null or e.created_at >= p_from)
          and (p_to is null or e.created_at < p_to)
        order by e.created_at desc
        limit page_size + 1 offset (greatest(coalesce(p_page, 1), 1) - 1) * page_size
    ), more as (
        select count(*) > page_size as has_more from page
    )
    select e.created_at,
           nullif(trim(concat(p.first_name, ' ', p.last_name)), ''),
           e.payload->>'actor_username',
           e.payload->>'action',
           e.ip_address::text,
           more.has_more
    from (select * from page order by created_at desc limit page_size) e
    cross join more
    left join public.profiles p on p.user_id::text = e.payload->>'actor_id'
    order by e.created_at desc;
end;
$$;

revoke execute on function public.get_auth_audit_log(text, text, timestamptz, timestamptz, int, int) from public, anon;
grant execute on function public.get_auth_audit_log(text, text, timestamptz, timestamptz, int, int) to authenticated;
