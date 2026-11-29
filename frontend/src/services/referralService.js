import { supabase } from "../supabase.js";
import { logCaseAction, ACTION_TYPES } from "./auditService.js";

export async function getReferrals({ patientId, caseId } = {}) {
    let query = supabase
        .from("referrals")
        .select("*, profiles:referring_user_id(first_name, last_name)")
        .order("created_at", { ascending: false });

    if (caseId) {
        query = query.eq("case_id", caseId);
    } else if (patientId) {
        query = query.eq("patient_id", patientId);
    }

    const { data, error } = await query;
    if (error) throw error;
    return data;
}

// The clinical specialties a referral can go to.
export async function getReferralDisciplines() {
    const { data, error } = await supabase
        .from("roles")
        .select("display_name")
        .eq("is_clinical", true)
        .eq("active", true)
        .order("display_name", { ascending: true });
    if (error) throw error;
    return (data ?? []).map((role) => role.display_name);
}

export async function getReferralsByPatient(patientId) {
    return getReferrals({ patientId });
}

// reason is the SBAR Situation; background, assessment and recommendation complete it.
export async function createReferral({ patientId, caseId, targetDiscipline, priority, reason, notes = null, background = null, assessment = null, recommendation = null }) {
    const auth = await supabase.auth.getUser();
    const user = auth.data.user;

    const { data, error } = await supabase
        .from("referrals")
        .insert({
            patient_id: patientId || null,
            case_id: caseId || null,
            referring_user_id: user.id,
            target_discipline: targetDiscipline,
            priority: priority,
            reason: reason,
            notes: notes,
            background,
            assessment,
            recommendation,
        })
        .select()
        .single();

    if (error) throw error;

    if (caseId) {
        const detail = `${targetDiscipline} (${(priority || "routine").toUpperCase()}) — ${reason}`;
        await logCaseAction(caseId, user.id, ACTION_TYPES.REFERRAL_REQUESTED, null, detail).catch(() => {});
    }

    return data;
}

// response: { findings, recommendations, followUp } when completing, or { cancelReason } when cancelling.
export async function updateReferralStatus(referralId, newStatus, response = {}) {
    const { data: ref } = await supabase
        .from("referrals")
        .select("case_id, status, target_discipline")
        .eq("id", referralId)
        .single();

    const updateData = { status: newStatus };
    if (newStatus === "completed") {
        updateData.response_notes = response.findings || null;
        updateData.response_recommendations = response.recommendations || null;
        updateData.follow_up_plan = response.followUp || null;
    }
    if (newStatus === "cancelled") updateData.cancel_reason = response.cancelReason || null;
    const note = newStatus === "completed" ? response.findings : response.cancelReason;

    const { data, error } = await supabase
        .from("referrals")
        .update(updateData)
        .eq("id", referralId)
        .select()
        .maybeSingle();

    if (error) throw error;
    // No row back means this account is not allowed to change it (for example, a submitted case).
    if (!data) throw new Error("You can't change this referral. Refresh and try again.");

    if (ref?.case_id) {
        const auth = await supabase.auth.getUser();
        const user = auth?.data?.user;
        if (user) {
            let actionType = ACTION_TYPES.STATUS_CHANGED;
            if (newStatus === "accepted") actionType = ACTION_TYPES.REFERRAL_ACCEPTED;
            else if (newStatus === "completed") actionType = ACTION_TYPES.REFERRAL_COMPLETED;
            else if (newStatus === "cancelled") actionType = ACTION_TYPES.REFERRAL_CANCELLED;

            const detail = note
                ? `${ref.target_discipline}: ${note}`
                : `${ref.target_discipline} — ${newStatus.toUpperCase()}`;

            await logCaseAction(ref.case_id, user.id, actionType, ref.status, detail).catch(() => {});
        }
    }

    return data;
}