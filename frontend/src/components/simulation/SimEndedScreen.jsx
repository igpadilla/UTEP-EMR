import { ROLE_INFO } from "./RoleReveal.jsx";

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

function StatCard({ label, value, sub, color = "#1d4ed8", bg = "#eff6ff" }) {
    return (
        <div style={{ background: bg, borderRadius: "10px", padding: "1rem 1.25rem", flex: "1 1 120px" }}>
            <div style={{ fontSize: "1.75rem", fontWeight: 700, color, lineHeight: 1 }}>{value}</div>
            <div style={{ fontSize: "0.78rem", fontWeight: 600, color, marginTop: "0.25rem" }}>{label}</div>
            {sub && <div style={{ fontSize: "0.72rem", color, opacity: 0.7, marginTop: "0.15rem" }}>{sub}</div>}
        </div>
    );
}

const STATUS_COLOR = {
    discharged: { bg: "#f0fdf4", color: "#15803d" },
    med_complete: { bg: "#dcfce7", color: "#166534" },
    in_progress: { bg: "#fef9c3", color: "#854d0e" },
    checked_in: { bg: "#eff6ff", color: "#1d4ed8" },
    expected: { bg: "#f8fafc", color: "#64748b" },
    cancelled: { bg: "#fef2f2", color: "#b91c1c" },
};

function StatusBadge({ status }) {
    const sc = STATUS_COLOR[status] ?? { bg: "#f8fafc", color: "#64748b" };
    return (
        <span style={{
            background: sc.bg, color: sc.color, fontSize: "0.72rem", fontWeight: 700,
            padding: "0.2rem 0.6rem", borderRadius: "999px", whiteSpace: "nowrap",
        }}>
            {status.replace(/_/g, " ")}
        </span>
    );
}

export default function SimEndedScreen({ sim, encounters, role, userId, onNavigate, simId }) {
    // observer is the patient actor role in DB
    const effectiveRole = role === "observer" ? "patient_actor" : role;
    const info = ROLE_INFO[effectiveRole] ?? ROLE_INFO.patient_actor;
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

    // Role-specific stats
    let stats = [];
    if (effectiveRole === "med") {
        const mine = encounters.filter(e => e.assigned_med_id === userId);
        const done = mine.filter(e => ["med_complete", "discharged"].includes(e.status)).length;
        const inProgress = mine.filter(e => ["checked_in", "in_progress"].includes(e.status)).length;
        stats = [
            { label: "Assigned to you", value: mine.length, bg: "#eff6ff", color: "#1d4ed8" },
            { label: "Completed", value: done, bg: "#f0fdf4", color: "#15803d" },
            ...(inProgress > 0 ? [{ label: "Still in progress", value: inProgress, bg: "#fef9c3", color: "#854d0e" }] : []),
            { label: "Rounds", value: rounds, bg: "#f5f3ff", color: "#7c3aed" },
        ];
    } else if (effectiveRole === "front_desk") {
        const checkedIn = encounters.filter(e => e.status !== "expected" && e.status !== "cancelled").length;
        const discharged = encounters.filter(e => e.status === "discharged").length;
        const pending = encounters.filter(e => ["checked_in", "in_progress", "med_complete"].includes(e.status)).length;
        stats = [
            { label: "Checked in", value: checkedIn, bg: "#eff6ff", color: "#1d4ed8" },
            { label: "Discharged", value: discharged, bg: "#f0fdf4", color: "#15803d" },
            ...(pending > 0 ? [{ label: "Still in clinic", value: pending, bg: "#fef9c3", color: "#854d0e" }] : []),
            { label: "Total patients", value: encounters.length, bg: "#f8fafc", color: "#64748b" },
        ];
    } else if (effectiveRole === "patient_actor") {
        const totalChecks = encounters.reduce((n, e) => n + (e.script?.checks?.length ?? 0), 0);
        const doneChecks = encounters.reduce((n, e) => {
            const prog = Array.isArray(e.script_progress) ? e.script_progress : [];
            return n + (e.script?.checks ?? []).filter(c => prog.includes(c.id)).length;
        }, 0);
        stats = [
            { label: "Encounters played", value: encounters.length, bg: "#eff6ff", color: "#1d4ed8" },
            { label: "Script items done", value: `${doneChecks}/${totalChecks}`, bg: "#f0fdf4", color: "#15803d" },
            { label: "Rounds", value: rounds, bg: "#f5f3ff", color: "#7c3aed" },
        ];
    }

    return (
        <div className="emr-app">
            <main className="dashboard-main">

                {/* Hero */}
                <div style={{
                    background: "linear-gradient(135deg, #1e293b 0%, #0f172a 100%)",
                    borderRadius: "16px", padding: "2.5rem 2rem", marginBottom: "1.5rem",
                    display: "flex", alignItems: "center", gap: "1.5rem", color: "#fff",
                }}>
                    <div style={{ display: "flex", gap: "0.6rem", flexShrink: 0 }}>
                        {playedRoles.map(r => {
                            const ri = ROLE_INFO[r] ?? ROLE_INFO.patient_actor;
                            return (
                                <div key={r} style={{
                                    width: "56px", height: "56px", borderRadius: "50%",
                                    background: ri.bg, display: "flex", alignItems: "center", justifyContent: "center",
                                    boxShadow: `0 0 0 3px ${ri.color}44`,
                                }}>
                                    <img src={ri.img} alt={ri.label} style={{ width: "32px", height: "32px", objectFit: "contain" }} />
                                </div>
                            );
                        })}
                    </div>
                    <div style={{ flex: 1 }}>
                        <p style={{
                            margin: "0 0 0.25rem", fontSize: "0.8rem", fontWeight: 600,
                            textTransform: "uppercase", letterSpacing: "0.08em", opacity: 0.6
                        }}>
                            Simulation complete — {playedRoles.map(r => (ROLE_INFO[r] ?? ROLE_INFO.patient_actor).label).join(" · ")}
                        </p>
                        <h2 style={{ margin: "0 0 0.5rem", fontSize: "1.5rem" }}>{sim?.title ?? "Simulation"}</h2>
                        <div style={{ display: "flex", gap: "1.5rem", fontSize: "0.85rem", opacity: 0.75 }}>
                            {sim?.started_at && <span>Started {fmt(sim.started_at)}</span>}
                            {sim?.ended_at && <span>Ended {fmt(sim.ended_at)}</span>}
                            {simDuration !== "—" && <span>Duration {simDuration}</span>}
                        </div>
                    </div>
                    <button type="button"
                        style={{
                            background: "rgba(255,255,255,0.12)", border: "1px solid rgba(255,255,255,0.25)",
                            color: "#fff", borderRadius: "8px", padding: "0.5rem 1.1rem",
                            fontSize: "0.875rem", fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap",
                        }}
                        onClick={() => onNavigate("studentCourseDetail", sim?.course_id)}>
                        Exit
                    </button>
                </div>

                {/* Stats */}
                {stats.length > 0 && (
                    <div style={{ display: "flex", gap: "0.75rem", marginBottom: "1.5rem", flexWrap: "wrap" }}>
                        {stats.map(s => <StatCard key={s.label} {...s} />)}
                    </div>
                )}

                {/* Encounter summary */}
                {encounters.length > 0 && (
                    <section className="course-detail-section">
                        <div style={{ padding: "0.75rem 1.25rem", borderBottom: "1px solid var(--border)" }}>
                            <h4 style={{ margin: 0 }}>Encounter summary</h4>
                        </div>
                        <div style={{
                            display: "grid",
                            gridTemplateColumns: effectiveRole === "patient_actor"
                                ? "1fr 100px 100px"
                                : "1fr 90px 90px 90px 90px",
                            padding: "0.5rem 1.25rem", background: "#f8fafc",
                            fontSize: "0.72rem", fontWeight: 600, textTransform: "uppercase",
                            letterSpacing: "0.04em", color: "var(--text-muted)",
                            borderBottom: "1px solid var(--border)",
                        }}>
                            <span>Patient</span>
                            {effectiveRole === "patient_actor" ? (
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

                        {encounters.map(enc => {
                            const pt = enc.patient_templates;
                            const isMinePill = effectiveRole === "med" && enc.assigned_med_id === userId;
                            if (effectiveRole === "patient_actor") {
                                const checks = enc.script?.checks ?? [];
                                const done = Array.isArray(enc.script_progress)
                                    ? checks.filter(c => enc.script_progress.includes(c.id)).length
                                    : 0;
                                return (
                                    <div key={enc.id} style={{
                                        display: "grid", gridTemplateColumns: "1fr 100px 100px",
                                        padding: "0.75rem 1.25rem", borderBottom: "1px solid var(--border)",
                                        alignItems: "center", fontSize: "0.875rem",
                                    }}>
                                        <span>
                                            <strong>{pt ? `${pt.first_name} ${pt.last_name}` : "—"}</strong>
                                            {pt?.chief_complaint && <span style={{ display: "block", fontSize: "0.78rem", color: "var(--text-muted)" }}>{pt.chief_complaint}</span>}
                                        </span>
                                        <span style={{ fontSize: "0.82rem", color: checks.length > 0 ? (done === checks.length ? "#15803d" : "#854d0e") : "var(--text-muted)" }}>
                                            {checks.length > 0 ? `${done}/${checks.length}` : "—"}
                                        </span>
                                        <StatusBadge status={enc.status} />
                                    </div>
                                );
                            }
                            return (
                                <div key={enc.id} style={{
                                    borderBottom: "1px solid var(--border)",
                                    background: isMinePill ? "#fafffe" : "#fff",
                                }}>
                                    <div style={{
                                        display: "grid", gridTemplateColumns: "1fr 90px 90px 90px 90px",
                                        padding: "0.75rem 1.25rem", alignItems: "center", fontSize: "0.875rem",
                                    }}>
                                        <span>
                                            <strong>{pt ? `${pt.first_name} ${pt.last_name}` : "—"}</strong>
                                            {isMinePill && (
                                                <span style={{
                                                    marginLeft: "0.4rem", fontSize: "0.7rem", fontWeight: 700,
                                                    background: "#dbeafe", color: "#1d4ed8",
                                                    padding: "0.1rem 0.4rem", borderRadius: "999px"
                                                }}>
                                                    mine
                                                </span>
                                            )}
                                            {pt?.chief_complaint && <span style={{ display: "block", fontSize: "0.78rem", color: "var(--text-muted)" }}>{pt.chief_complaint}</span>}
                                        </span>
                                        <span style={{ color: "var(--text-muted)", fontSize: "0.82rem" }}>{fmt(enc.checked_in_at)}</span>
                                        <span style={{ color: "var(--text-muted)", fontSize: "0.82rem" }}>{fmt(enc.med_completed_at)}</span>
                                        <span style={{ color: "var(--text-muted)", fontSize: "0.82rem" }}>{fmt(enc.discharged_at)}</span>
                                        <StatusBadge status={enc.status} />
                                    </div>
                                    {enc.discharge_notes && (
                                        <div style={{ padding: "0 1.25rem 0.75rem", fontSize: "0.8rem" }}>
                                            <span style={{ fontWeight: 600, color: "var(--text-muted)", textTransform: "uppercase", fontSize: "0.68rem", letterSpacing: "0.04em" }}>Follow-up: </span>
                                            <span style={{ color: "var(--text)" }}>{enc.discharge_notes}</span>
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
