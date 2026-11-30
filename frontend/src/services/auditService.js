import { supabase } from "../supabase.js";

export const ACTION_TYPES = {
    CASE_ASSIGNED:       "CASE_ASSIGNED",
    STATUS_CHANGED:      "STATUS_CHANGED",
    NOTES_SAVED:         "NOTES_SAVED",
    CASE_SUBMITTED:      "CASE_SUBMITTED",
    FEEDBACK_ADDED:      "FEEDBACK_ADDED",
    CASE_SIGNED_OFF:     "CASE_SIGNED_OFF",
    CASE_RETURNED:       "CASE_RETURNED",
    REFERRAL_REQUESTED:  "REFERRAL_REQUESTED",
    REFERRAL_ACCEPTED:   "REFERRAL_ACCEPTED",
    REFERRAL_COMPLETED:          "REFERRAL_COMPLETED",
    REFERRAL_CANCELLED:          "REFERRAL_CANCELLED",
    LAB_ORDERED:                 "LAB_ORDERED",
    IMAGING_ORDERED:             "IMAGING_ORDERED",
    DIAGNOSTIC_RESULT_ADDED:     "DIAGNOSTIC_RESULT_ADDED",
    DIAGNOSTIC_ORDER_CANCELLED:  "DIAGNOSTIC_ORDER_CANCELLED",
    ADDENDUM_SUBMITTED:          "ADDENDUM_SUBMITTED",
};

export async function logCaseAction(caseId, actorId, actionType, oldValue = null, newValue = null) {
    const { error } = await supabase
        .from("audit_logs")
        .insert({ case_id: caseId, actor_id: actorId, action_type: actionType, old_value: oldValue, new_value: newValue });

    if (error) throw error;
}

export async function getCaseAuditLogs(caseId) {
    const { data, error } = await supabase
        .from("audit_logs")
        .select(`
            id,
            actor_id,
            action_type,
            old_value,
            new_value,
            created_at,
            profiles!actor_id ( first_name, last_name )
        `)
        .eq("case_id", caseId)
        .order("created_at", { ascending: false });

    if (error) throw error;
    return data;
}

// HIPAA: record that the signed-in user opened a patient record or case chart.
// Runs in the background so a logging hiccup never blocks the chart.
export function logRecordView(table, id) {
    if (!id) return;
    supabase.rpc("log_record_view", { record_table: table, record_id: id })
        .then(({ error }) => { if (error) console.error("Could not log record view"); });
}

// HIPAA: record a patient file download. Awaited, so the file is only created once the export is logged.
export async function logPatientExport(format, count) {
    const { error } = await supabase.rpc("log_patient_export", { p_format: format, p_count: count });
    if (error) throw new Error("Could not record this export, so the file was not created. Try again.");
}

// Local calendar dates (YYYY-MM-DD) become the start of "from" and the start of the day after "to".
function dayRange(from, to) {
    const start = from ? new Date(`${from}T00:00:00`) : null;
    const end = to ? new Date(`${to}T00:00:00`) : null;
    if (end) end.setDate(end.getDate() + 1);
    return { p_from: start?.toISOString() ?? null, p_to: end?.toISOString() ?? null };
}

// Admin screen: one page of the HIPAA audit log, filtered field by field, with names filled in.
export async function getPhiAuditLog({ who = "", patient = "", action = "", record = "", from = "", to = "", page = 1, pageSize = 50 }) {
    const { data, error } = await supabase.rpc("get_phi_audit_log", {
        p_who: who.trim() || null, p_patient: patient.trim() || null,
        p_action: action || null, p_record: record || null,
        ...dayRange(from, to), p_page: page, p_page_size: pageSize,
    });
    if (error) throw new Error("Could not load the audit log.");
    return { rows: data ?? [], hasMore: Boolean(data?.[0]?.has_more) };
}

// Admin screen: one page of Supabase sign-in activity (sign-ins, sign-outs, password and account changes).
export async function getAuthAuditLog({ who = "", event = "", from = "", to = "", page = 1, pageSize = 50 }) {
    const { data, error } = await supabase.rpc("get_auth_audit_log", {
        p_who: who.trim() || null, p_event: event || null,
        ...dayRange(from, to), p_page: page, p_page_size: pageSize,
    });
    if (error) throw new Error("Could not load sign-in activity.");
    return { rows: data ?? [], hasMore: Boolean(data?.[0]?.has_more) };
}
