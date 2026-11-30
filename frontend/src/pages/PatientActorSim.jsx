import { useEffect, useRef, useState } from "react";
import { supabase } from "../supabase.js";
import {
    getSimulation, getSimEncounters, getMySimRole, updateScriptProgress, subscribeToSimulation,
} from "../services/simulationService.js";
import RoleReveal, { ROLE_INFO } from "../components/simulation/RoleReveal.jsx";
import SimEndedScreen from "../components/simulation/SimEndedScreen.jsx";

export default function PatientActorSim({ simId, onNavigate }) {
    const [sim, setSim] = useState(null);
    const [encounters, setEncounters] = useState([]);
    const [userId, setUserId] = useState(null);
    const [role, setRole] = useState(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState({});
    const [error, setError] = useState("");
    const [revealRole, setRevealRole] = useState(null);
    const unsubRef = useRef(null);
    const roundRef = useRef(null);

    function navigateToRole(newRole) {
        if (newRole === "front_desk") onNavigate("frontDeskSim", simId);
        else if (newRole === "med") onNavigate("medSim", simId);
    }

    async function load() {
        try {
            const { data: { user } } = await supabase.auth.getUser();
            const [simData, encData, myRole] = await Promise.all([
                getSimulation(simId),
                getSimEncounters(simId),
                getMySimRole(simId),
            ]);
            setUserId(user?.id ?? null);
            setSim(simData);
            setEncounters(encData);
            setRole(myRole);

            // Round switched — show role reveal then navigate
            if (roundRef.current !== null && simData.current_round !== roundRef.current) {
                setRevealRole(myRole);
            }
            roundRef.current = simData.current_round;
        } catch (e) {
            setError(e.message);
        } finally {
            setLoading(false);
        }
    }

    useEffect(() => {
        load();
        unsubRef.current = subscribeToSimulation(simId, load);
        return () => unsubRef.current?.();
    }, [simId]);

    async function toggleCheck(encounterId, checkId, progress) {
        const next = progress.includes(checkId)
            ? progress.filter(id => id !== checkId)
            : [...progress, checkId];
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

    if (loading) return <div className="emr-app"><main className="dashboard-main"><p className="form-message">Loading…</p></main></div>;

    if (revealRole) {
        return <RoleReveal role={revealRole} onDone={() => { setRevealRole(null); navigateToRole(revealRole); }} />;
    }

    if (sim?.status === "ended") {
        return <SimEndedScreen sim={sim} encounters={encounters} role={role ?? "patient_actor"} userId={userId} onNavigate={onNavigate} simId={simId} />;
    }

    // Actors see only their own patients. Legacy observers have none, so they see everyone in the round.
    const visible = encounters.filter(e =>
        e.round === sim?.current_round && (role === "observer" || e.actor?.user_id === userId));

    return (
        <div className="emr-app">
            <main className="dashboard-main sim-actor-main">
                <div className="sim-board-header">
                    <button type="button" className="back-button"
                        onClick={() => onNavigate("simulationLobby", simId)}>
                        ← Lobby
                    </button>
                    <div className="sim-board-role">
                        <div className="sim-role-icon sim-role--patient_actor">
                            <img src={ROLE_INFO.patient_actor.img} alt="" />
                        </div>
                        <div>
                            <p className="section-title">Patient Actor</p>
                            <h2>{sim?.title ?? "…"}</h2>
                        </div>
                    </div>
                </div>

                {error && <p className="form-message form-message--error" role="alert">{error}</p>}

                {visible.length === 0 ? (
                    <div className="sim-empty">
                        <p>You have no patient to play in this round.</p>
                    </div>
                ) : (
                    visible.map((enc, idx) => {
                        const pt = enc.patient_templates;
                        // Encounter-level script (set per-sim by instructor) takes priority over template fallback
                        const patientScript = enc.script?.narrative?.trim() || pt?.patient_script;
                        const isMyEnc = enc.actor?.user_id === userId;
                        const checks = isMyEnc ? enc.script?.checks ?? [] : [];
                        const progress = Array.isArray(enc.script_progress) ? enc.script_progress : [];
                        const doneCount = checks.filter(c => progress.includes(c.id)).length;

                        return (
                            <section key={enc.id} className="course-detail-section sim-actor-card">
                                <div className="sim-section-header sim-actor-card-header">
                                    <div>
                                        <p className="sim-label">
                                            {visible.length > 1 ? `Patient ${idx + 1}` : isMyEnc ? "Your Patient" : "Patient"}
                                        </p>
                                        <h3>{pt ? `${pt.first_name} ${pt.last_name}` : "Patient"}</h3>
                                    </div>
                                    <div className="sim-actor-badges">
                                        {isMyEnc && <span className="sim-pill sim-pill--playing">You are playing this patient</span>}
                                        {checks.length > 0 && (
                                            <span className={`sim-pill ${doneCount === checks.length ? "sim-pill--done" : "sim-pill--open"}`}>
                                                {doneCount}/{checks.length} done
                                            </span>
                                        )}
                                    </div>
                                </div>

                                <div className="sim-actor-card-body">
                                    {pt && (
                                        <div className="sim-facts">
                                            {pt.age != null && <span>Age: <strong>{pt.age}</strong></span>}
                                            {pt.sex && <span>Sex: <strong>{pt.sex}</strong></span>}
                                            {pt.chief_complaint && <span>CC: <strong>{pt.chief_complaint}</strong></span>}
                                            <span>Arrival: <strong>{enc.arrival_type?.replace(/_/g, " ")}</strong></span>
                                        </div>
                                    )}

                                    {/* Patient script — what they say to front desk / med student */}
                                    {patientScript ? (
                                        <div>
                                            <p className="sim-label">Patient Script</p>
                                            <div className="sim-script">{patientScript}</div>
                                        </div>
                                    ) : (
                                        <p className="sim-no-script">No patient script provided.</p>
                                    )}

                                    {/* Actor checklist — only for their assigned encounter */}
                                    {checks.length > 0 && (
                                        <div>
                                            <p className="sim-label">Checklist</p>
                                            <div className="sim-checks">
                                                {checks.map(check => {
                                                    const checked = progress.includes(check.id);
                                                    return (
                                                        <label key={check.id}
                                                            className={`sim-check ${checked ? "sim-check--done" : ""} ${saving[enc.id] ? "sim-check--saving" : ""}`}>
                                                            <input
                                                                type="checkbox"
                                                                checked={checked}
                                                                disabled={saving[enc.id]}
                                                                onChange={() => toggleCheck(enc.id, check.id, progress)}
                                                            />
                                                            <span>{check.text}</span>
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
