-- Only admins create, edit or delete courses. Instructors keep their course settings
-- (vital range warnings), so they may still update their own course, but not its details.
drop policy "Instructors manage own courses" on public.courses;

create policy "Instructors update own course settings"
on public.courses for update to authenticated
using (instructor_id = auth.uid() and (select public.is_instructor()))
with check (instructor_id = auth.uid() and (select public.is_instructor()));

create function private.only_admins_change_course_details() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
    if auth.uid() is not null and not public.is_admin()
        and (new.course_number, new.crn, new.discipline, new.instructor_id)
            is distinct from (old.course_number, old.crn, old.discipline, old.instructor_id) then
        raise exception 'Contact an admin to manage course details';
    end if;
    return new;
end;
$$;
revoke all on function private.only_admins_change_course_details() from public, anon, authenticated, service_role;

create trigger only_admins_change_course_details before update on public.courses
    for each row execute function private.only_admins_change_course_details();
