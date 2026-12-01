import { ROLE_INFO } from "./RoleReveal.jsx";
import { getMyEnrolledCourses } from "../../services/instructorService.js";
import "./simulation.css";

function fmt(iso) {
    if (!iso) return "—";
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function duration(startIso, endIso) {
    if (!startIso || !endIso) return "—";
    const mins = Math.round((new Date(endIso) - new Date(startIso)) / 60000);
    if (mins < 60) return `${mins} min`;
    const h = Math.floor(mins / 60), m = mins % 60;
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function StatCard({ label, value, tone }) {
    return (
        <div className={`sim-stat sim-tone--${tone}`}>
            <div className="sim-stat-value">{value}</div>
            <div className="sim-stat-label">{label}</div>
        </div>
    );
}

function StatusBadge({ status }) {
    return <span className={`sim-pill sim-status--${status}`}>{status === "med_complete" ? "visit complete" : status.replace(/_/g, " ")}</span>;
}

function checkProgress(enc) {
    const checks = enc.script?.checks ?? [];
    const progress = Array.isArray(enc.script_progress) ? enc.script_progress : [];
    return { total: checks.length, done: checks.filter(c => progress.includes(c.id)).length };
}

export default function SimEndedScreen({ sim, encounters, role, userId, onNavigate, simId }) {
    // Legacy observers get the patient actor screen but have no encounter of their own, so they see all of them.
    const isActor = role === "patient_actor" || role === "observer";
    const effectiveRole = isActor ? "patient_actor" : role;
    const simDuration = duration(sim?.started_at, sim?.ended_at);

    // Derive all roles this student actually played from encounter data
    const playedRoles = (() => {
        const roles = new Set([effectiveRole]);
        if (userId) {
            encounters.forEach(e => {
                if (e.assigned_med_id === userId) roles.add("med");
                if (e.checked_in_by === userId) roles.add("front_desk");
                if (e.actor?.user_id === userId) roles.add("patient_actor");
            });
        }
        // canonical order
        const order = ["front_desk", "med", "patient_actor"];
        return order.filter(r => roles.has(r));
    })();
    const rounds = sim?.current_round ?? 1;
    const listed = role === "patient_actor" ? encounters.filter(e => e.actor?.user_id === userId) : encounters;

    // Role-specific stats: only the encounters this student handled
    let stats = [];
    if (effectiveRole === "med") {
        const mine = encounters.filter(e => e.assigned_med_id === userId);
        const done = mine.filter(e => ["med_complete", "discharged"].includes(e.status)).length;
        const inProgress = mine.filter(e => ["checked_in", "in_progress"].includes(e.status)).length;
        stats = [
            { label: "Assigned to you", value: mine.length, tone: "blue" },
            { label: "Completed", value: done, tone: "green" },
            ...(inProgress > 0 ? [{ label: "Still in progress", value: inProgress, tone: "yellow" }] : []),
            { label: "Rounds", value: rounds, tone: "purple" },
        ];
    } else if (effectiveRole === "front_desk") {
        const mine = encounters.filter(e => e.checked_in_by === userId);
        const discharged = encounters.filter(e => e.discharged_by === userId).length;
        const pending = mine.filter(e => ["checked_in", "in_progress", "med_complete"].includes(e.status)).length;
        stats = [
            { label: "Checked in by you", value: mine.length, tone: "blue" },
            { label: "Discharged by you", value: discharged, tone: "green" },
            ...(pending > 0 ? [{ label: "Still in clinic", value: pending, tone: "yellow" }] : []),
            { label: "Rounds", value: rounds, tone: "purple" },
        ];
    } else if (isActor) {
        const totals = listed.map(checkProgress);
        const doneChecks = totals.reduce((n, t) => n + t.done, 0);
        const totalChecks = totals.reduce((n, t) => n + t.total, 0);
        stats = [
            { label: "Encounters played", value: listed.length, tone: "blue" },
            { label: "Script items done", value: `${doneChecks}/${totalChecks}`, tone: "green" },
            { label: "Rounds", value: rounds, tone: "purple" },
        ];
    }

    // The course page needs the whole course; without it the app falls back to My Courses.
    async function handleExit() {
        const courses = await getMyEnrolledCourses().catch(() => []);
        onNavigate("studentCourseDetail", sim?.course_id, { course: courses.find(c => c.id === sim?.course_id) });
    }

    return (
        <div className="emr-app">
            <main className="dashboard-main">

                {/* Hero */}
                <div className="sim-ended-hero">
                    <div className="sim-ended-roles">
                        {playedRoles.map(r => (
                            <div key={r} className={`sim-role-icon sim-role-icon--large sim-role--${r}`}>
                                <img src={ROLE_INFO[r].img} alt={ROLE_INFO[r].label} />
                            </div>
                        ))}
                    </div>
                    <div className="sim-ended-title">
                        <p>Simulation complete — {playedRoles.map(r => ROLE_INFO[r].label).join(" · ")}</p>
                        <h2>{sim?.title ?? "Simulation"}</h2>
                        <div className="sim-ended-times">
                            {sim?.started_at && <span>Started {fmt(sim.started_at)}</span>}
                            {sim?.ended_at && <span>Ended {fmt(sim.ended_at)}</span>}
                            {simDuration !== "—" && <span>Duration {simDuration}</span>}
                        </div>
                    </div>
                    <button type="button" className="sim-ended-exit"
                        onClick={handleExit}>
                        Exit
                    </button>
                </div>

                {/* Stats */}
                {stats.length > 0 && (
                    <div className="sim-stats">
                        {stats.map(s => <StatCard key={s.label} {...s} />)}
                    </div>
                )}

                {/* Encounter summary */}
                {listed.length > 0 && (
                    <section className="course-detail-section">
                        <div className="sim-section-header"><h4>Encounter summary</h4></div>
                        <div className={`sim-summary-row sim-summary-head ${isActor ? "sim-summary-row--actor" : ""}`}>
                            <span>Patient</span>
                            {isActor ? (
                                <>
                                    <span>Script</span>
                                    <span>Status</span>
                                </>
                            ) : (
                                <>
                                    <span>Checked in</span>
                                    <span>Seen</span>
                                    <span>Discharged</span>
                                    <span>Status</span>
                                </>
                            )}
                        </div>

                        {listed.map(enc => {
                            const pt = enc.patient_templates;
                            const isMine = effectiveRole === "med" && enc.assigned_med_id === userId;
                            const name = <strong>{pt ? `${pt.first_name} ${pt.last_name}` : "—"}</strong>;
                            const complaint = pt?.chief_complaint && <span className="sim-summary-complaint">{pt.chief_complaint}</span>;
                            if (isActor) {
                                const { done, total } = checkProgress(enc);
                                return (
                                    <div key={enc.id} className="sim-summary-item sim-summary-row sim-summary-row--actor">
                                        <span>{name}{complaint}</span>
                                        <span className={total === 0 ? "sim-muted" : done === total ? "sim-progress-done" : "sim-progress-open"}>
                                            {total > 0 ? `${done}/${total}` : "—"}
                                        </span>
                                        <StatusBadge status={enc.status} />
                                    </div>
                                );
                            }
                            return (
                                <div key={enc.id} className={`sim-summary-item ${isMine ? "sim-summary-item--mine" : ""}`}>
                                    <div className="sim-summary-row">
                                        <span>
                                            {name}
                                            {isMine && <span className="sim-pill sim-pill--mine">mine</span>}
                                            {complaint}
                                        </span>
                                        <span className="sim-muted">{fmt(enc.checked_in_at)}</span>
                                        <span className="sim-muted">{fmt(enc.med_completed_at)}</span>
                                        <span className="sim-muted">{fmt(enc.discharged_at)}</span>
                                        <StatusBadge status={enc.status} />
                                    </div>
                                    {enc.discharge_notes && (
                                        <div className="sim-summary-followup">
                                            <span className="sim-label">Follow-up: </span>
                                            <span>{enc.discharge_notes}</span>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </section>
                )}
            </main>
        </div>
    );
}
