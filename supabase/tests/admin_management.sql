begin;

select plan(17);

-- --------------------------------------------------
-- Test setup
-- --------------------------------------------------

insert into auth.users (
    id,
    email,
    aud,
    role,
    created_at,
    updated_at
)
values
(
    '11111111-1111-1111-1111-111111111111',
    'student.pgtap@test.invalid',
    'authenticated',
    'authenticated',
    now(),
    now()
),
(
    '22222222-2222-2222-2222-222222222222',
    'admin.pgtap@test.invalid',
    'authenticated',
    'authenticated',
    now(),
    now()
),
(
    '33333333-3333-3333-3333-333333333333',
    'secondadmin.pgtap@test.invalid',
    'authenticated',
    'authenticated',
    now(),
    now()
);

-- Bootstrap two admins for testing
update public.profiles
set account_type = 'admin'
where user_id in (
    '22222222-2222-2222-2222-222222222222',
    '33333333-3333-3333-3333-333333333333'
);

-- Simulate an authenticated user
set local role authenticated;


-- --------------------------------------------------
-- TEST 1: Student cannot grant admin
-- --------------------------------------------------

select set_config(
    'request.jwt.claim.sub',
    '11111111-1111-1111-1111-111111111111',
    true
);

select throws_ok(
    $$
        select public.grant_admin(
            '11111111-1111-1111-1111-111111111111'
        );
    $$,
    'P0001',
    'Only admins can grant admin access',
    'Student cannot grant admin access'
);


-- --------------------------------------------------
-- TEST 2: Admin can grant admin
-- --------------------------------------------------

select set_config(
    'request.jwt.claim.sub',
    '22222222-2222-2222-2222-222222222222',
    true
);

select lives_ok(
    $$
        select public.grant_admin(
            '11111111-1111-1111-1111-111111111111'
        );
    $$,
    'Admin can grant admin access'
);


-- --------------------------------------------------
-- TEST 3: Admin can remove admin
-- --------------------------------------------------

select lives_ok(
    $$
        select public.remove_admin(
            '11111111-1111-1111-1111-111111111111',
            'student'
        );
    $$,
    'Admin can remove admin access'
);


-- --------------------------------------------------
-- TEST 4: Last admin cannot be removed
-- --------------------------------------------------

-- Any other admin in this database would hide the "last admin" rule, so stand
-- them down for the length of this transaction, which rolls back at the end.
reset role;

update public.profiles
set account_type = 'student'
where account_type = 'admin'
  and user_id not in (
    '22222222-2222-2222-2222-222222222222',
    '33333333-3333-3333-3333-333333333333'
  );

set local role authenticated;

-- Remove second admin first
select public.remove_admin(
    '33333333-3333-3333-3333-333333333333',
    'student'
);

-- Only admin.pgtap@test.invalid remains as admin
select throws_ok(
    $$
        select public.remove_admin(
            '22222222-2222-2222-2222-222222222222',
            'student'
        );
    $$,
    'P0001',
    'Cannot remove the last active admin',
    'Last active admin cannot be removed'
);


-- --------------------------------------------------
-- TEST 5: Student can only read their own profile
-- --------------------------------------------------

select set_config(
    'request.jwt.claim.sub',
    '11111111-1111-1111-1111-111111111111',
    true
);

select is(
    (
        select count(*) from public.profiles
        where user_id in (
            '11111111-1111-1111-1111-111111111111',
            '22222222-2222-2222-2222-222222222222',
            '33333333-3333-3333-3333-333333333333'
        )
    ),
    1::bigint,
    'Student can only read their own profile'
);


-- --------------------------------------------------
-- TEST 6: Admin can read all profiles
-- --------------------------------------------------

select set_config(
    'request.jwt.claim.sub',
    '22222222-2222-2222-2222-222222222222',
    true
);

select is(
    (
        select count(*) from public.profiles
        where user_id in (
            '11111111-1111-1111-1111-111111111111',
            '22222222-2222-2222-2222-222222222222',
            '33333333-3333-3333-3333-333333333333'
        )
    ),
    3::bigint,
    'Admin can read all profiles'
);


-- --------------------------------------------------
-- TEST 7: Student cannot directly promote themselves
-- --------------------------------------------------

select set_config(
    'request.jwt.claim.sub',
    '11111111-1111-1111-1111-111111111111',
    true
);

update public.profiles
set account_type = 'admin'
where user_id = '11111111-1111-1111-1111-111111111111';

select is(
    (
        select account_type
        from public.profiles
        where user_id = '11111111-1111-1111-1111-111111111111'
    ),
    'student',
    'Student cannot directly change their account type to admin'
);


reset role;

select throws_ok(
    $$ update public.profiles set active = false where user_id = '22222222-2222-2222-2222-222222222222' $$,
    'P0001', 'Cannot remove the last active admin', 'The last active admin cannot be deactivated'
);

select throws_ok(
    $$ delete from public.profiles where user_id = '22222222-2222-2222-2222-222222222222' $$,
    'P0001', 'Cannot remove the last active admin', 'The last active admin cannot be deleted'
);

insert into auth.users (id, email, encrypted_password)
values ('44444444-4444-4444-4444-444444444444', 'pending.pgtap@test.invalid', 'temporary-test-hash');
update auth.users set raw_app_meta_data =
    '{"emr_admin_creator":"22222222-2222-2222-2222-222222222222","emr_account_type":"admin","emr_first_name":"Pending","emr_last_name":"Admin"}'
where id = '44444444-4444-4444-4444-444444444444';

select is(
    public.search_staff_accounts('admin', 'pending.pgtap', 'all', 1)->'accounts'->0->>'pending_setup',
    'true', 'Pending accounts appear in the admin directory'
);

select ok(exists (
    select 1 from public.phi_audit_log where action = 'ACCOUNT_CREATED'
    and actor_id = '22222222-2222-2222-2222-222222222222'
    and record_id = '44444444-4444-4444-4444-444444444444'
), 'Admin creation is audited with the creator in the Auth transaction');

set local role authenticated;
select set_config('request.jwt.claim.sub', '44444444-4444-4444-4444-444444444444', true);
select public.set_must_change_password_false();
select ok(not public.is_admin() and exists (
    select 1 from public.profiles where user_id = auth.uid() and must_change_password
), 'The legacy password RPC cannot finish admin setup');

select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);
select throws_ok(
    $$ select public.grant_admin('44444444-4444-4444-4444-444444444444') $$,
    'P0001', 'Set a new password before activating this staff account', 'The legacy grant RPC cannot skip password setup'
);

reset role;
update auth.users set encrypted_password = 'new-test-hash' where id = '44444444-4444-4444-4444-444444444444';
set local role authenticated;
select set_config('request.jwt.claim.sub', '44444444-4444-4444-4444-444444444444', true);
select ok(public.is_admin() and exists (
    select 1 from public.profiles where user_id = auth.uid() and not must_change_password
), 'Changing the Auth password activates the admin role');

reset role;
update public.profiles set active = false where user_id = '22222222-2222-2222-2222-222222222222';
set local role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);
select is((select count(*) from public.phi_audit_log), 0::bigint, 'Deactivated admins cannot read the underlying audit table');

reset role;
insert into auth.users (id, email, encrypted_password)
values ('55555555-5555-5555-5555-555555555555', 'instructor.pgtap@test.invalid', 'temporary-test-hash');
update auth.users set raw_app_meta_data =
    '{"emr_admin_creator":"44444444-4444-4444-4444-444444444444","emr_account_type":"instructor"}'
where id = '55555555-5555-5555-5555-555555555555';
select ok(
    public.search_staff_accounts('instructor', 'instructor.pgtap', 'all', 1)->'accounts'->0->>'pending_setup' = 'true'
    and public.search_staff_accounts('admin', 'instructor.pgtap', 'all', 1)->'accounts' = '[]'::jsonb,
    'Pending instructors appear only in the instructor directory'
);
update auth.users set encrypted_password = 'new-test-hash' where id = '55555555-5555-5555-5555-555555555555';
select is((select account_type from public.profiles where user_id = '55555555-5555-5555-5555-555555555555'),
    'instructor', 'Completing instructor setup assigns the instructor role');

select * from finish();

rollback;
