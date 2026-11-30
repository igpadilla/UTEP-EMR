import React, { useEffect, useState } from "react";
import INSURANCE_PLANS from "../data/insurance_plans.json";
import { supabase } from "../supabase.js";

import {
    getCourseById,
    getCourseStudents,
    getCourseAssignedCases,
    getCourseAnnouncements,
    getClinicalRoles,
    getStudents,
    updateCourse,
    setCourseVitalRangeWarnings,
    unenrollStudent,
    createAnnouncement,
    deleteAnnouncement,
    gradeCase,
    getCourseSimulations,
    gradeSimParticipant,
} from "../services/instructorService.js";
import { getCaseCriteria, previewGrade } from "../lib/grading.js";
import { formatFullName, formatInitials, formatLastFirst } from "../lib/formatName.js";
import PTSoapNote from "../components/PTSoapNote.jsx";
import DynamicClinicalNoteForm from "../components/DynamicClinicalNoteForm.jsx";
import ClinicalNoteAddendums from "../components/ClinicalNoteAddendums.jsx";
import InstructorCases from "./InstructorCases.jsx";
import TemplateBuilder from "./TemplateBuilder.jsx";
import PatientManager from "./PatientManager.jsx";
import PatientChart from "./PatientChart.jsx";
import { logRecordView } from "../services/auditService.js";
import CaseAssign from "./CaseAssign.jsx";
import SimulationList from "./SimulationList.jsx";
import { getSimEvents } from "../services/simulationService.js";
import BulkStudentImport from "../components/BulkStudentImport.jsx";
import { enrollStudent } from "../services/students.js";

const DISCIPLINE_BANNERS = {
    pharmacy:                  "linear-gradient(135deg, #0369a1 0%, #0891b2 100%)",
    nursing:                   "linear-gradient(135deg, #7c3aed 0%, #a855f7 100%)",
    physical_therapy:          "linear-gradient(135deg, #047857 0%, #10b981 100%)",
    occupational_therapy:      "linear-gradient(135deg, #b45309 0%, #f59e0b 100%)",
    psychology:                "linear-gradient(135deg, #0f172a 0%, #334155 100%)",
    psychiatry:                "linear-gradient(135deg, #1e3a5f 0%, #2563eb 100%)",
    speech_language_pathology: "linear-gradient(135deg, #be185d 0%, #ec4899 100%)",
    social_work:               "linear-gradient(135deg, #065f46 0%, #059669 100%)",
    inpatient_physician:       "linear-gradient(135deg, #991b1b 0%, #ef4444 100%)",
};
const DEFAULT_BANNER = "linear-gradient(135deg, #475569 0%, #94a3b8 100%)";

const DISCIPLINE_ABBR = {
    pharmacy:                  "PHARM",
    nursing:                   "NURS",
    physical_therapy:          "PT",
    occupational_therapy:      "OT",
    psychology:                "PSYC",
    psychiatry:                "PSYC",
    speech_language_pathology: "SLP",
    social_work:               "SW",
    inpatient_physician:       "MD",
};


const TABS = [
    { id: "home",          label: "Home"          },
    { id: "cases",         label: "Cases"         },
    { id: "patients",      label: "Patients"      },
    { id: "roster",        label: "Roster"        },
    { id: "gradebook",     label: "Gradebook"     },
    { id: "simulations",   label: "Simulations"   },
    { id: "announcements", label: "Announcements" },
    { id: "settings",      label: "Settings"      },
];

function formatDate(iso) {
    return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}



export default function CourseDetail({ courseId, onNavigate, canManageStudents = false }) {
    const [course, setCourse] = useState(null);
    const [students, setStudents] = useState([]);
    const [cases, setCases] = useState([]);
    const [roles, setRoles] = useState([]);
    const [announcements, setAnnouncements] = useState([]);
    const [currentUserId, setCurrentUserId] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [activeTab, setActiveTab] = useState("home");
    // null = show cases list; { templateId } = show embedded builder/assign
    const [builderState, setBuilderState] = useState(null);
    const [assignState, setAssignState] = useState(null);

    // Settings / edit state
    const [editing, setEditing] = useState(false);
    const [editForm, setEditForm] = useState({ course_number: "", crn: "", discipline: "" });
    const [saving, setSaving] = useState(false);
    const [editError, setEditError] = useState("");
    const [vitalRangesSaving, setVitalRangesSaving] = useState(false);
    const [vitalRangesError, setVitalRangesError] = useState("");

    // Roster state
    const [unenrollingId, setUnenrollingId] = useState(null);
    const [availableStudents, setAvailableStudents] = useState([]);
    const [studentToEnroll, setStudentToEnroll] = useState("");
    const [enrolling, setEnrolling] = useState(false);
    const [rosterError, setRosterError] = useState("");
    const [showImport, setShowImport] = useState(false);

    // Simulations
    const [courseSimulations, setCourseSimulations] = useState([]);
    const [dismissedPopups, setDismissedPopups] = useState(new Set());

    // Sim grading modal
    const [simGrade, setSimGrade] = useState(null); // { sim, student, events, fdEncounters, loading }
    const [simGradeFeedback, setSimGradeFeedback] = useState("");
    const [simGradeScore, setSimGradeScore] = useState("");
    const [simGradeFlags, setSimGradeFlags] = useState({}); // { [enc_id]: { wrong_patient, wrong_insurance, deduction } }
    const [simGradeSubmitting, setSimGradeSubmitting] = useState(false);
    const [simGradeError, setSimGradeError] = useState("");

    // Gradebook drill-down
    const [gradebookStudent, setGradebookStudent] = useState(null);

    // Grading modal (launched from gradebook)
    const [reviewCase, setReviewCase] = useState(null);
    const [reviewView, setReviewView] = useState("note");   // Case Review: "note" or "chart"
    const [reviewSubmitting, setReviewSubmitting] = useState(false);
    const [reviewEditing, setReviewEditing] = useState(false);
    const [reviewError, setReviewError] = useState("");
    const [feedback, setFeedback] = useState("");
    const [rubricScores, setRubricScores] = useState({});
    const [annotations, setAnnotations] = useState([]);
    const [annotationDraft, setAnnotationDraft] = useState("");
    const [annotationTarget, setAnnotationTarget] = useState("General");
    const [showAnswerKey, setShowAnswerKey] = useState(true);

    // Patient modal
    const [patientModalId, setPatientModalId] = useState(null);

    // Announcements state
    const [annForm, setAnnForm] = useState({ title: "", body: "" });
    const [annPosting, setAnnPosting] = useState(false);
    const [annError, setAnnError] = useState("");
    const [annComposing, setAnnComposing] = useState(false);
    const [deletingAnnId, setDeletingAnnId] = useState(null);

    useEffect(() => {
        async function load() {
            try {
                const { data: { user } } = await supabase.auth.getUser();
                setCurrentUserId(user?.id ?? null);
                const [c, s, ca, r, ann, sims] = await Promise.all([
                    getCourseById(courseId),
                    getCourseStudents(courseId),
                    getCourseAssignedCases(courseId),
                    getClinicalRoles(),
                    getCourseAnnouncements(courseId).catch(() => []),
                    getCourseSimulations(courseId),
                ]);
                setCourse(c);
                setStudents(s);
                setCases(ca);
                setRoles(r);
                setAnnouncements(ann ?? []);
                setCourseSimulations(sims);
            } catch (err) {
                console.error(err);
                setError("Failed to load course.");
            }
            setLoading(false);
        }
        load();
    }, [courseId]);

    useEffect(() => {
        if (!canManageStudents) return;
        let cancelled = false;
        getStudents().then((rows) => { if (!cancelled) setAvailableStudents(rows); })
            .catch(() => { if (!cancelled) setRosterError("Could not load students, try again"); });
        return () => { cancelled = true; };
    }, [canManageStudents]);


    useEffect(() => {
        if (!courseId || loading || activeTab === "cases") return;
        getCourseAssignedCases(courseId)
            .then((ca) => setCases(ca ?? []))
            .catch(() => {});
    }, [activeTab, assignState, courseId]);


    //-------------------Settings-------------------
    function startEdit() {
        setEditForm({
            course_number: course.course_number,
            crn: course.crn,
            discipline: course.discipline ?? "",
        });
        setEditError("");
        setEditing(true);
    }

    async function handleSave() {
        if (!editForm.course_number.trim() || !editForm.crn.trim() || !editForm.discipline) {
            setEditError("Course number, CRN, and discipline are required.");
            return;
        }
        setSaving(true);
        setEditError("");
        try {
            const updated = await updateCourse(courseId, editForm);
            setCourse((prev) => ({ ...prev, ...updated }));
            setEditing(false);
        } catch (err) {
            console.error(err);
            setEditError("Failed to save changes.");
        }
        setSaving(false);
    }

    // ------------------- Roster -------------------
    async function handleUnenroll(studentId) {
        if (!canManageStudents) return;
        setUnenrollingId(studentId);
        setRosterError("");
        try {
            await unenrollStudent(courseId, studentId);
            setStudents((prev) => prev.filter((s) => s.user_id !== studentId));
        } catch (err) {
            console.error(err);
            setRosterError("Failed to unenroll student.");
        }
        setUnenrollingId(null);
    }

    async function reloadRoster() {
        try {
            const [roster, activeStudents] = await Promise.all([getCourseStudents(courseId), getStudents()]);
            setStudents(roster);
            setAvailableStudents(activeStudents);
        } catch {
            setRosterError("Could not refresh the roster, try again");
        }
    }

    async function handleEnroll(event) {
        event.preventDefault();
        if (!canManageStudents || !studentToEnroll) return;
        setEnrolling(true);
        setRosterError("");
        try {
            //     Use this course id so we do not enroll them into another class
            await enrollStudent(studentToEnroll, course.course_number, course.crn, course.id);
            setStudentToEnroll("");
            await reloadRoster();
        } catch (err) {
            setRosterError(err.message);
        } finally {
            setEnrolling(false);
        }
    }

    // ------------------- Announcements-------------------
    async function handlePostAnnouncement(e) {
        e.preventDefault();
        if (!annForm.title.trim() || !annForm.body.trim()) {
            setAnnError("Title and message are required.");
            return;
        }
        setAnnPosting(true);
        setAnnError("");
        try {
            const posted = await createAnnouncement(courseId, annForm);
            setAnnouncements((prev) => [posted, ...prev]);
            setAnnForm({ title: "", body: "" });
            setAnnComposing(false);
        } catch (err) {
            console.error(err);
            setAnnError("Failed to post announcement.");
        }
        setAnnPosting(false);
    }

    async function handleDeleteAnnouncement(id) {
        setDeletingAnnId(id);
        try {
            await deleteAnnouncement(id);
            setAnnouncements((prev) => prev.filter((a) => a.id !== id));
        } catch (err) {
            console.error(err);
        }
        setDeletingAnnId(null);
    }

    // ── Grading ──────────────────────────────────────────────────────────────
    async function toggleVitalRangeWarnings(enabled) {
        // Show the change right away; put it back if the save fails.
        setCourse((prev) => ({ ...prev, vital_range_warnings: enabled }));
        setVitalRangesSaving(true);
        setVitalRangesError("");
        try {
            const saved = await setCourseVitalRangeWarnings(courseId, enabled);
            setCourse((prev) => ({ ...prev, vital_range_warnings: saved }));
        } catch (err) {
            console.error(err);
            setCourse((prev) => ({ ...prev, vital_range_warnings: !enabled }));
            setVitalRangesError("Could not save this setting. Try again.");
        }
        setVitalRangesSaving(false);
    }

    function openReview(c) {
        logRecordView("assigned_cases", c.id);
        setReviewCase(c);
        setReviewView("note");
        setReviewError("");
        setReviewEditing(false);
        setFeedback(c.instructor_feedback ?? "");
        setAnnotations(c.chart_annotations ?? []);
        const criteria = getCaseCriteria(c);
        const saved = c.rubric_scores ?? {};
        const initial = {};
        criteria.forEach((crit) => { initial[crit.key] = saved[crit.key] ?? ""; });
        setRubricScores(initial);
        setAnnotationDraft("");
        setAnnotationTarget("General");
        setShowAnswerKey(true);
    }

    function closeReview() {
        setReviewCase(null);
        setReviewError("");
        setFeedback("");
        setRubricScores({});
        setAnnotations([]);
        setReviewEditing(false);
    }

    function totalScore() {
        return reviewCase ? previewGrade(getCaseCriteria(reviewCase), rubricScores) : 0;
    }

    function maxScore() {
        if (!reviewCase) return 100;
        return getCaseCriteria(reviewCase).reduce((sum, c) => sum + Number(c.maxPoints), 0);
    }

    function addAnnotation() {
        if (!annotationDraft.trim()) return;
        setAnnotations((prev) => [...prev, { section: annotationTarget, comment: annotationDraft.trim(), at: new Date().toISOString() }]);
        setAnnotationDraft("");
    }

    function removeAnnotation(index) {
        setAnnotations((prev) => prev.filter((_, i) => i !== index));
    }

    function parseEncounterNotes(notes) {
        if (!notes) return null;
        if (typeof notes === "object") return notes;
        try { return JSON.parse(notes); } catch { return null; }
    }

    async function handleGradeSubmit(decision) {
        setReviewSubmitting(true);
        setReviewError("");
        const criteria = getCaseCriteria(reviewCase);
        try {
            const updated = await gradeCase(reviewCase.id, { criteria, rubricScores, chartAnnotations: annotations, feedback, decision });
            setCases((prev) => prev.map((c) => c.id === updated.id ? { ...c, ...updated } : c));
            closeReview();
        } catch (err) {
            console.error(err);
            setReviewError(err.message || "Failed to save grade. Please try again.");
        }
        setReviewSubmitting(false);
    }

    // ── Sim grading ──────────────────────────────────────────────────────────
    async function handleSimGradeSubmit() {
        setSimGradeSubmitting(true);
        setSimGradeError("");
        try {
            const fd_flags = Object.entries(simGradeFlags)
                .filter(([, f]) => f.wrong_patient || f.wrong_insurance)
                .map(([enc_id, f]) => ({ enc_id, ...f }));
            const updated = await gradeSimParticipant(simGrade.sim.id, simGrade.student.user_id, simGrade.participation.round, {
                score: simGradeScore,
                feedback: simGradeFeedback,
                fd_flags: fd_flags.length > 0 ? fd_flags : undefined,
            });
            // Update local courseSimulations state so the card reflects the new grade
            setCourseSimulations((prev) => prev.map((s) => {
                if (s.id !== simGrade.sim.id) return s;
                return {
                    ...s,
                    simulation_participants: s.simulation_participants.map((p) =>
                        p.user_id === simGrade.student.user_id && p.round === simGrade.participation.round ? { ...p, ...updated } : p
                    ),
                };
            }));
            setSimGrade(null);
        } catch (e) {
            setSimGradeError(e.message || "Failed to save grade.");
        }
        setSimGradeSubmitting(false);
    }

    async function openSimGrade(sim, student, participation) {
        setSimGrade({ sim, student, participation, events: null, fdEncounters: null, assignedCase: null, loading: true });
        setSimGradeFeedback(participation?.instructor_feedback ?? "");
        setSimGradeScore(participation?.rubric_scores?.score != null ? String(participation.rubric_scores.score) : "");
        // init flags from saved rubric_scores
        const savedFlags = {};
        (participation?.rubric_scores?.fd_flags ?? []).forEach(f => { savedFlags[f.enc_id] = f; });
        setSimGradeFlags(savedFlags);
        try {
            const [all, encounterRow, fdRows] = await Promise.all([
                getSimEvents(sim.id),
                participation?.sim_role === "med"
                    ? supabase
                        .from("simulation_encounters")
                        .select("assigned_case_id")
                        .eq("simulation_id", sim.id)
                        .eq("assigned_med_id", student.user_id)
                        .maybeSingle()
                        .then(({ data }) => data)
                    : Promise.resolve(null),
                participation?.sim_role === "front_desk"
                    ? supabase
                        .from("simulation_encounters")
                        .select("id, status, insurance_plan_id, template_id, patient_templates:patient_templates!template_id(first_name, last_name, expected_insurance_plan_id)")
                        .eq("simulation_id", sim.id)
                        .eq("checked_in_by", student.user_id)
                        .then(({ data }) => data ?? [])
                    : Promise.resolve(null),
            ]);
            const studentEvents = all.filter(e => e.actor_id === student.user_id);

            let assignedCase = null;
            if (encounterRow?.assigned_case_id) {
                const { data: caseData } = await supabase
                    .from("assigned_cases")
                    .select("id, encounter_notes, patient_snapshot, encounter_status")
                    .eq("id", encounterRow.assigned_case_id)
                    .single();
                assignedCase = caseData ?? null;
            }

            setSimGrade({ sim, student, participation, events: studentEvents, fdEncounters: fdRows, assignedCase, loading: false });
        } catch (e) {
            setSimGrade(prev => ({ ...prev, loading: false, error: e.message }));
        }
    }

    // ── Render ───────────────────────────────────────────────────────────────
    if (loading) {
        return (
            <main className="instructor-main">
                <p className="instructor-loading">Loading…</p>
            </main>
        );
    }

    if (error || !course) {
        return (
            <main className="instructor-main">
                <p className="form-message form-message-error">{error || "Course not found."}</p>
            </main>
        );
    }

    const instructor = course.profiles;
    const isOwner = currentUserId && course.instructor_id === currentUserId;

    const gradebook = students.map((s) => {
        const sc = cases.filter((c) => c.profiles?.user_id === s.user_id);
        const scored = sc.filter((c) => c.score != null);
        const avg = scored.length
            ? (scored.reduce((sum, c) => sum + Number(c.score), 0) / scored.length).toFixed(1)
            : null;
        return { student: s, cases: sc, avg };
    });

    const uniqueCaseGroups = new Set(cases.map((c) => c.template_id ?? c.id)).size;

    const banner = DISCIPLINE_BANNERS[course.discipline] ?? DEFAULT_BANNER;
    const disciplineLabel = roles.find((r) => r.role_name === course.discipline)?.display_name ?? course.discipline;
    const initials = formatInitials(instructor);

    return (
        <main style={{ paddingBottom: "2rem" }}>
            {/* ── Banner ──────────────────────────────────────── */}
            <div className="course-detail-banner" style={{ background: banner, minHeight: 0, padding: "1rem 2rem" }}>
                <div style={{ maxWidth: "1400px", margin: "0 auto", width: "100%", display: "flex", alignItems: "center", gap: "1.5rem" }}>
                    <button
                        type="button"
                        onClick={() => onNavigate("courses")}
                        style={{ background: "rgba(0,0,0,0.2)", color: "rgba(255,255,255,0.9)", border: "1px solid rgba(255,255,255,0.25)", borderRadius: "6px", padding: "0.3rem 0.75rem", fontSize: "0.8rem", cursor: "pointer", whiteSpace: "nowrap", flexShrink: 0 }}
                    >
                        ← Courses
                    </button>
                    <div style={{ borderLeft: "1px solid rgba(255,255,255,0.25)", paddingLeft: "1.5rem" }}>
                        <p className="course-detail-crn" style={{ margin: 0, marginBottom: "0.15rem" }}>
                            {course.discipline ? `${DISCIPLINE_ABBR[course.discipline] ?? disciplineLabel} · ` : ""}CRN {course.crn}
                        </p>
                        <h2 className="course-detail-title" style={{ fontSize: "1.35rem", margin: 0 }}>{course.course_number}</h2>
                    </div>
                </div>
            </div>

            {/*------------------- Layout: side nav + content -------------------*/}
            <div className="course-layout">

                {/* -------------------Side Nav -------------------*/}
                <nav className="course-sidenav" aria-label="Course sections">
                    {/* Instructor card */}
                    <div className="course-sidenav-faculty">
                        <div className="course-detail-faculty-avatar" style={{ width: 36, height: 36, fontSize: "0.8rem" }}>
                            {initials}
                        </div>
                        <div>
                            <div style={{ fontWeight: 600, fontSize: "0.8rem", color: "var(--text)" }}>
                                {formatFullName(instructor)}
                            </div>
                            <div style={{ fontSize: "0.7rem", color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                                Instructor
                            </div>
                        </div>
                    </div>

                    <div className="course-sidenav-divider" />

                    {/* Tab links */}
                    {TABS.filter((tab) => tab.id !== "cases" || isOwner).map((tab) => {
                        const activeSims = courseSimulations.filter(s => s.status === "active");
                        return (
                            <React.Fragment key={tab.id}>
                                <button
                                    className={`course-sidenav-item ${activeTab === tab.id ? "active" : ""} ${tab.disabled ? "course-sidenav-item-disabled" : ""}`}
                                    type="button"
                                    disabled={tab.disabled}
                                    title={tab.disabled ? "Coming soon" : undefined}
                                    onClick={() => {
                                        if (tab.disabled) return;
                                        setActiveTab(tab.id);
                                        setBuilderState(null);
                                        setAssignState(null);
                                    }}
                                >
                                    {tab.label}
                                    {tab.id === "cases" && uniqueCaseGroups > 0 && (
                                        <span className="course-sidenav-badge">{uniqueCaseGroups}</span>
                                    )}
                                    {tab.id === "roster" && students.length > 0 && (
                                        <span className="course-sidenav-badge">{students.length}</span>
                                    )}
                                    {tab.id === "gradebook" && cases.some((c) => c.encounter_status === "pending review") && (
                                        <span className="course-sidenav-badge" style={{ background: "#b45309", color: "#fff" }}>
                                            {cases.filter((c) => c.encounter_status === "pending review").length}
                                        </span>
                                    )}
                                    {tab.id === "simulations" && courseSimulations.length > 0 && (
                                        <span className="course-sidenav-badge">{courseSimulations.length}</span>
                                    )}
                                </button>
                                {tab.id === "simulations" && activeSims.filter(s => dismissedPopups.has(s.id)).map(sim => (
                                    <button key={sim.id} type="button"
                                        style={{ display: "flex", alignItems: "center", gap: "0.5rem",
                                            width: "100%", padding: "0.4rem 1rem 0.4rem 1.5rem",
                                            background: "#fefce8", border: "none", borderLeft: "3px solid #f59e0b",
                                            cursor: "pointer", fontSize: "0.78rem", color: "#92400e", textAlign: "left" }}
                                        onClick={() => onNavigate("simulationMonitor", sim.id, { courseId, courseName: course?.course_number })}>
                                        <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#f59e0b", flexShrink: 0 }} />
                                        Sim active — Monitor →
                                    </button>
                                ))}
                            </React.Fragment>
                        );
                    })}
                </nav>

                {/* ----------- Tab Content ---------------------- */}
                <div className="course-tab-content">

                    {/* Active sim popup — shown until dismissed, then collapses to sidenav sub-row */}
                    {courseSimulations.filter(s => s.status === "active" && !dismissedPopups.has(s.id)).map(sim => (
                        <div key={sim.id}
                            style={{ position: "fixed", inset: 0, zIndex: 1000,
                                background: "rgba(0,0,0,0.35)", display: "flex",
                                alignItems: "center", justifyContent: "center" }}
                            onClick={() => setDismissedPopups(prev => new Set([...prev, sim.id]))}>
                            <div style={{ background: "#fff", borderRadius: "12px", padding: "2rem",
                                boxShadow: "0 8px 32px rgba(0,0,0,0.18)", maxWidth: 420, width: "90%",
                                display: "flex", flexDirection: "column", gap: "1rem" }}
                                onClick={e => e.stopPropagation()}>
                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                                    <div>
                                        <p style={{ fontWeight: 700, fontSize: "1.1rem", margin: 0 }}>Simulation is live</p>
                                        <p style={{ color: "var(--text-muted)", margin: "0.25rem 0 0", fontSize: "0.9rem" }}>{sim.title}</p>
                                    </div>
                                    <button type="button"
                                        onClick={() => setDismissedPopups(prev => new Set([...prev, sim.id]))}
                                        style={{ background: "none", border: "none", cursor: "pointer", fontSize: "1.2rem",
                                            color: "var(--text-muted)", lineHeight: 1, padding: "0.1rem 0.3rem" }}>✕</button>
                                </div>
                                <p style={{ margin: 0, fontSize: "0.9rem", color: "var(--text-muted)" }}>
                                    Students are active. Open the monitor to track encounters in real time.
                                </p>
                                <div style={{ display: "flex", gap: "0.75rem", justifyContent: "flex-end" }}>
                                    <button type="button"
                                        style={{ background: "none", border: "none", cursor: "pointer",
                                            color: "var(--text-muted)", fontSize: "0.875rem", padding: "0.35rem 0.5rem" }}
                                        onClick={() => setDismissedPopups(prev => new Set([...prev, sim.id]))}>
                                        Dismiss
                                    </button>
                                    <button type="button" className="primary-button"
                                        style={{ padding: "0.45rem 1.1rem", fontSize: "0.875rem" }}
                                        onClick={() => onNavigate("simulationMonitor", sim.id, { courseId, courseName: course?.course_number })}>
                                        Open monitor →
                                    </button>
                                </div>
                            </div>
                        </div>
                    ))}

                    {/* ── HOME ── */}
                    {activeTab === "home" && (() => {
                        const pendingCases = cases.filter((c) => c.encounter_status === "pending review");
                        const completedCases = cases.filter((c) => c.encounter_status === "completed");
                        const activeSims = courseSimulations.filter((s) => s.status === "active");
                        return (
                            <div>
                                {/* Stats row */}
                                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "0.75rem", padding: "1.25rem 1.25rem 0" }}>
                                    {[
                                        { value: students.length,          label: "Students",       sub: "enrolled"                                                                  },
                                        { value: cases.length,             label: "Cases",          sub: `${completedCases.length} completed`                                        },
                                        { value: pendingCases.length,      label: "Pending Review", sub: pendingCases.length > 0 ? "need grading" : "all caught up", urgent: pendingCases.length > 0 },
                                        { value: courseSimulations.length, label: "Simulations",    sub: activeSims.length > 0 ? `${activeSims.length} active` : "none active"       },
                                    ].map(({ value, label, sub, urgent }) => (
                                        <div key={label} className="course-home-stat-card" style={{ borderTop: urgent ? "3px solid #b45309" : "3px solid transparent" }}>
                                            <div className="course-home-stat-value" style={{ fontSize: "1.5rem", color: urgent ? "#b45309" : "var(--text)" }}>{value}</div>
                                            <div className="course-home-stat-label" style={{ fontWeight: 600 }}>{label}</div>
                                            <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginTop: "0.1rem" }}>{sub}</div>
                                        </div>
                                    ))}
                                </div>

                                {/* Pending review list */}
                                <div style={{ margin: "1rem 1.25rem 0" }}>
                                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.6rem" }}>
                                        <p style={{ margin: 0, fontSize: "0.75rem", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-muted)" }}>
                                            {pendingCases.length > 0 ? "Needs Grading" : "Recent Submissions"}
                                        </p>
                                        {pendingCases.length > 0 && (
                                            <button type="button" className="secondary-action-button" style={{ fontSize: "0.75rem", padding: "0.2rem 0.6rem" }}
                                                onClick={() => setActiveTab("gradebook")}>
                                                Go to Gradebook →
                                            </button>
                                        )}
                                    </div>
                                    <div className="course-detail-section" style={{ padding: 0 }}>
                                        {pendingCases.length === 0 && completedCases.length === 0 ? (
                                            <p style={{ padding: "1.5rem 1.25rem", color: "var(--text-muted)", fontSize: "0.875rem", margin: 0 }}>
                                                No submissions yet.
                                            </p>
                                        ) : (pendingCases.length > 0 ? pendingCases : completedCases.slice(0, 5)).map((c) => {
                                            const snap = c.patient_snapshot ?? c.patient_templates ?? {};
                                            const student = c.profiles;
                                            return (
                                                <div key={c.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "0.75rem 1.25rem", borderBottom: "1px solid var(--border)", gap: "1rem" }}>
                                                    <div>
                                                        <div style={{ fontWeight: 500, fontSize: "0.875rem" }}>
                                                            {snap.first_name} {snap.last_name}
                                                            {snap.chief_complaint && <span style={{ color: "var(--text-muted)", fontWeight: 400 }}> — {snap.chief_complaint}</span>}
                                                        </div>
                                                        {student && (
                                                            <div style={{ fontSize: "0.78rem", color: "var(--text-muted)", marginTop: "0.1rem" }}>
                                                                {formatFullName(student)}
                                                            </div>
                                                        )}
                                                    </div>
                                                    {c.encounter_status === "pending review" && (
                                                        <button type="button" className="instructor-action-btn instructor-action-edit"
                                                            onClick={() => openReview(c)}>
                                                            Grade
                                                        </button>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>
                        );
                    })()}

                    {/* -------------------CASES -------------------*/}
                    {activeTab === "cases" && (
                        assignState !== null ? (
                            <CaseAssign
                                embedded
                                templateId={assignState.templateId}
                                fromCourseId={courseId}
                                fromCourseName={course.course_number}
                                onNavigate={onNavigate}
                                onClose={() => setAssignState(null)}
                            />
                        ) : builderState !== null ? (
                            <TemplateBuilder
                                embedded
                                templateId={builderState.templateId}
                                fromCourseId={courseId}
                                fromCourseName={course.course_number}
                                onNavigate={onNavigate}
                                onClose={() => setBuilderState(null)}
                            />
                        ) : (
                            <InstructorCases
                                embedded
                                fromCourseId={courseId}
                                fromCourseName={course.course_number}
                                onNavigate={onNavigate}
                                onOpenBuilder={(templateId) => setBuilderState({ templateId })}
                                onOpenAssign={(templateId) => setAssignState({ templateId })}
                            />
                        )
                    )}

                    {/* ------------------- PATIENTS-------------------*/}
                    {activeTab === "patients" && (
                    
                        <PatientManager
                            embedded
                            onNavigate={(page, id) => {
                                if (page === "patientChart") {
                                    setPatientModalId(id);
                                } else {
                                    onNavigate(page, id);
                                }
                            }}
                        />
                    )}

                    {/* ------------------- ROSTER ------------------- */}
                    {activeTab === "roster" && (
                    
                        <div>
                            <div className="course-tab-header">
                                <div>
                                    <h3 className="course-tab-title">Roster</h3>
                                    <p className="course-tab-subtitle">{students.length} student{students.length !== 1 ? "s" : ""} enrolled</p>
                                </div>
                                
                            </div>

                            {rosterError && <p className="form-message form-message-error" role="alert">{rosterError}
                                {canManageStudents && <button type="button" onClick={() => { setRosterError(""); reloadRoster(); }}>Refresh roster</button>}</p>}
                            {canManageStudents && <div className="student-form-panel">
                                <form className="student-form" onSubmit={handleEnroll}>
                                    <div className="student-form-field">
                                        <label htmlFor="roster-student">Student to enroll</label>
                                        <select id="roster-student" required value={studentToEnroll} disabled={enrolling}
                                            onChange={(event) => setStudentToEnroll(event.target.value)}>
                                            <option value="">Choose a student</option>
                                            {availableStudents.filter((student) => !students.some((enrolled) => enrolled.user_id === student.user_id))
                                                .map((student) => <option key={student.user_id} value={student.user_id}>{formatLastFirst(student)}</option>)}
                                        </select>
                                    </div>
                                    <div className="student-form-actions">
                                        <button className="primary-action-button" type="submit" disabled={enrolling}>{enrolling ? "Enrolling…" : "Enroll student"}</button>
                                        <button className="secondary-action-button" type="button" disabled={enrolling} onClick={() => setShowImport((value) => !value)}>
                                            {showImport ? "Hide Roster Import" : "Import Roster (CSV/XML)"}</button>
                                    </div>
                                </form>
                                {showImport && <BulkStudentImport course={course} onImported={reloadRoster} />}
                            </div>}

                            <div className="course-detail-section">
                                {students.length === 0 ? (
                                    <div className="patients-empty-state" style={{ padding: "3rem 1.25rem" }}>
                                        <div className="patients-empty-icon" aria-hidden="true">👥</div>
                                        <strong>No students enrolled</strong>
                                        <p>{canManageStudents ? "Choose a student or import a roster above" : "An admin can add students to this course"}</p>
                                    </div>
                                ) : (
                                    <>
                                        <div style={{ display: "grid", gridTemplateColumns: canManageStudents ? "1fr 1fr 120px 80px" : "1fr 1fr 120px", gap: "1rem", padding: "0.6rem 1.25rem", background: "#f8fafc", fontWeight: 600, fontSize: "0.75rem", textTransform: "uppercase", letterSpacing: "0.04em", color: "var(--text-muted)", borderBottom: "1px solid var(--border)" }}>
                                            <span>Student</span>
                                            <span>Email</span>
                                            <span>Cases Assigned</span>
                                            {canManageStudents && <span />}
                                        </div>
                                        {students.map((s) => {
                                            const studentCases = cases.filter((c) => c.profiles?.user_id === s.user_id);
                                            return (
                                                <div key={s.user_id} style={{ display: "grid", gridTemplateColumns: canManageStudents ? "1fr 1fr 120px 80px" : "1fr 1fr 120px", gap: "1rem", padding: "0.75rem 1.25rem", borderBottom: "1px solid var(--border)", fontSize: "0.875rem", alignItems: "center" }}>
                                                    <span style={{ fontWeight: 500, color: "var(--text)" }}>
                                                        {formatLastFirst(s)}
                                                    </span>
                                                    <span style={{ color: "var(--text-muted)" }}>{s.email ?? "—"}</span>
                                                    <span style={{ color: "var(--text-muted)" }}>{studentCases.length}</span>
                                                    {canManageStudents && (
                                                        <button
                                                            className="secondary-action-button"
                                                            type="button"
                                                            onClick={() => handleUnenroll(s.user_id)}
                                                            disabled={unenrollingId === s.user_id}
                                                            style={{ fontSize: "0.75rem", padding: "0.2rem 0.6rem", color: "#dc2626" }}
                                                        >
                                                            {unenrollingId === s.user_id ? "Removing…" : "Remove"}
                                                        </button>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </>
                                )}
                            </div>
                        </div>
                    )}

                    {/* ── GRADEBOOK ── */}
                    {activeTab === "gradebook" && (
                        <div>
                            <div className="course-tab-header">
                                <div>
                                    <h3 className="course-tab-title">Gradebook</h3>
                                    <p className="course-tab-subtitle">
                                        {gradebook.filter((r) => r.avg !== null).length} of {gradebook.length} student{gradebook.length !== 1 ? "s" : ""} scored
                                    </p>
                                </div>
                            </div>

                            <div className="course-detail-section">
                                {gradebook.length === 0 ? (
                                    <div className="patients-empty-state" style={{ padding: "3rem 1.25rem" }}>
                                        <div className="patients-empty-icon" aria-hidden="true">📊</div>
                                        <strong>No grades yet</strong>
                                        <p>Grades will appear here once students complete and you review their cases.</p>
                                    </div>
                                ) : (
                                    <>
                                        <div style={{ display: "grid", gridTemplateColumns: "1fr 56px 56px 120px 90px", gap: "0.75rem", padding: "0.6rem 1.25rem", background: "#f8fafc", fontWeight: 600, fontSize: "0.72rem", textTransform: "uppercase", letterSpacing: "0.04em", color: "var(--text-muted)", borderBottom: "1px solid var(--border)" }}>
                                            <span>Student</span>
                                            <span>Cases</span>
                                            <span>Sims</span>
                                            <span>Completed</span>
                                            <span style={{ textAlign: "right" }}>Avg</span>
                                        </div>
                                        {gradebook.map(({ student, cases: sc, avg }) => {
                                            const completed = sc.filter((c) => c.encounter_status === "completed").length;
                                            const pct = sc.length > 0 ? Math.round((completed / sc.length) * 100) : 0;
                                            const simCount = courseSimulations.filter(sim =>
                                                sim.simulation_participants?.some(p => p.user_id === student.user_id)
                                            ).length;
                                            return (
                                                <div
                                                    key={student.user_id}
                                                    style={{ display: "grid", gridTemplateColumns: "1fr 56px 56px 120px 90px", gap: "0.75rem", padding: "0.75rem 1.25rem", borderBottom: "1px solid var(--border)", fontSize: "0.875rem", alignItems: "center", cursor: "pointer" }}
                                                    onClick={() => setGradebookStudent(student)}
                                                    role="button"
                                                    tabIndex={0}
                                                    onKeyDown={(e) => e.key === "Enter" && setGradebookStudent(student)}
                                                >
                                                    <span style={{ fontWeight: 500, color: "#0284c7", textDecoration: "underline" }}>
                                                        {formatLastFirst(student)}
                                                    </span>
                                                    <span style={{ color: "var(--text-muted)" }}>{sc.length}</span>
                                                    <span>
                                                        {simCount > 0
                                                            ? <span style={{ background: "#fef3c7", color: "#b45309", borderRadius: 4, padding: "0.1rem 0.4rem", fontSize: "0.75rem", fontWeight: 600 }}>{simCount}</span>
                                                            : <span style={{ color: "var(--text-muted)" }}>—</span>}
                                                    </span>
                                                    <div>
                                                        <div style={{ fontSize: "0.8rem", color: completed === sc.length && sc.length > 0 ? "#047857" : "var(--text-muted)", marginBottom: "0.2rem" }}>
                                                            {completed}/{sc.length}
                                                        </div>
                                                        <div style={{ height: 4, borderRadius: 2, background: "var(--border)", overflow: "hidden" }}>
                                                        
                                                            <div style={{ height: "100%", width: `${pct}%`, background: pct === 100 ? "#047857" : "#0284c7", borderRadius: 2, transition: "width 0.3s" }} />
                                                        </div>
                                                    </div>
                                                    <span style={{ fontWeight: avg !== null ? 600 : 400, color: avg !== null ? "var(--text)" : "var(--text-muted)", textAlign: "right" }}>
                                                        {avg !== null ? avg : "—"}
                                                    </span>
                                                </div>
                                            );
                                        })}
                                    </>
                                )}
                            </div>
                        </div>
                    )}
                    
                    

                    {/* ------------------- ANNOUNCEMENTS ------------------- */}
                    {activeTab === "announcements" && (
                        <div>
                            <div className="course-tab-header">
                                <div>
                                    <h3 className="course-tab-title">Announcements</h3>
                                    <p className="course-tab-subtitle">Post updates visible to all enrolled students</p>
                                </div>
                                {isOwner && !annComposing && (
                                    <button
                                        className="primary-action-button"
                                        type="button"
                                        onClick={() => setAnnComposing(true)}
                                    >
                                        + New Announcement
                                    </button>
                                )}
                            </div>

                            {/* Compose form */}
                            {annComposing && (
                            
                                <div className="course-detail-section" style={{ marginBottom: "1rem", padding: "1.25rem" }}>
                                    <h4 style={{ margin: "0 0 1rem", fontSize: "0.9rem", fontWeight: 600 }}>New Announcement</h4>
                                    <form onSubmit={handlePostAnnouncement} style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                                        <div className="student-form-field">
                                            <label>Title</label>
                                            <input
                                                type="text"
                                                placeholder="e.g. Midterm case due Friday"
                                                value={annForm.title}
                                                onChange={(e) => setAnnForm((p) => ({ ...p, title: e.target.value }))}
                                                disabled={annPosting}
                                                autoFocus
                                            />
                                        </div>
                                        <div className="student-form-field">
                                            <label>Message</label>
                                            <textarea
                                                rows={4}
                                                placeholder="Write your announcement here…"
                                                value={annForm.body}
                                                onChange={(e) => setAnnForm((p) => ({ ...p, body: e.target.value }))}
                                                disabled={annPosting}
                                                style={{ resize: "vertical", fontFamily: "inherit", fontSize: "0.875rem", padding: "0.5rem 0.75rem", border: "1px solid var(--border)", borderRadius: "0.375rem", width: "100%", boxSizing: "border-box" }}
                                            />
                                        </div>
                                        {annError && <p className="form-message form-message-error" style={{ margin: 0 }}>{annError}</p>}
                                        <div style={{ display: "flex", gap: "0.5rem" }}>
                                            <button className="primary-action-button" type="submit" disabled={annPosting}>
                                                {annPosting ? "Posting…" : "Post"}
                                            </button>
                                            <button
                                                className="secondary-action-button"
                                                type="button"
                                                onClick={() => { setAnnComposing(false); setAnnForm({ title: "", body: "" }); setAnnError(""); }}
                                                disabled={annPosting}
                                            >
                                                Cancel
                                            </button>
                                        </div>
                                    </form>
                                </div>
                            )}

                            {/* Announcement list */}
                            {announcements.length === 0 && !annComposing ? (
                                <div className="patients-empty-state" style={{ padding: "3rem 1.25rem" }}>
                                    <div className="patients-empty-icon" aria-hidden="true">📢</div>
                                    <strong>No announcements yet</strong>
                                    <p>Post an announcement to notify all students in this course.</p>
                                </div>
                            ) : (
                                <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                                    {announcements.map((a) => (
                                        <div key={a.id} className="course-detail-section" style={{ padding: "1.25rem" }}>
                                            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "1rem", marginBottom: "0.5rem" }}>
                                                <div>
                                                    <div style={{ fontWeight: 600, fontSize: "0.9375rem", color: "var(--text)", marginBottom: "0.15rem" }}>{a.title}</div>
                                                    <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                                                        {formatFullName(a.profiles, "Instructor")} · {formatDate(a.created_at)}
                                                    </div>
                                                </div>
                                                {isOwner && (
                                                    <button
                                                        className="secondary-action-button"
                                                        type="button"
                                                        onClick={() => handleDeleteAnnouncement(a.id)}
                                                        disabled={deletingAnnId === a.id}
                                                        style={{ fontSize: "0.75rem", flexShrink: 0, color: "#dc2626" }}
                                                    >
                                                        {deletingAnnId === a.id ? "Deleting…" : "Delete"}
                                                    </button>
                                                )}
                                            </div>
                                            <p style={{ margin: 0, fontSize: "0.875rem", color: "var(--text-secondary)", whiteSpace: "pre-wrap", lineHeight: 1.6 }}>{a.body}</p>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                    {/* ── SIMULATIONS ── */}
                    {activeTab === "simulations" && (
                        <SimulationList
                            courseId={courseId}
                            courseName={course?.course_number}
                            onNavigate={onNavigate}
                        />
                    )}

                    {/* ── SETTINGS ── */}
                    {activeTab === "settings" && (
                        <div>
                            <div className="course-tab-header">
                                <div>
                                    <h3 className="course-tab-title">Settings</h3>
                                    <p className="course-tab-subtitle">Manage course details and configuration</p>
                                </div>
                            </div>
                            
                            

                            {/* Course details card */}
                            <div className="course-detail-section" style={{ marginBottom: "1rem" }}>
                                <div className="course-detail-section-header">
                                    <h3>Course Details</h3>
                                    {isOwner && !editing && (
                                        <button
                                            className="secondary-action-button"
                                            type="button"
                                            onClick={startEdit}
                                            style={{ fontSize: "0.75rem", padding: "0.2rem 0.6rem" }}
                                        >
                                            Edit
                                        </button>
                                    )}
                                </div>

                                <div style={{ padding: "1.25rem" }}>
                                    {editing ? (
                                        <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem", maxWidth: 480 }}>
                                            <div className="student-form-field">
                                                <label>Course Number</label>
                                                <input
                                                    type="text"
                                                    value={editForm.course_number}
                                                    onChange={(e) => setEditForm((p) => ({ ...p, course_number: e.target.value }))}
                                                    disabled={saving}
                                                    autoFocus
                                                />
                                            </div>
                                            <div className="student-form-field">
                                                <label>CRN</label>
                                                <input
                                                    type="text"
                                                    value={editForm.crn}
                                                    onChange={(e) => setEditForm((p) => ({ ...p, crn: e.target.value }))}
                                                    disabled={saving}
                                                />
                                            </div>
                                            <div className="student-form-field">
                                                <label>Clinical Discipline</label>
                                                <select
                                                    value={editForm.discipline}
                                                    onChange={(e) => setEditForm((p) => ({ ...p, discipline: e.target.value }))}
                                                    disabled={saving}
                                                    className="instructor-search-input"
                                                >
                                                    <option value="">Choose a discipline</option>
                                                    {roles.map((r) => (
                                                        <option key={r.role_name} value={r.role_name}>{r.display_name}</option>
                                                    ))}
                                                </select>
                                            </div>
                                            {editError && (
                                                <p className="form-message form-message-error" style={{ margin: 0 }}>{editError}</p>
                                            )}
                                            <div style={{ display: "flex", gap: "0.5rem" }}>
                                                <button
                                                    className="primary-action-button"
                                                    type="button"
                                                    onClick={handleSave}
                                                    disabled={saving}
                                                >
                                                    {saving ? "Saving…" : "Save Changes"}
                                                </button>
                                                <button
                                                    className="secondary-action-button"
                                                    type="button"
                                                    onClick={() => setEditing(false)}
                                                    disabled={saving}
                                                >
                                                    Cancel
                                                </button>
                                            </div>
                                        </div>
                                    ) : (
                                        <div style={{ maxWidth: 480 }}>
                                            <div className="course-detail-meta-row">
                                                <span className="course-detail-meta-label">Course Number</span>
                                                <span className="course-detail-meta-value">{course.course_number}</span>
                                            </div>
                                            <div className="course-detail-meta-row">
                                                <span className="course-detail-meta-label">CRN</span>
                                                <span className="course-detail-meta-value">{course.crn}</span>
                                            </div>
                                            <div className="course-detail-meta-row">
                                                <span className="course-detail-meta-label">Discipline</span>
                                                <span className="course-detail-meta-value">{disciplineLabel || "—"}</span>
                                            </div>
                                            <div className="course-detail-meta-row">
                                                <span className="course-detail-meta-label">Instructor</span>
                                                <span className="course-detail-meta-value">
                                                    {formatFullName(instructor)}
                                                </span>
                                            </div>
                                            <div className="course-detail-meta-row">
                                                <span className="course-detail-meta-label">Students Enrolled</span>
                                                <span className="course-detail-meta-value">{students.length}</span>
                                            </div>
                                            <div className="course-detail-meta-row">
                                                <span className="course-detail-meta-label">Cases Assigned</span>
                                                <span className="course-detail-meta-value">{cases.length}</span>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Vital signs setting */}
                            <div className="course-detail-section" style={{ marginBottom: "1rem" }}>
                                <div className="course-detail-section-header">
                                    <h3>Vital Signs</h3>
                                </div>
                                <div style={{ padding: "1.25rem", maxWidth: 560 }}>
                                    <label style={{ display: "flex", gap: "0.6rem", alignItems: "flex-start", cursor: isOwner || canManageStudents ? "pointer" : "default" }}>
                                        <input type="checkbox" checked={course.vital_range_warnings === true}
                                            disabled={!(isOwner || canManageStudents) || vitalRangesSaving}
                                            onChange={(e) => toggleVitalRangeWarnings(e.target.checked)}
                                            style={{ marginTop: "0.2rem" }} />
                                        <span>
                                            <strong style={{ display: "block", fontSize: "0.875rem" }}>Warn students about vital sign ranges</strong>
                                            <span className="instructor-baseline-hint">
                                                When on, students' case charts mark vitals as High, Low or Critical and shade the normal ranges.
                                                When off, students judge the values themselves. Impossible values are always caught.
                                            </span>
                                        </span>
                                    </label>
                                    {vitalRangesError && <p className="form-message form-message-error" role="alert" style={{ marginTop: "0.75rem" }}>{vitalRangesError}</p>}
                                </div>
                            </div>
                        </div>
                    )}

                </div>
            </div>

            {/* ── GRADEBOOK STUDENT MODAL ── */}
            {gradebookStudent && (() => {
                const studentCases = cases.filter((c) => c.profiles?.user_id === gradebookStudent.user_id);
                const scored = studentCases.filter((c) => c.score != null);
                const avg = scored.length
                    ? (scored.reduce((s, c) => s + Number(c.score), 0) / scored.length).toFixed(1)
                    : null;

                const STATUS_STYLES = {
                    "not started":        { background: "#ede9fe", color: "#6d28d9" },
                    "in progress":        { background: "#e0f2fe", color: "#0284c7" },
                    "revision_requested": { background: "#fff7ed", color: "#c2410c" },
                    "pending review":     { background: "#fef3c7", color: "#b45309" },
                    "completed":          { background: "#ecfdf5", color: "#047857" },
                };
                const STATUS_LABELS = {
                    "not started":        "Assigned",
                    "in progress":        "In Progress",
                    "revision_requested": "Revision Requested",
                    "pending review":     "Submitted",
                    "completed":          "Completed",
                };

                return (
                    <div style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 200, padding: "1rem" }} onClick={() => setGradebookStudent(null)}>
                        <div style={{ background: "#fff", borderRadius: 10, boxShadow: "0 20px 60px rgba(15,23,42,0.18)", width: "100%", maxWidth: 640, maxHeight: "90vh", display: "flex", flexDirection: "column", overflow: "hidden" }} onClick={(e) => e.stopPropagation()}>

                            {/* Modal header */}
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", padding: "1.25rem 1.5rem", borderBottom: "1px solid #e2e8f0", flexShrink: 0 }}>
                                <div>
                                    <p style={{ margin: 0, fontSize: "0.75rem", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-muted)" }}>Gradebook</p>
                                    <h3 style={{ margin: "0.15rem 0 0", fontSize: "1.1rem", fontWeight: 700, color: "var(--text)" }}>
                                        {formatFullName(gradebookStudent)}
                                    </h3>
                                    <p style={{ margin: "0.2rem 0 0", fontSize: "0.8rem", color: "var(--text-muted)" }}>
                                        {studentCases.length} case{studentCases.length !== 1 ? "s" : ""}
                                        {" · "}{courseSimulations.filter(s => s.simulation_participants?.some(p => p.user_id === gradebookStudent.user_id)).length} sim{courseSimulations.filter(s => s.simulation_participants?.some(p => p.user_id === gradebookStudent.user_id)).length !== 1 ? "s" : ""}
                                        {avg !== null ? ` · Avg score: ${avg}` : ""}
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    className="instructor-baseline-remove"
                                    onClick={() => setGradebookStudent(null)}
                                    aria-label="Close"
                                    style={{ width: 32, height: 32, fontSize: "1.2rem", flexShrink: 0 }}
                                >×</button>
                            </div>

                            {/* Modal body */}
                            <div style={{ overflowY: "auto", flex: 1, minHeight: 0, padding: "1rem 1.5rem 1.5rem", display: "flex", flexDirection: "column", gap: "0.875rem" }}>
                                {studentCases.length === 0 && courseSimulations.filter(sim => sim.simulation_participants?.some(p => p.user_id === gradebookStudent.user_id)).length === 0 ? (
                                    <p style={{ color: "var(--text-muted)", textAlign: "center", padding: "2rem 0" }}>No cases or simulations assigned to this student.</p>
                                ) : null}

                                {studentCases.length > 0 && (
                                    <>
                                        <p style={{ margin: "0 0 0.5rem", fontSize: "0.72rem", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-muted)" }}>Cases</p>
                                        {studentCases.map((c) => {
                                    const snap = c.patient_snapshot ?? c.patient_templates ?? {};
                                    const hasGrade = c.score != null;
                                    const hasFeedback = c.instructor_feedback || c.chart_annotations?.length > 0;
                                    const statusStyle = STATUS_STYLES[c.encounter_status] ?? STATUS_STYLES["not started"];

                                    return (
                                        <div key={c.id} style={{ border: "1px solid #e2e8f0", borderRadius: 8 }}>
                                            {/* Main row */}
                                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", padding: "0.875rem 1rem", gap: "0.75rem" }}>
                                                <div style={{ flex: 1, minWidth: 0 }}>
                                                    <div style={{ fontWeight: 600, fontSize: "0.9rem", color: "var(--text)" }}>
                                                        {snap.first_name} {snap.last_name}
                                                    </div>
                                                    {snap.chief_complaint && (
                                                        <div style={{ fontSize: "0.78rem", color: "var(--text-muted)", marginTop: "0.1rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                                            {snap.chief_complaint}
                                                        </div>
                                                    )}
                                                    <div style={{ marginTop: "0.35rem" }}>
                                                        <span className="instructor-status-badge" style={statusStyle}>
                                                            {STATUS_LABELS[c.encounter_status] ?? c.encounter_status}
                                                        </span>
                                                    </div>
                                                </div>
                                                <div style={{ flexShrink: 0, textAlign: "right" }}>
                                                    {hasGrade ? (
                                                        <>
                                                            <div style={{ fontSize: "1.4rem", fontWeight: 700, color: "var(--text)", lineHeight: 1 }}>
                                                                {c.score}<span style={{ fontSize: "0.9rem", fontWeight: 400, color: "var(--text-muted)" }}>/{c.max_score ?? 100}</span>
                                                            </div>
                                                            <div style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>
                                                                {Math.round((c.score / (c.max_score ?? 100)) * 100)}%
                                                            </div>
                                                        </>
                                                    ) : (
                                                        <span style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
                                                            {c.encounter_status === "completed" ? "No score recorded" : "Not graded yet"}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>

                                            {/* Footer: feedback + grade button */}
                                            {(hasFeedback || ["pending review", "completed"].includes(c.encounter_status)) && (
                                                <div style={{ borderTop: "1px solid #e2e8f0", padding: "0.65rem 1rem", background: "#f8fafc", display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                                                    {c.instructor_feedback && (
                                                        <p style={{ margin: 0, fontSize: "0.82rem", color: "var(--text)", whiteSpace: "pre-wrap", lineHeight: 1.5 }}>{c.instructor_feedback}</p>
                                                    )}
                                                    {(c.encounter_status === "pending review" || c.encounter_status === "completed") && (
                                                        <button
                                                            type="button"
                                                            className="instructor-action-btn instructor-action-edit"
                                                            style={{ alignSelf: "flex-start" }}
                                                            onClick={(e) => { e.stopPropagation(); setGradebookStudent(null); openReview(c); }}
                                                        >
                                                            {c.encounter_status === "pending review" ? "Grade" : "View"}
                                                        </button>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                                    </>
                                )}

                                {/* ── Simulations section ── */}
                                {(() => {
                                    const studentSims = courseSimulations.filter(sim =>
                                        sim.simulation_participants?.some(p => p.user_id === gradebookStudent.user_id)
                                    );
                                    if (studentSims.length === 0) return null;
                                    const SIM_ROLE_LABEL = {
                                        front_desk:    "Front Desk",
                                        med:           "Med Student",
                                        patient_actor: "Patient Actor",
                                        observer:      "Patient Actor",
                                    };
                                    return (
                                        <>
                                            <p style={{ margin: "0.5rem 0 0.5rem", fontSize: "0.72rem", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-muted)" }}>Simulations</p>
                                            {studentSims.flatMap((sim) => {
                                                const participations = (sim.simulation_participants ?? [])
                                                    .filter(p => p.user_id === gradebookStudent.user_id)
                                                    .sort((a, b) => a.round - b.round);
                                                return participations.map((participation) => {
                                                    const roleLabel = SIM_ROLE_LABEL[participation?.sim_role] ?? participation?.sim_role ?? "Participant";
                                                    const graded = !!participation?.reviewed_at;
                                                    const score = participation?.rubric_scores?.score;
                                                    const fdFlags = participation?.rubric_scores?.fd_flags ?? [];
                                                    const hasFdFlags = fdFlags.some(f => f.wrong_patient || f.wrong_insurance);
                                                    return (
                                                        <div key={`${sim.id}-${participation.round}`} style={{ border: hasFdFlags ? "1px solid #fca5a5" : "1px solid #e2e8f0", borderRadius: 8 }}>
                                                            {/* Main row */}
                                                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", padding: "0.875rem 1rem", gap: "0.75rem" }}>
                                                                <div style={{ flex: 1, minWidth: 0 }}>
                                                                    <div style={{ fontWeight: 600, fontSize: "0.9rem", color: "var(--text)" }}>{sim.title}</div>
                                                                    <div style={{ fontSize: "0.78rem", color: "var(--text-muted)", marginTop: "0.1rem" }}>
                                                                        Round {participation.round} · {roleLabel}
                                                                        {sim.ended_at && ` · ${formatDate(sim.ended_at)}`}
                                                                    </div>
                                                                    <div style={{ marginTop: "0.35rem", display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                                                                        <span className="instructor-status-badge" style={graded
                                                                            ? { background: "#ecfdf5", color: "#047857" }
                                                                            : { background: "#fef3c7", color: "#b45309" }}>
                                                                            {graded ? "Graded" : "Pending Grade"}
                                                                        </span>
                                                                        {hasFdFlags && (
                                                                            <span className="instructor-status-badge" style={{ background: "#fef2f2", color: "#b91c1c" }}>
                                                                                ⚑ {fdFlags.filter(f => f.wrong_patient).length > 0 && "Wrong patient"}{fdFlags.filter(f => f.wrong_patient && f.wrong_insurance).length > 0 && " · "}{fdFlags.filter(f => f.wrong_insurance).length > 0 && "Wrong insurance"}
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                                {graded && score != null && (
                                                                    <div style={{ flexShrink: 0, textAlign: "right" }}>
                                                                        <div style={{ fontSize: "1.4rem", fontWeight: 700, lineHeight: 1 }}>
                                                                            {score}<span style={{ fontSize: "0.9rem", fontWeight: 400, color: "var(--text-muted)" }}>/100</span>
                                                                        </div>
                                                                        <div style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>{score}%</div>
                                                                    </div>
                                                                )}
                                                            </div>

                                                            {/* Footer: feedback + grade button */}
                                                            <div style={{ borderTop: "1px solid #e2e8f0", padding: "0.65rem 1rem", background: "#f8fafc", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem" }}>
                                                                <span style={{ fontSize: "0.82rem", color: "var(--text-muted)", flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                                                    {graded && participation?.instructor_feedback ? participation.instructor_feedback : (graded ? "No feedback recorded." : "Not graded yet")}
                                                                </span>
                                                                <button
                                                                    type="button"
                                                                    className="instructor-action-btn instructor-action-edit"
                                                                    style={{ flexShrink: 0 }}
                                                                    onClick={(e) => { e.stopPropagation(); setGradebookStudent(null); openSimGrade(sim, gradebookStudent, participation); }}
                                                                >
                                                                    {graded ? "Edit Grade" : "Grade"}
                                                                </button>
                                                            </div>
                                                        </div>
                                                    );
                                                });
                                            })}
                                        </>
                                    );
                                })()}
                            </div>
                        </div>
                    </div>
                );
            })()}

            {/* ── GRADING MODAL (from gradebook) ── */}
            {reviewCase && (
                <div style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 210 }} onClick={closeReview}>
                    <div style={{ background: "#fff", width: "100%", height: "100%", display: "flex", flexDirection: "column", overflow: "hidden" }} onClick={(e) => e.stopPropagation()}>

                        <div className="case-modal-header">
                            <div>
                                <p className="section-title" style={{ margin: 0 }}>Case Review</p>
                                <h3 style={{ margin: "0.2rem 0 0" }}>
                                    {reviewCase.patient_snapshot?.first_name} {reviewCase.patient_snapshot?.last_name}
                                </h3>
                            </div>
                            <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
                                <span className="instructor-status-badge" style={{ "not started": { background: "#f1f5f9", color: "#64748b" }, "in progress": { background: "#e0f2fe", color: "#0284c7" }, "revision_requested": { background: "#fff7ed", color: "#c2410c" }, "pending review": { background: "#fef3c7", color: "#b45309" }, "completed": { background: "#ecfdf5", color: "#047857" } }[reviewCase.encounter_status] ?? { background: "#f1f5f9", color: "#64748b" }}>
                                    {{ "not started": "Not Started", "in progress": "In Progress", "revision_requested": "Revision Requested", "pending review": "Pending Review", "completed": "Completed" }[reviewCase.encounter_status] ?? reviewCase.encounter_status}
                                </span>
                                <button className="instructor-baseline-remove" type="button" onClick={closeReview} aria-label="Close" style={{ width: 32, height: 32, fontSize: "1.2rem" }}>×</button>
                            </div>
                        </div>

                        <div style={{ display: "flex", flex: 1, overflow: "hidden" }}>
                            {/* Left — student note or chart: takes the space the grading panel does not use */}
                            <div style={{ flex: "1 1 auto", minWidth: 0, overflowY: "auto", padding: "1.25rem", borderRight: "1px solid #e2e8f0" }}>
                                {/* Switch between the student's note and their case chart */}
                                <div className="chart-actions" role="group" aria-label="Review view" style={{ marginBottom: "1rem" }}>
                                    {[["note", "Student note"], ["chart", "Chart"]].map(([view, label]) => (
                                        <button key={view} type="button" aria-pressed={reviewView === view}
                                            className={reviewView === view ? "primary-action-button" : "secondary-action-button"}
                                            onClick={() => setReviewView(view)}>{label}</button>
                                    ))}
                                </div>
                                {reviewView === "chart" ? (
                                    <PatientChart key={reviewCase.id} caseId={reviewCase.id} embedded canEditPatient={false}
                                        hideCaseNote="The student's note is under Student note." onNavigate={onNavigate} />
                                ) : <>
                                <p className="case-modal-section-label">Patient Info</p>
                                <div className="case-info-grid" style={{ marginBottom: "1rem" }}>
                                    {reviewCase.patient_snapshot?.age && <div className="case-info-item"><span className="case-info-label">Age</span><span>{reviewCase.patient_snapshot.age}</span></div>}
                                    {reviewCase.patient_snapshot?.sex && <div className="case-info-item"><span className="case-info-label">Sex</span><span>{reviewCase.patient_snapshot.sex}</span></div>}
                                    {reviewCase.patient_snapshot?.occupation && <div className="case-info-item"><span className="case-info-label">Occupation</span><span>{reviewCase.patient_snapshot.occupation}</span></div>}
                                </div>
                                {reviewCase.patient_snapshot?.chief_complaint && (
                                    <div className="case-complaint-box" style={{ marginBottom: "1rem" }}>
                                        <span className="case-info-label">Chief Complaint</span>
                                        <p>{reviewCase.patient_snapshot.chief_complaint}</p>
                                    </div>
                                )}
                                {reviewCase.patient_snapshot?.clinical_baseline && Object.keys(reviewCase.patient_snapshot.clinical_baseline).length > 0 && (
                                    <div style={{ marginBottom: "1rem" }}>
                                        <p className="case-modal-section-label">Clinical Baseline</p>
                                        <div className="case-baseline-grid">
                                            {Object.entries(reviewCase.patient_snapshot.clinical_baseline).map(([k, v]) => (
                                                <div key={k} className="case-baseline-item">
                                                    <span className="case-info-label">{k}</span>
                                                    <span>{v !== null && typeof v === "object" ? Object.entries(v).map(([k2, v2]) => `${k2}: ${v2}`).join(", ") : String(v ?? "")}</span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                <p className="case-modal-section-label">Student Encounter Notes</p>
                                <div className="case-notes-readonly">
                                    {(() => {
                                        const parsed = parseEncounterNotes(reviewCase.encounter_notes);
                                        if (parsed?.format === "clinical-note-v1") {
                                            if (!parsed.template || !Array.isArray(parsed.template.fields) || !parsed.data) {
                                                return <p className="form-message form-message-error">Saved data is incomplete or invalid.</p>;
                                            }
                                            return <DynamicClinicalNoteForm template={parsed.template} value={parsed.data} readOnly={true} />;
                                        }
                                        if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && ("subjective" in parsed || "objective" in parsed || "assessment" in parsed || "plan" in parsed)) {
                                            return <PTSoapNote value={parsed} readOnly={true} />;
                                        }
                                        if (typeof reviewCase.encounter_notes === "string") {
                                            return reviewCase.encounter_notes || <em style={{ color: "var(--text-muted)" }}>No notes recorded.</em>;
                                        }
                                        return <em style={{ color: "var(--text-muted)" }}>No notes recorded.</em>;
                                    })()}
                                </div>

                                <ClinicalNoteAddendums
                                    addendums={reviewCase.addendums ?? []}
                                    canAdd={false}
                                    encounterStatus={reviewCase.encounter_status}
                                />

                                {annotations.length > 0 && (
                                    <div style={{ marginTop: "1.25rem" }}>
                                        <p className="case-modal-section-label">Chart Annotations</p>
                                        {annotations.map((a, i) => (
                                            <div key={i} style={{ background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 6, padding: "0.6rem 0.75rem", marginBottom: "0.5rem" }}>
                                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                                                    <span style={{ fontSize: "0.75rem", fontWeight: 600, color: "#0369a1", textTransform: "uppercase", letterSpacing: "0.05em" }}>{a.section}</span>
                                                    {reviewCase.encounter_status === "pending review" && (
                                                        <button type="button" onClick={() => removeAnnotation(i)} style={{ background: "none", border: "none", cursor: "pointer", color: "#94a3b8", fontSize: "1rem", lineHeight: 1 }} aria-label="Remove">×</button>
                                                    )}
                                                </div>
                                                <p style={{ margin: "0.3rem 0 0", fontSize: "0.875rem" }}>{a.comment}</p>
                                            </div>
                                        ))}
                                    </div>
                                )}

                                {reviewCase.encounter_status === "pending review" && (
                                    <div style={{ marginTop: "1.25rem" }}>
                                        <p className="case-modal-section-label">Add Chart Annotation</p>
                                        <select value={annotationTarget} onChange={(e) => setAnnotationTarget(e.target.value)} className="instructor-search-input" style={{ marginBottom: "0.5rem" }}>
                                            <option>General</option><option>Subjective</option><option>Objective</option><option>Assessment</option><option>Plan</option><option>Medications</option><option>Allergies</option>
                                        </select>
                                        <div style={{ display: "flex", gap: "0.5rem" }}>
                                            <input type="text" className="instructor-search-input" placeholder="e.g. Missing pain scale in subjective section" value={annotationDraft} onChange={(e) => setAnnotationDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addAnnotation()} style={{ flex: 1 }} />
                                            <button type="button" className="secondary-action-button" onClick={addAnnotation}>Add</button>
                                        </div>
                                    </div>
                                )}
                                </>}
                            </div>

                            {/* Right — rubric */}
                            <div style={{ flex: "0 0 400px", overflowY: "auto", padding: "1.25rem", background: "#f8fafc" }}>
                                {(reviewCase.patient_templates?.expectations_rubric || reviewCase.patient_snapshot?.expectations_rubric) && (
                                    <div style={{ marginBottom: "1.25rem", padding: "0.85rem", background: "#f0f9ff", border: "1px solid #bae6fd", borderRadius: 8 }}>
                                        <p className="case-modal-section-label" style={{ color: "#0369a1", marginBottom: "0.3rem" }}>Expectations & Milestones</p>
                                        <p style={{ margin: 0, fontSize: "0.82rem", color: "#0f172a", whiteSpace: "pre-wrap" }}>{reviewCase.patient_templates?.expectations_rubric || reviewCase.patient_snapshot?.expectations_rubric}</p>
                                    </div>
                                )}

                                {reviewCase.patient_templates?.answer_key?.trim() && (
                                    <div className="mb-5 rounded-md border border-slate-200 bg-white p-3.5">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="font-mono text-[10px] uppercase tracking-widest text-slate-500">
                                                Instructor Answer Key · Staff Only
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() => setShowAnswerKey((prev) => !prev)}
                                                className="font-mono text-[10px] uppercase tracking-widest text-slate-500 hover:text-slate-800 cursor-pointer bg-transparent border-0 p-0"
                                            >
                                                {showAnswerKey ? "Hide" : "Show"}
                                            </button>
                                        </div>
                                        {showAnswerKey && (
                                            <p className="mt-2 mb-0 text-xs text-slate-800 whitespace-pre-wrap leading-relaxed">
                                                {reviewCase.patient_templates.answer_key}
                                            </p>
                                        )}
                                    </div>
                                )}

                                <p className="case-modal-section-label">Rubric Scoring</p>
                                <div style={{ marginBottom: "1rem" }}>
                                    {getCaseCriteria(reviewCase).map((crit) => (
                                        <div key={crit.key} style={{ marginBottom: "1rem" }}>
                                            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.3rem" }}>
                                                <label htmlFor={`gb-rubric-${crit.key}`} style={{ fontWeight: 500, fontSize: "0.875rem" }}>{crit.label}</label>
                                                <span style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>/ {crit.maxPoints} pts</span>
                                            </div>
                                            <input
                                                id={`gb-rubric-${crit.key}`}
                                                type="number" step="0.01" min={0} max={crit.maxPoints}
                                                value={rubricScores[crit.key] ?? ""}
                                                onChange={(e) => setRubricScores((prev) => ({ ...prev, [crit.key]: e.target.value }))}
                                                disabled={reviewSubmitting || (reviewCase.encounter_status !== "pending review" && !reviewEditing)}
                                                className="instructor-search-input" style={{ width: "100%" }}
                                            />
                                        </div>
                                    ))}
                                </div>

                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 8, padding: "0.75rem 1rem", marginTop: "0.5rem" }}>
                                    <span>Total Score</span>
                                    <strong style={{ fontSize: "1.25rem" }}>{totalScore()} / {maxScore()}</strong>
                                </div>

                                <div style={{ marginTop: "1.25rem" }}>
                                    <p className="case-modal-section-label">Overall Feedback</p>
                                    {(reviewCase.encounter_status === "pending review" || reviewEditing) ? (
                                        <textarea className="instructor-feedback-textarea" placeholder="Leave overall comments for the student…" value={feedback} onChange={(e) => setFeedback(e.target.value)} disabled={reviewSubmitting} rows={5} />
                                    ) : (
                                        <div className="case-notes-readonly">{reviewCase.instructor_feedback || <em style={{ color: "var(--text-muted)" }}>No feedback left.</em>}</div>
                                    )}
                                </div>

                                {reviewCase.profiles && (
                                    <div style={{ marginTop: "1rem" }}>
                                        <p className="case-modal-section-label">Submitted By</p>
                                        <p style={{ margin: 0 }}>{formatFullName(reviewCase.profiles)}</p>
                                    </div>
                                )}

                                {reviewError && <p className="form-message form-message-error" role="alert" style={{ marginTop: "1rem" }}>{reviewError}</p>}

                                {reviewCase.encounter_status === "pending review" && (
                                    <div style={{ display: "flex", gap: "0.75rem", marginTop: "1.5rem" }}>
                                        <button className="secondary-action-button" type="button" onClick={() => handleGradeSubmit("return")} disabled={reviewSubmitting} style={{ flex: 1 }}>
                                            {reviewSubmitting ? "Saving…" : "Return for Revision"}
                                        </button>
                                        <button className="primary-action-button" type="button" onClick={() => handleGradeSubmit("approve")} disabled={reviewSubmitting} style={{ flex: 1 }}>
                                            {reviewSubmitting ? "Saving…" : "Approve & Sign Off"}
                                        </button>
                                    </div>
                                )}
                                {reviewCase.encounter_status === "completed" && !reviewEditing && (
                                    <div style={{ marginTop: "1.5rem", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem" }}>
                                        <p style={{ margin: 0, color: "var(--success-text)", fontSize: "0.85rem", fontWeight: 600 }}>Signed off — this case is complete.</p>
                                        <button className="secondary-action-button" type="button" onClick={() => setReviewEditing(true)}>
                                            Edit Grade
                                        </button>
                                    </div>
                                )}
                                {reviewCase.encounter_status === "completed" && reviewEditing && (
                                    <div style={{ display: "flex", gap: "0.75rem", marginTop: "1.5rem" }}>
                                        <button className="secondary-action-button" type="button" onClick={() => setReviewEditing(false)} disabled={reviewSubmitting} style={{ flex: 1 }}>
                                            Cancel
                                        </button>
                                        <button className="primary-action-button" type="button" onClick={() => handleGradeSubmit("approve")} disabled={reviewSubmitting} style={{ flex: 1 }}>
                                            {reviewSubmitting ? "Saving…" : "Save Grade"}
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* ── SIM GRADING MODAL ── */}
            {simGrade && (() => {
                const isMed = simGrade.participation?.sim_role === "med";
                const ac = simGrade.assignedCase;

                const eventLog = (
                    <div>
                        <p className="case-modal-section-label">Student Activity Log</p>
                        {simGrade.loading ? (
                            <p style={{ color: "var(--text-muted)", fontSize: "0.875rem" }}>Loading…</p>
                        ) : simGrade.error ? (
                            <p style={{ color: "#dc2626", fontSize: "0.875rem" }}>{simGrade.error}</p>
                        ) : simGrade.events?.length === 0 ? (
                            <p style={{ color: "var(--text-muted)", fontSize: "0.875rem" }}>No recorded actions for this student.</p>
                        ) : (
                            <div style={{ border: "1px solid var(--border)", borderRadius: 8, overflow: "hidden", fontSize: "0.82rem" }}>
                                {simGrade.events.map((evt) => {
                                    const pt = evt.encounter?.patient_templates;
                                    const patName = pt ? `${pt.first_name} ${pt.last_name}` : null;
                                    return (
                                        <div key={evt.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "1rem", padding: "0.55rem 0.85rem", borderBottom: "1px solid var(--border)", background: evt.event_type === "wrong_record_selected" ? "#fef9c3" : "#fff" }}>
                                            <div style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
                                                <span style={{ color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                                                    {new Date(evt.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                                                </span>
                                                <span style={{ fontWeight: 500 }}>{evt.event_type.replace(/_/g, " ")}</span>
                                                {patName && <span style={{ color: "var(--text-muted)" }}>— {patName}</span>}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                );

                const gradePanel = (
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                        <p className="case-modal-section-label">Grade</p>
                        <div style={{ display: "flex", gap: "0.75rem", alignItems: "flex-end" }}>
                            <div className="student-form-field" style={{ width: 120, flexShrink: 0 }}>
                                <label>Score (0–100)</label>
                                <input
                                    type="number" min={0} max={100} placeholder="—"
                                    value={simGradeScore}
                                    onChange={(e) => setSimGradeScore(e.target.value)}
                                />
                            </div>
                        </div>
                        <div className="student-form-field">
                            <label>Feedback</label>
                            <textarea
                                rows={4}
                                placeholder="Write feedback for this student's simulation performance…"
                                value={simGradeFeedback}
                                onChange={(e) => setSimGradeFeedback(e.target.value)}
                                style={{ resize: "vertical", fontFamily: "inherit", fontSize: "0.875rem", padding: "0.5rem 0.75rem", border: "1px solid var(--border)", borderRadius: "0.375rem", width: "100%", boxSizing: "border-box" }}
                            />
                        </div>
                        {simGradeError && <p className="form-message form-message--error" style={{ margin: 0 }}>{simGradeError}</p>}
                        <div style={{ display: "flex", gap: "0.75rem" }}>
                            <button type="button" className="secondary-action-button" onClick={() => setSimGrade(null)} disabled={simGradeSubmitting}>Cancel</button>
                            <button type="button" className="primary-action-button" onClick={handleSimGradeSubmit} disabled={simGradeSubmitting}>
                                {simGradeSubmitting ? "Saving…" : "Save Grade"}
                            </button>
                        </div>
                    </div>
                );

                return (
                    <div style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 210, padding: "1rem" }} onClick={() => setSimGrade(null)}>
                        <div style={{ background: "#fff", borderRadius: 10, boxShadow: "0 20px 60px rgba(15,23,42,0.18)", width: "100%", maxWidth: isMed ? 1080 : 720, height: "88vh", display: "flex", flexDirection: "column", overflow: "hidden" }} onClick={(e) => e.stopPropagation()}>

                            {/* Header */}
                            <div className="case-modal-header">
                                <div>
                                    <p className="section-title" style={{ margin: 0 }}>Simulation Grade</p>
                                    <h3 style={{ margin: "0.2rem 0 0" }}>{simGrade.sim.title}</h3>
                                    <p style={{ margin: "0.15rem 0 0", fontSize: "0.82rem", color: "var(--text-muted)" }}>
                                        {formatFullName(simGrade.student)}
                                        {simGrade.sim.ended_at && ` · ${formatDate(simGrade.sim.ended_at)}`}
                                    </p>
                                </div>
                                <button type="button" className="instructor-baseline-remove" onClick={() => setSimGrade(null)} aria-label="Close" style={{ width: 32, height: 32, fontSize: "1.2rem" }}>×</button>
                            </div>

                            {isMed ? (
                                /* Two-column layout for med students */
                                <div style={{ display: "flex", flex: 1, overflow: "hidden" }}>
                                    {/* Left — encounter notes */}
                                    <div style={{ flex: "0 0 58%", overflowY: "auto", padding: "1.25rem", borderRight: "1px solid #e2e8f0" }}>
                                        {ac ? (
                                            <>
                                                {ac.patient_snapshot && (
                                                    <>
                                                        <p className="case-modal-section-label">Patient Info</p>
                                                        <div className="case-info-grid" style={{ marginBottom: "1rem" }}>
                                                            {ac.patient_snapshot.age && <div className="case-info-item"><span className="case-info-label">Age</span><span>{ac.patient_snapshot.age}</span></div>}
                                                            {ac.patient_snapshot.sex && <div className="case-info-item"><span className="case-info-label">Sex</span><span>{ac.patient_snapshot.sex}</span></div>}
                                                            {ac.patient_snapshot.occupation && <div className="case-info-item"><span className="case-info-label">Occupation</span><span>{ac.patient_snapshot.occupation}</span></div>}
                                                        </div>
                                                        {ac.patient_snapshot.chief_complaint && (
                                                            <div className="case-complaint-box" style={{ marginBottom: "1rem" }}>
                                                                <span className="case-info-label">Chief Complaint</span>
                                                                <p>{ac.patient_snapshot.chief_complaint}</p>
                                                            </div>
                                                        )}
                                                    </>
                                                )}
                                                <p className="case-modal-section-label">Student Encounter Notes</p>
                                                <div className="case-notes-readonly">
                                                    {(() => {
                                                        const parsed = parseEncounterNotes(ac.encounter_notes);
                                                        if (parsed?.format === "clinical-note-v1") {
                                                            if (!parsed.template || !Array.isArray(parsed.template.fields) || !parsed.data) {
                                                                return <p className="form-message form-message-error">Saved data is incomplete or invalid.</p>;
                                                            }
                                                            return <DynamicClinicalNoteForm template={parsed.template} value={parsed.data} readOnly={true} />;
                                                        }
                                                        if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && ("subjective" in parsed || "objective" in parsed || "assessment" in parsed || "plan" in parsed)) {
                                                            return <PTSoapNote value={parsed} readOnly={true} />;
                                                        }
                                                        if (typeof ac.encounter_notes === "string") {
                                                            return ac.encounter_notes || <em style={{ color: "var(--text-muted)" }}>No notes recorded.</em>;
                                                        }
                                                        return <em style={{ color: "var(--text-muted)" }}>No notes recorded.</em>;
                                                    })()}
                                                </div>
                                            </>
                                        ) : simGrade.loading ? (
                                            <p style={{ color: "var(--text-muted)" }}>Loading notes…</p>
                                        ) : (
                                            <p style={{ color: "var(--text-muted)" }}>No case notes found for this encounter.</p>
                                        )}
                                    </div>

                                    {/* Right — activity log + grade */}
                                    <div style={{ flex: "0 0 42%", overflowY: "auto", padding: "1.25rem", background: "#f8fafc", display: "flex", flexDirection: "column", gap: "1.25rem" }}>
                                        {eventLog}
                                        {gradePanel}
                                    </div>
                                </div>
                            ) : (
                                /* Single-column for non-med roles */
                                <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "1.25rem 1.5rem", display: "flex", flexDirection: "column", gap: "1.25rem" }}>
                                    {/* Front desk: check-in review + flags */}
                                    {simGrade.participation?.sim_role === "front_desk" && (
                                        <div>
                                            <p className="case-modal-section-label">Check-in Review</p>
                                            {simGrade.loading ? (
                                                <p style={{ color: "var(--text-muted)", fontSize: "0.875rem" }}>Loading…</p>
                                            ) : !simGrade.fdEncounters?.length ? (
                                                <p style={{ color: "var(--text-muted)", fontSize: "0.875rem" }}>No patients checked in by this student.</p>
                                            ) : (
                                                <div style={{ border: "1px solid var(--border)", borderRadius: 8, overflow: "hidden", fontSize: "0.85rem" }}>
                                                    {simGrade.fdEncounters.map((enc) => {
                                                        const pt = enc.patient_templates;
                                                        const recorded = INSURANCE_PLANS.find(p => p.id === enc.insurance_plan_id);
                                                        const expected = INSURANCE_PLANS.find(p => p.id === pt?.expected_insurance_plan_id);
                                                        const mismatch = expected && enc.insurance_plan_id !== pt?.expected_insurance_plan_id;
                                                        const flags = simGradeFlags[enc.id] ?? {};
                                                        const hasFlag = flags.wrong_patient || flags.wrong_insurance;
                                                        const setFlag = (key, val) => setSimGradeFlags(prev => ({
                                                            ...prev,
                                                            [enc.id]: { ...prev[enc.id], [key]: val },
                                                        }));
                                                        return (
                                                            <div key={enc.id} style={{ padding: "0.85rem 1rem", borderBottom: "1px solid var(--border)", background: hasFlag ? "#fff7ed" : "#fff" }}>
                                                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "0.5rem" }}>
                                                                    <div>
                                                                        <strong>{pt ? `${pt.first_name} ${pt.last_name}` : "—"}</strong>
                                                                        <div style={{ marginTop: "0.3rem", display: "flex", gap: "1rem", fontSize: "0.78rem" }}>
                                                                            <span>
                                                                                <span style={{ color: "var(--text-muted)" }}>Expected: </span>
                                                                                <span style={{ fontWeight: 600 }}>{expected ? expected.name : <em style={{ fontWeight: 400, color: "var(--text-muted)" }}>Not set</em>}</span>
                                                                            </span>
                                                                            <span>
                                                                                <span style={{ color: "var(--text-muted)" }}>Recorded: </span>
                                                                                <span style={{ fontWeight: 600, color: mismatch ? "#b91c1c" : "inherit" }}>{recorded ? recorded.name : <em style={{ fontWeight: 400, color: "#b45309" }}>None</em>}</span>
                                                                            </span>
                                                                        </div>
                                                                    </div>
                                                                    {hasFlag && <span style={{ fontSize: "0.72rem", fontWeight: 700, background: "#fef2f2", color: "#b91c1c", padding: "0.15rem 0.5rem", borderRadius: "999px" }}>⚑ Flagged</span>}
                                                                </div>
                                                                <div style={{ display: "flex", gap: "1.25rem", alignItems: "center", flexWrap: "wrap" }}>
                                                                    <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "0.82rem", cursor: "pointer" }}>
                                                                        <input type="checkbox" checked={!!flags.wrong_patient} onChange={e => setFlag("wrong_patient", e.target.checked)} />
                                                                        Wrong patient checked in
                                                                    </label>
                                                                    <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "0.82rem", cursor: "pointer" }}>
                                                                        <input type="checkbox" checked={!!flags.wrong_insurance} onChange={e => setFlag("wrong_insurance", e.target.checked)} />
                                                                        Wrong insurance recorded
                                                                    </label>
                                                                    {hasFlag && (
                                                                        <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "0.82rem" }}>
                                                                            Deduct
                                                                            <input
                                                                                type="number" min={0} max={100} placeholder="0"
                                                                                value={flags.deduction ?? ""}
                                                                                onChange={e => setFlag("deduction", e.target.value === "" ? undefined : Number(e.target.value))}
                                                                                style={{ width: 56, padding: "0.2rem 0.4rem", border: "1px solid var(--border)", borderRadius: 4, fontSize: "0.82rem" }}
                                                                            />
                                                                            pts
                                                                        </label>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                    {eventLog}
                                    {gradePanel}
                                </div>
                            )}
                        </div>
                    </div>
                );
            })()}

            {/* ── PATIENT DETAIL MODAL ── */}
            {patientModalId && (
                <div className="patient-modal-overlay" onClick={() => setPatientModalId(null)}>
                    <div className="patient-modal-panel" onClick={(e) => e.stopPropagation()}>
                        <PatientChart id={patientModalId} embedded canEditPatient onNavigate={onNavigate}
                            onArchived={() => setPatientModalId(null)} />
                    </div>
                </div>
            )}
        </main>
        
        
    );
}
