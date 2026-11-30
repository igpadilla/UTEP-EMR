-- Referrals are written in SBAR form. The existing reason column holds the Situation;
-- Background, Assessment and Recommendation are new. The receiver's response has
-- findings (existing response_notes), recommendations and a follow-up plan.
-- Older referrals keep their reason and notes as they are.
alter table public.referrals
    add column background text,
    add column assessment text,
    add column recommendation text,
    add column response_recommendations text,
    add column follow_up_plan text;

-- Same rules as before, now covering every column: what was sent cannot be rewritten,
-- and the response fields are only filled in when completing.
create or replace function private.check_referral_change()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
    -- Columns the app may change, or that are set below.
    changeable text[] := array['status', 'cancel_reason', 'response_notes', 'response_recommendations', 'follow_up_plan',
        'accepted_by', 'accepted_at', 'completed_by', 'completed_at', 'cancelled_by', 'cancelled_at'];
    is_staff boolean;
begin
    if current_user not in ('authenticated', 'anon') then
        return new;
    end if;

    -- Students' new referrals start as pending with nothing filled in by the receiver.
    -- Instructors may set up a chart with referrals that are already further along.
    if tg_op = 'INSERT' then
        if not private.is_staff()
           and (new.status <> 'pending' or new.cancel_reason is not null
                or coalesce(new.response_notes, new.response_recommendations, new.follow_up_plan) is not null) then
            raise exception 'New referrals start as pending.';
        end if;
        new.accepted_by := null; new.accepted_at := null;
        new.completed_by := null; new.completed_at := null;
        new.cancelled_by := null; new.cancelled_at := null;
        return new;
    end if;

    -- What was sent cannot be rewritten.
    if (to_jsonb(new) - changeable) is distinct from (to_jsonb(old) - changeable) then
        raise exception 'A referral cannot be edited after it is sent. Cancel it and send a new one.';
    end if;

    -- These are set below, never by the app.
    new.accepted_by := old.accepted_by; new.accepted_at := old.accepted_at;
    new.completed_by := old.completed_by; new.completed_at := old.completed_at;
    new.cancelled_by := old.cancelled_by; new.cancelled_at := old.cancelled_at;

    if new.status = old.status then
        if new.response_notes is distinct from old.response_notes
           or new.response_recommendations is distinct from old.response_recommendations
           or new.follow_up_plan is distinct from old.follow_up_plan
           or new.cancel_reason is distinct from old.cancel_reason then
            raise exception 'Findings are added when completing a referral, and a reason when cancelling it.';
        end if;
        return new;
    end if;

    if (old.status, new.status) not in (('pending', 'accepted'), ('pending', 'cancelled'),
                                         ('accepted', 'completed'), ('accepted', 'cancelled')) then
        raise exception 'A referral goes from pending to accepted to completed, or can be cancelled before it is completed.';
    end if;
    if new.status <> 'completed' and (new.response_notes is distinct from old.response_notes
        or new.response_recommendations is distinct from old.response_recommendations
        or new.follow_up_plan is distinct from old.follow_up_plan) then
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

-- Case copies get the SBAR fields and response too.
create or replace function private.copy_patient_referrals_to_case()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    source_patient uuid := private.case_source_patient(new.id);
begin
    if source_patient is null then
        return new;
    end if;

    insert into public.referrals (
        case_id, referring_user_id, target_discipline, priority, status,
        reason, notes, background, assessment, recommendation,
        response_notes, response_recommendations, follow_up_plan, cancel_reason, created_at
    )
    select
        new.id, coalesce(new.assigned_by, r.referring_user_id), r.target_discipline, r.priority, r.status,
        r.reason, r.notes, r.background, r.assessment, r.recommendation,
        r.response_notes, r.response_recommendations, r.follow_up_plan, r.cancel_reason, r.created_at
    from public.referrals r
    where r.patient_id = source_patient;

    return new;
end;
$$;
