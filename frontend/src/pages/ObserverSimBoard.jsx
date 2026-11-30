import { useEffect, useRef, useState } from "react";
import { supabase } from "../supabase.js";
import {
    getSimulation, getSimEncounters, getMySimRole, updateScriptProgress, subscribeToSimulation,
} from "../services/simulationService.js";
import RoleReveal, { ROLE_INFO } from "../components/simulation/RoleReveal.jsx";
import SimEndedScreen from "../components/simulation/SimEndedScreen.jsx";

function patientName(enc) {
    const t = enc.patient_templates;
    return t ? `${t.first_name} ${t.last_name}` : "Patient";
}

export default function ObserverSimBoard({ simId, onNavigate }) {
    const [sim, setSim] = useState(null);
    const [encounters, setEncounters] = useState([]);
    const [userId, setUserId] = useState(null);
    const [saving, setSaving] = useState({});
    const [error, setError] = useState("");
    const [revealRole, setRevealRole] = useState(null);
    const unsubRef = useRef(null);
    const roundRef = useRef(null);

    function navigateToRole(role) {
        if (role === "front_desk") onNavigate("frontDeskSim", simId);
        else if (role === "med") onNavigate("medSim", simId);
        else if (role === "patient_actor") onNavigate("observerSim", simId);
        else onNavigate("observerSim", simId);
    }

    async function load() {
        try {
            const [simData, encData] = await Promise.all([
                getSimulation(simId),
                getSimEncounters(simId),
            ]);
            setSim(simData);
            setEncounters(encData);

            // Round switched — show role reveal then navigate
            if (roundRef.current !== null && simData.current_round !== roundRef.current) {
                const newRole = await getMySimRole(simId);
                setRevealRole(newRole);
            }
            roundRef.current = simData.current_round;
        } catch (e) {
            setError(e.message);
        }
    }

    useEffect(() => {
        supabase.auth.getUser().then(({ data: { user } }) => {
            if (user) setUserId(user.id);
        });
        load();
        unsubRef.current = subscribeToSimulation(simId, load);
        return () => unsubRef.current?.();
    }, [simId]);

    async function toggleCheck(encounterId, checkId, currentProgress) {
        const checked = Array.isArray(currentProgress) ? currentProgress : [];
        const next = checked.includes(checkId)
            ? checked.filter(id => id !== checkId)
            : [...checked, checkId];
        setSaving(s => ({ ...s, [encounterId]: true }));
        try {
            await updateScriptProgress(encounterId, next);
            setEncounters(prev => prev.map(e =>
                e.id === encounterId ? { ...e, script_progress: next } : e
            ));
        } catch (e) {
            setError(e.message);
        } finally {
            setSaving(s => ({ ...s, [encounterId]: false }));
        }
    }

    const isEnded = sim?.status === "ended";

    if (revealRole) {
        return <RoleReveal role={revealRole} onDone={() => { setRevealRole(null); navigateToRole(revealRole); }} />;
    }

    if (isEnded) {
        return <SimEndedScreen sim={sim} encounters={encounters} role="observer" userId={userId} onNavigate={onNavigate} simId={simId} />;
    }

    // Encounters where this student is the actor
    const myEncounters = userId ? encounters.filter(e => e.actor?.user_id === userId) : [];

    return (
        <div className="emr-app">
            <main className="dashboard-main" style={{ maxWidth: "720px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "1rem", marginBottom: "1.25rem" }}>
                    <button type="button" className="back-button"
                        onClick={() => onNavigate("simulationLobby", simId)}>
                        ← Lobby
                    </button>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
                        <div style={{
                            width: "44px", height: "44px", borderRadius: "50%",
                            background: ROLE_INFO.patient_actor.bg, display: "flex", alignItems: "center",
                            justifyContent: "center", flexShrink: 0,
                            boxShadow: `0 0 0 3px ${ROLE_INFO.patient_actor.color}33`,
                        }}>
                            <img src={ROLE_INFO.patient_actor.img} alt="Patient Actor" style={{ width: "26px", height: "26px", objectFit: "contain" }} />
                        </div>
                        <div>
                            <p className="section-title" style={{ margin: 0 }}>
                                Patient Actor
                            </p>
                            <h2 style={{ margin: 0 }}>{sim?.title ?? "…"}</h2>
                        </div>
                    </div>
                </div>

                {error && <p className="form-message form-message--error" role="alert">{error}</p>}

                {encounters.length === 0 ? (
                    <div style={{
                        background: "#fff", border: "1px solid var(--border)", borderRadius: "12px",
                        padding: "2rem", textAlign: "center", color: "var(--text-muted)",
                    }}>
                        <p>No patient encounters are set up for this simulation yet.</p>
                    </div>
                ) : (
                    encounters.map((enc, idx) => {
                        const pt = enc.patient_templates;
                        // Encounter-level script (set per-sim by instructor) takes priority over template fallback
                        const patientScript = enc.script?.narrative || pt?.patient_script;
                        const isMyEnc = enc.actor?.user_id === userId;
                        const actorScript = enc.script ?? {};
                        const checks = actorScript.checks ?? [];
                        const progress = Array.isArray(enc.script_progress) ? enc.script_progress : [];
                        const doneCount = checks.filter(c => progress.includes(c.id)).length;

                        return (
                            <section key={enc.id} className="course-detail-section" style={{ marginBottom: "1.25rem" }}>
                                <div style={{
                                    padding: "0.75rem 1.25rem", borderBottom: "1px solid var(--border)",
                                    display: "flex", justifyContent: "space-between", alignItems: "center",
                                    background: isMyEnc ? "#fafffe" : undefined,
                                }}>
                                    <div>
                                        <p style={{ margin: 0, fontSize: "0.75rem", color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                                            {isMyEnc ? "Your Patient" : encounters.length > 1 ? `Patient ${idx + 1}` : "Patient"}
                                        </p>
                                        <h3 style={{ margin: "0.1rem 0 0" }}>{patientName(enc)}</h3>
                                    </div>
                                    <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                                        {isMyEnc && (
                                            <span style={{
                                                fontSize: "0.72rem", fontWeight: 700, padding: "0.2rem 0.6rem",
                                                borderRadius: "999px", background: "#ccfbf1", color: "#0f766e",
                                            }}>
                                                You are playing this patient
                                            </span>
                                        )}
                                        {isMyEnc && checks.length > 0 && (
                                            <span style={{
                                                fontSize: "0.72rem", fontWeight: 700, padding: "0.2rem 0.6rem",
                                                borderRadius: "999px",
                                                background: doneCount === checks.length ? "#dcfce7" : "#fef9c3",
                                                color: doneCount === checks.length ? "#15803d" : "#854d0e",
                                            }}>
                                                {doneCount}/{checks.length} done
                                            </span>
                                        )}
                                    </div>
                                </div>

                                <div style={{ padding: "1rem 1.25rem" }}>
                                    {pt && (
                                        <div style={{ display: "flex", gap: "1.5rem", flexWrap: "wrap", fontSize: "0.875rem", color: "var(--text-muted)", marginBottom: "1rem" }}>
                                            {pt.age != null && <span>Age: <strong style={{ color: "var(--text)" }}>{pt.age}</strong></span>}
                                            {pt.sex && <span>Sex: <strong style={{ color: "var(--text)" }}>{pt.sex}</strong></span>}
                                            {pt.chief_complaint && <span>CC: <strong style={{ color: "var(--text)" }}>{pt.chief_complaint}</strong></span>}
                                        </div>
                                    )}

                                    {/* Patient script — what they say to front desk / med student */}
                                    {patientScript ? (
                                        <div style={{ marginBottom: isMyEnc && checks.length > 0 ? "1.25rem" : 0 }}>
                                            <p style={{ margin: "0 0 0.4rem", fontSize: "0.75rem", fontWeight: 600, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                                                Patient Script
                                            </p>
                                            <div style={{
                                                background: "#f8fafc", border: "1px solid var(--border)",
                                                borderRadius: "8px", padding: "1rem 1.1rem",
                                                fontSize: "0.9rem", lineHeight: 1.65, whiteSpace: "pre-wrap",
                                            }}>
                                                {patientScript}
                                            </div>
                                        </div>
                                    ) : (
                                        <p style={{ color: "var(--text-muted)", fontSize: "0.875rem", margin: "0 0 1rem", fontStyle: "italic" }}>
                                            No patient script provided.
                                        </p>
                                    )}

                                    {/* Actor checklist — only for their assigned encounter */}
                                    {isMyEnc && checks.length > 0 && (
                                        <div>
                                            <p style={{ margin: "0 0 0.5rem", fontSize: "0.75rem", fontWeight: 600, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                                                Checklist
                                            </p>
                                            <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem" }}>
                                                {checks.map(check => {
                                                    const checked = progress.includes(check.id);
                                                    return (
                                                        <label key={check.id} style={{
                                                            display: "flex", alignItems: "center", gap: "0.75rem",
                                                            padding: "0.6rem 0.75rem", borderRadius: "8px",
                                                            cursor: saving[enc.id] ? "wait" : "pointer",
                                                            background: checked ? "#f0fdf4" : "#fff",
                                                            border: `1px solid ${checked ? "#bbf7d0" : "var(--border)"}`,
                                                            opacity: saving[enc.id] ? 0.6 : 1,
                                                        }}>
                                                            <input
                                                                type="checkbox"
                                                                checked={checked}
                                                                disabled={saving[enc.id]}
                                                                onChange={() => toggleCheck(enc.id, check.id, progress)}
                                                                style={{ width: "1rem", height: "1rem", accentColor: "#16a34a", flexShrink: 0 }}
                                                            />
                                                            <span style={{
                                                                fontSize: "0.9rem",
                                                                textDecoration: checked ? "line-through" : "none",
                                                                color: checked ? "var(--text-muted)" : "var(--text)",
                                                            }}>
                                                                {check.text}
                                                            </span>
                                                        </label>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </section>
                        );
                    })
                )}
            </main>
        </div>
    );
}
