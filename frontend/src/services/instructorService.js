import { supabase } from "../supabase.js";
import { logCaseAction, ACTION_TYPES } from "./auditService.js";
import { validateGrade } from "../lib/grading.js";







export async function searchPatients(query) {

    let q = supabase
        .from("patients")
        .select("id, first_name, last_name, age, date_of_birth, sex, occupation, current_medications, last_visit_notes")
        .is("archived_at", null)
        .order("last_name");

    if (query.trim()) {
        q = q.or(
            `first_name.ilike.%${query}%,last_name.ilike.%${query}%`
        );
    }

    const { data, error } = await q.limit(50);
    if (error) throw error;
    return data;
}

export async function getPatientById(id) {
    const { data, error } = await supabase
        .from("patients")
        .select("*")
        .eq("id", id)
        .single();
    if (error) throw error;
    return data;
}

export async function getMyTemplates(courseId = null) {
    let query = supabase
        .from("patient_templates")
        .select("*")
        .order("created_at", { ascending: false });
    if (courseId) query = query.eq("course_id", courseId);
    const { data, error } = await query;
    if (error) throw error;
    return data;
}

export async function getTemplateById(id) {
    const { data, error } = await supabase
        .from("patient_templates")
        .select("*")
        .eq("id", id)
        .single();
    if (error) throw error;
    return data;
}

export async function createTemplate(templateData) {
    const { data: { user } } = await supabase.auth.getUser();
    const { data, error } = await supabase
        .from("patient_templates")
        .insert({ ...templateData, instructor_id: user.id })
        .select()
        .single();
    if (error) throw error;
    return data;
}

export async function updateTemplate(id, templateData) {
    const { data, error } = await supabase
        .from("patient_templates")
        .update(templateData)
        .eq("id", id)
        .select()
        .single();
    if (error) throw error;
    return data;
}

export async function deleteTemplate(id) {
    const { error } = await supabase
        .from("patient_templates")
        .delete()
        .eq("id", id);
    if (error) throw error;
}

export async function getMyCourses() {
    const { data: { user } } = await supabase.auth.getUser();
    const { data, error } = await supabase
        .from("courses")
        .select("id, course_number, crn, discipline")
        .eq("instructor_id", user.id)
        .order("course_number");
    if (error) throw error;
    return data;
}

export async function getCourseById(courseId) {
    const { data, error } = await supabase
        .from("courses")
        
        .select("id, course_number, crn, discipline, vital_range_warnings, instructor_id, profiles!instructor_id ( first_name, last_name )")
        .eq("id", courseId)
        .single();
    if (error) throw error;
    return data;
}

export async function getCourseAssignedCases(courseId) {
    const { data, error } = await supabase
        .from("assigned_cases")
        .select(`
            id, encounter_status, assigned_at, due_date, score, max_score,
            encounter_notes, addendums, rubric_scores,
            instructor_feedback, chart_annotations, template_id, patient_snapshot,
            patient_templates ( title, target_year, discipline, first_name, last_name, chief_complaint, traps, rubric_criteria, expectations_rubric, answer_key ),
            profiles!student_id ( user_id, first_name, last_name )
        `)
        .eq("course_id", courseId)
        .order("assigned_at", { ascending: false });
    if (error) throw error;
    return data;
}

export async function getAllCourses() {
    const { data, error } = await supabase
        .from("courses")
        .select("id, course_number, crn, discipline, vital_range_warnings, instructor_id, profiles!instructor_id ( first_name, last_name )")
        .order("course_number");
    if (error) throw error;
    return data;
}

export async function createCourse({ course_number, crn, discipline, instructor_id }) {
    const { data: { user } } = await supabase.auth.getUser();
    const { data, error } = await supabase
        .from("courses")
        .insert({ instructor_id: instructor_id || user.id, course_number: course_number.trim(), crn: crn.trim(), discipline: discipline || null })
        .select("id, course_number, crn, discipline, vital_range_warnings, instructor_id, profiles!instructor_id ( first_name, last_name )")
        .single();
    if (error) throw error;
    return data;
}

export async function updateCourse(courseId, { course_number, crn, discipline, instructor_id }) {
    const changes = { course_number: course_number.trim(), crn: crn.trim(), discipline: discipline || null };
    if (instructor_id) changes.instructor_id = instructor_id;
    const { data, error } = await supabase
        .from("courses")
        .update(changes)
        .eq("id", courseId)
        .select("id, course_number, crn, discipline, vital_range_warnings, instructor_id, profiles!instructor_id ( first_name, last_name )")
        .single();
    if (error) throw error;
    return data;
}

// Course setting: flag vitals outside the normal ranges on this course's case charts.
export async function setCourseVitalRangeWarnings(courseId, enabled) {
    const { data, error } = await supabase
        .from("courses")
        .update({ vital_range_warnings: Boolean(enabled) })
        .eq("id", courseId)
        .select("vital_range_warnings")
        .single();
    if (error) throw error;
    return data.vital_range_warnings;
}

export async function deleteCourse(courseId) {
    const { error } = await supabase
        .from("courses")
        .delete()
        .eq("id", courseId);
    if (error) throw error;
}

// Active instructors an admin can assign to a course.
export async function getInstructors() {
    const { data, error } = await supabase
        .from("profiles")
        .select("user_id, first_name, last_name")
        .eq("account_type", "instructor")
        .eq("active", true)
        .order("last_name");
    if (error) throw error;
    return data;
}

export async function getClinicalRoles() {
    const { data, error } = await supabase
        .from("roles")
        .select("role_name, display_name")
        .eq("is_clinical", true)
        .eq("active", true)
        .order("display_name");
    if (error) throw error;
    return data;
}

export async function getCourseStudents(courseId) {
    const [enrollments, emailRows] = await Promise.all([
        supabase
            .from("course_enrollments")
            .select("student_id, profiles!student_id ( user_id, first_name, last_name )")
            .eq("course_id", courseId)
            .then(({ data, error }) => { if (error) throw error; return data; }),
        supabase
            .rpc("get_course_student_emails", { p_course_id: courseId })
            .then(({ data, error }) => { if (error) throw error; return data ?? []; }),
    ]);
    const emailMap = Object.fromEntries(emailRows.map((r) => [r.user_id, r.email]));
    return enrollments
        .map((row) => row.profiles)
        .filter(Boolean)
        .map((p) => ({ ...p, email: emailMap[p.user_id] ?? null }));
}

export async function unenrollStudent(courseId, studentId) {
    const { data, error } = await supabase
        .from("course_enrollments")
        .delete()
        .eq("course_id", courseId)
        .eq("student_id", studentId)
        .select("id");
    if (error) throw error;
    if (!data?.length) throw new Error("The student was not removed. Refresh the roster and try again.");
}

export async function getMyEnrolledCourses() {
    const { data, error } = await supabase
        .from("course_enrollments")
        .select("courses ( id, course_number, crn, discipline, profiles!instructor_id ( first_name, last_name ) )");
    if (error) throw error;
    return data.map((row) => row.courses).filter(Boolean);
}

export async function getMyCourseCases(courseId) {
    const { data, error } = await supabase
        .from("assigned_cases")
        .select(`
            id, encounter_status, assigned_at, due_date, score, max_score,
            encounter_notes, addendums,
            instructor_feedback, chart_annotations, patient_snapshot,
            sim_encounter:simulation_encounters!assigned_case_id ( id, status, simulation_id )
        `)
        .eq("course_id", courseId)
        .order("due_date", { ascending: true, nullsFirst: false });
    if (error) throw error;
    return data;
}

export async function getStudents() {

    const { data, error } = await supabase
        .from("profiles")
        .select("user_id, first_name, last_name")
        .eq("account_type", "student")
        .eq("active", true)
        .order("last_name");
    if (error) throw error;
    return data;
}

export async function getMyAssignedCases(includeArchived = false) {
    let query = supabase
        .from("assigned_cases")
        .select(`
            *,
            patient_templates ( title, target_year, discipline, first_name, last_name, chief_complaint, traps, rubric_criteria, expectations_rubric, answer_key ),
            profiles!student_id ( first_name, last_name )
        `)
        .order("assigned_at", { ascending: false });
    if (!includeArchived) query = query.eq("is_archived", false);
    const { data, error } = await query;
    if (error) throw error;
    return data ?? [];
}

export async function archiveCase(caseId) {
    const { data, error } = await supabase
        .from("assigned_cases")
        .update({ is_archived: true, updated_at: new Date().toISOString() })
        .eq("id", caseId)
        .select()
        .single();
    if (error) throw error;
    return data;
}

export async function unarchiveCase(caseId) {
    const { data, error } = await supabase
        .from("assigned_cases")
        .update({ is_archived: false, updated_at: new Date().toISOString() })
        .eq("id", caseId)
        .select()
        .single();
    if (error) throw error;
    return data;
}

export async function signOffCase(caseId, instructorFeedback) {
    const { data: { user } } = await supabase.auth.getUser();
    const { data, error } = await supabase
        .from("assigned_cases")
        .update({ encounter_status: "completed", instructor_feedback: instructorFeedback, updated_at: new Date().toISOString() })
        .eq("id", caseId)
        .select()
        .single();
    if (error) throw error;
    await logCaseAction(caseId, user.id, ACTION_TYPES.CASE_SIGNED_OFF, "pending review", "completed").catch(() => { });
    if (instructorFeedback?.trim()) {
        await logCaseAction(caseId, user.id, ACTION_TYPES.FEEDBACK_ADDED, null, instructorFeedback.trim()).catch(() => { });
    }
    return data;
}

export async function returnCase(caseId, instructorFeedback) {
    const { data: { user } } = await supabase.auth.getUser();
    const { data, error } = await supabase
        .from("assigned_cases")
        .update({ encounter_status: "revision_requested", instructor_feedback: instructorFeedback, updated_at: new Date().toISOString() })
        .eq("id", caseId)
        .select()
        .single();
    if (error) throw error;
    await logCaseAction(caseId, user.id, ACTION_TYPES.CASE_RETURNED, "pending review", "revision_requested").catch(() => { });
    if (instructorFeedback?.trim()) {
        await logCaseAction(caseId, user.id, ACTION_TYPES.FEEDBACK_ADDED, null, instructorFeedback.trim()).catch(() => { });
    }
    return data;
}

export async function gradeCase(caseId, { criteria, rubricScores, chartAnnotations, feedback, decision }) {
    if (!["approve", "return"].includes(decision)) throw new Error("Choose sign-off or return for revision.");
    const grade = validateGrade(criteria, rubricScores);
    const { data: { user } } = await supabase.auth.getUser();
    const newStatus = decision === "approve" ? "completed" : "revision_requested";

    const { data, error } = await supabase
        .from("assigned_cases")
        .update({
            encounter_status: newStatus,
            rubric_scores: grade.rubricScores,
            chart_annotations: chartAnnotations,
            score: grade.score,
            max_score: grade.maxScore,
            instructor_feedback: feedback,
            updated_at: new Date().toISOString(),
        })
        .eq("id", caseId)
        .select()
        .single();

    if (error) throw error;

    const actionType = decision === "approve" ? ACTION_TYPES.CASE_SIGNED_OFF : ACTION_TYPES.CASE_RETURNED;
    await logCaseAction(caseId, user.id, actionType, "pending review", newStatus).catch(() => { });
    if (feedback?.trim()) {
        await logCaseAction(caseId, user.id, ACTION_TYPES.FEEDBACK_ADDED, null, feedback.trim()).catch(() => { });
    }

    return data;
}

export async function assignCase(templateId, studentId, patientSnapshot, dueDate = null, assignmentNotes = null, courseId = null) {
    const { data: { user } } = await supabase.auth.getUser();
    const { data, error } = await supabase
        .from("assigned_cases")
        .insert({
            template_id: templateId,
            student_id: studentId,
            assigned_by: user.id,
            patient_snapshot: patientSnapshot,
            due_date: dueDate || null,
            assignment_notes: assignmentNotes || null,
            course_id: courseId || null,
        })
        .select()
        .single();
    if (error) throw error;
    await logCaseAction(data.id, user.id, ACTION_TYPES.CASE_ASSIGNED, null, studentId).catch(() => { });

    if (patientSnapshot?.initial_referral?.target_discipline) {
        const priority = patientSnapshot.initial_referral.priority || "routine";
        const reason = patientSnapshot.initial_referral.reason?.trim() || "Initial consult requested";
        const { error: refError } = await supabase.from("referrals").insert({
            case_id: data.id,
            referring_user_id: user.id,
            target_discipline: patientSnapshot.initial_referral.target_discipline,
            priority,
            reason,
            notes: patientSnapshot.initial_referral.notes?.trim() || null,
            background: patientSnapshot.initial_referral.background?.trim() || null,
            assessment: patientSnapshot.initial_referral.assessment?.trim() || null,
            recommendation: patientSnapshot.initial_referral.recommendation?.trim() || null,
        });
        if (refError) {
            console.error("Failed to seed initial referral:", refError);
        } else {
            const detail = `${patientSnapshot.initial_referral.target_discipline} (${priority.toUpperCase()}) — ${reason}`;
            await logCaseAction(data.id, user.id, ACTION_TYPES.REFERRAL_REQUESTED, null, detail).catch(() => { });
        }
    }

    return data;
}

export async function getCourseSimulations(courseId) {
    const { data, error } = await supabase
        .from("simulations")
        .select(`
            id, title, status, mode, started_at, ended_at, created_at,
            simulation_participants ( user_id, sim_role, round, instructor_feedback, rubric_scores, reviewed_at, reviewed_by )
        `)
        .eq("course_id", courseId)
        .neq("status", "draft")
        .order("created_at", { ascending: false });
    if (error) throw error;
    return data || [];
}

export async function gradeSimParticipant(simId, userId, round, { score, feedback, fd_flags }) {
    const { data: { user } } = await supabase.auth.getUser();
    const { data, error } = await supabase
        .from("simulation_participants")
        .update({
            rubric_scores: { score: score !== "" && score !== null ? Number(score) : null, fd_flags },
            instructor_feedback: feedback?.trim() || null,
            reviewed_by: user.id,
            reviewed_at: new Date().toISOString(),
        })
        .eq("simulation_id", simId)
        .eq("user_id", userId)
        .eq("round", round)
        .select();
    if (error) throw error;
    return data?.[0];
}

// ── Course Announcements ──────────────────────────────────────────────────────

export async function getCourseAnnouncements(courseId) {
    const { data, error } = await supabase
        .from("course_announcements")
        .select("id, title, body, created_at, author_id, profiles!author_id ( first_name, last_name )")
        .eq("course_id", courseId)
        .order("created_at", { ascending: false });
    if (error) throw error;
    return data;
}

export async function createAnnouncement(courseId, { title, body }) {
    const { data: { user } } = await supabase.auth.getUser();
    
    const { data, error } = await supabase
        .from("course_announcements")
        .insert({ course_id: courseId, author_id: user.id, title: title.trim(), body: body.trim() })
        .select("id, title, body, created_at, author_id, profiles!author_id ( first_name, last_name )")
        .single();
        
    if (error) throw error;
    return data;
}

export async function deleteAnnouncement(announcementId) {

    const { error } = await supabase
        .from("course_announcements")
        .delete()
        .eq("id", announcementId);
    if (error) throw error;
}
