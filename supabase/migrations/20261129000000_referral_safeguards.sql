-- Referrals: record who accepted, completed or cancelled each one, keep the
-- cancel reason apart from the findings, and only allow the normal steps from the app:
-- pending -> accepted -> completed, or cancelling a pending/accepted referral.
alter table public.referrals
    add column accepted_by uuid references public.profiles(user_id) on delete set null,
    add column accepted_at timestamptz,
    add column completed_by uuid references public.profiles(user_id) on delete set null,
    add column completed_at timestamptz,
    add column cancelled_by uuid references public.profiles(user_id) on delete set null,
    add column cancelled_at timestamptz,
    add column cancel_reason text;

-- Runs as the caller, so app users (role "authenticated") get the checks while
-- server-side copies (e.g. a chart's referrals copied into a new case) are left alone.
create function private.check_referral_change()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
    is_staff boolean;
begin
    if current_user not in ('authenticated', 'anon') then
        return new;
    end if;

    -- Students' new referrals start as pending with nothing filled in by the receiver.
    -- Instructors may set up a chart with referrals that are already further along.
    if tg_op = 'INSERT' then
        if not private.is_staff()
           and (new.status <> 'pending' or new.response_notes is not null or new.cancel_reason is not null) then
            raise exception 'New referrals start as pending.';
        end if;
        new.accepted_by := null; new.accepted_at := null;
        new.completed_by := null; new.completed_at := null;
        new.cancelled_by := null; new.cancelled_at := null;
        return new;
    end if;

    -- What was sent cannot be rewritten.
    if new.case_id is distinct from old.case_id or new.patient_id is distinct from old.patient_id
       or new.referring_user_id is distinct from old.referring_user_id or new.created_at is distinct from old.created_at
       or new.target_discipline is distinct from old.target_discipline or new.priority is distinct from old.priority
       or new.reason is distinct from old.reason or new.notes is distinct from old.notes then
        raise exception 'A referral cannot be edited after it is sent. Cancel it and send a new one.';
    end if;

    -- These are set below, never by the app.
    new.accepted_by := old.accepted_by; new.accepted_at := old.accepted_at;
    new.completed_by := old.completed_by; new.completed_at := old.completed_at;
    new.cancelled_by := old.cancelled_by; new.cancelled_at := old.cancelled_at;

    if new.status = old.status then
        if new.response_notes is distinct from old.response_notes or new.cancel_reason is distinct from old.cancel_reason then
            raise exception 'Findings are added when completing a referral, and a reason when cancelling it.';
        end if;
        return new;
    end if;

    if (old.status, new.status) not in (('pending', 'accepted'), ('pending', 'cancelled'),
                                         ('accepted', 'completed'), ('accepted', 'cancelled')) then
        raise exception 'A referral goes from pending to accepted to completed, or can be cancelled before it is completed.';
    end if;
    if new.status <> 'completed' and new.response_notes is distinct from old.response_notes then
        raise exception 'Findings are added when completing a referral.';
    end if;
    if new.status <> 'cancelled' and new.cancel_reason is distinct from old.cancel_reason then
        raise exception 'A cancel reason is added when cancelling a referral.';
    end if;

    is_staff := private.is_staff() or (old.case_id is not null and private.can_manage_case(old.case_id));
    if new.status in ('accepted', 'completed') and old.referring_user_id = auth.uid() and not is_staff then
        raise exception 'You cannot accept or complete a referral you sent.';
    end if;
    if new.status = 'cancelled' and old.referring_user_id is distinct from auth.uid() and not is_staff then
        raise exception 'Only the person who sent this referral or an instructor can cancel it.';
    end if;

    if new.status = 'accepted' then
        new.accepted_by := auth.uid(); new.accepted_at := now();
    elsif new.status = 'completed' then
        new.completed_by := auth.uid(); new.completed_at := now();
    else
        new.cancelled_by := auth.uid(); new.cancelled_at := now();
    end if;
    return new;
end;
$$;

create trigger check_referral_change
before insert or update on public.referrals
for each row execute function private.check_referral_change();
