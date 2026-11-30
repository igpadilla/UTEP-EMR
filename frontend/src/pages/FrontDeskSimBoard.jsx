import { useEffect, useRef, useState } from "react";
import { supabase } from "../supabase.js";
import {
    getSimulation,
    getSimEncounters,
    getMySimRole,
    checkInEncounter,
    dischargeEncounter,
    setEncounterInsurance,
    subscribeToSimulation,
} from "../services/simulationService.js";
import INSURANCE_PLANS from "../data/insurance_plans.json";
import RoomsSlot from "../components/simulation/RoomsSlot.jsx";
import RoleReveal, { ROLE_INFO } from "../components/simulation/RoleReveal.jsx";
import SimEndedScreen from "../components/simulation/SimEndedScreen.jsx";
import {
    getSimulationRooms,
    getSimulationRoomAssignments,
} from "../services/simulationRoomService.js";

function patientName(enc) {
    const t = enc.patient_templates;
    return t ? `${t.first_name} ${t.last_name}` : "Patient";
}

function formatTime(t) {
    if (!t) return "—";
    return t.slice(0, 5); // "HH:MM" from "HH:MM:SS"
}

function formatCheckedInTime(iso) {
    if (!iso) return "—";
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export default function FrontDeskSimBoard({ simId, onNavigate }) {
    const [sim, setSim] = useState(null);
    const [encounters, setEncounters] = useState([]);
    const [selected, setSelected] = useState(null); // encounter id
    const [checkingIn, setCheckingIn] = useState(false);
    const [discharging, setDischarging] = useState(false);
    const [error, setError] = useState("");
    const [revealRole, setRevealRole] = useState(null);
    const unsubRef = useRef(null);
    const roundRef = useRef(null);
    const [simulationRooms, setSimulationRooms] = useState([]);
    const [roomAssignments, setRoomAssignments] = useState([]);
    const [lookupQuery, setLookupQuery] = useState("");
    const [lookupDetail, setLookupDetail] = useState(null); // encounter shown in detail popup
    const [showLookup, setShowLookup] = useState(false);
    const [showDischarge, setShowDischarge] = useState(false);
    const [followUp, setFollowUp] = useState("");
    const [insuranceSaving, setInsuranceSaving] = useState(false);
    const [userId, setUserId] = useState(null);


    function navigateToRole(role) {
        if (role === "med") onNavigate("medSim", simId);
        else if (role === "patient_actor") onNavigate("patientActorSim", simId);
        else if (role === "observer") onNavigate("observerSim", simId);
    }

    async function load() {
        try {
            const { data: { user } } = await supabase.auth.getUser();
            setUserId(user?.id ?? null);
            const [simData, encData] = await Promise.all([
                getSimulation(simId),
                getSimEncounters(simId),
            ]);

            const [roomData, assignmentData] = await Promise.all([
                getSimulationRooms(simId, simData.current_round),
                getSimulationRoomAssignments(simId, simData.current_round),
            ]);

            setSim(simData);
            setEncounters(encData);
            setSimulationRooms(roomData);
            setRoomAssignments(assignmentData);

            // Round switched — show role reveal then navigate.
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
        load();
        unsubRef.current = subscribeToSimulation(simId, load);
        return () => unsubRef.current?.();
    }, [simId]);

    async function handleCheckIn() {
        if (!selected) return;
        setCheckingIn(true);
        setError("");
        try {
            await checkInEncounter(selected);
            setSelected(null);
        } catch (e) {
            setError(e.message);
        } finally {
            setCheckingIn(false);
        }
    }

    async function handleCheckInFromLookup(encId) {
        setCheckingIn(true);
        setError("");
        try {
            await checkInEncounter(encId);
            setShowLookup(false);
            setLookupDetail(null);
            setLookupQuery("");
        } catch (e) {
            setError(e.message);
        } finally {
            setCheckingIn(false);
        }
    }

    async function handleInsuranceChange(encounterId, planId) {
        setInsuranceSaving(true);
        try {
            await setEncounterInsurance(encounterId, planId || null);
            setEncounters(prev => prev.map(e =>
                e.id === encounterId ? { ...e, insurance_plan_id: planId || null } : e
            ));
        } catch (e) {
            setError(e.message);
        } finally {
            setInsuranceSaving(false);
        }
    }

    async function handleDischarge() {
        if (!selected) return;
        setDischarging(true);
        setError("");
        try {
            await dischargeEncounter(selected, followUp);
            setSelected(null);
            setShowDischarge(false);
            setFollowUp("");
        } catch (e) {
            setError(e.message);
        } finally {
            setDischarging(false);
        }
    }

    const isEnded = sim?.status === "ended";
    const expected = encounters.filter(e => e.status === "expected").sort((a, b) =>
        (a.scheduled_time ?? "").localeCompare(b.scheduled_time ?? ""));
    const checkedIn = encounters.filter(e =>
        ["checked_in", "in_progress", "med_complete", "discharged"].includes(e.status));
    const selectedEnc = encounters.find(e => e.id === selected);

    if (revealRole) {
        return <RoleReveal role={revealRole} onDone={() => { setRevealRole(null); navigateToRole(revealRole); }} />;
    }

    if (isEnded) {
        return <SimEndedScreen sim={sim} encounters={encounters} role="front_desk" userId={userId} onNavigate={onNavigate} simId={simId} />;
    }

    return (
        <div className="emr-app">
            <main className="dashboard-main">
                <div style={{ display: "flex", alignItems: "center", gap: "1rem", marginBottom: "1.25rem" }}>
                    <button type="button" className="back-button"
                        onClick={() => onNavigate("simulationLobby", simId)}>
                        ← Lobby
                    </button>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
                        <div style={{
                            width: "44px", height: "44px", borderRadius: "50%",
                            background: ROLE_INFO.front_desk.bg, display: "flex", alignItems: "center",
                            justifyContent: "center", flexShrink: 0,
                            boxShadow: `0 0 0 3px ${ROLE_INFO.front_desk.color}33`,
                            animation: "sim-role-land 1.2s cubic-bezier(0.25, 0.46, 0.45, 0.94) both",
                        }}>
                            <img src={ROLE_INFO.front_desk.img} alt="Front Desk" style={{ width: "26px", height: "26px", objectFit: "contain" }} />
                        </div>
                        <div>
                            <p className="section-title" style={{ margin: 0 }}>Front Desk</p>
                            <h2 style={{ margin: 0 }}>{sim?.title ?? "…"}</h2>
                        </div>
                    </div>
                    <style>{`
                        @keyframes sim-role-land {
                            0%   { transform: translateX(42vw) translateY(38vh) scale(2.2); opacity: 1; }
                            68%  { transform: translateX(0)    translateY(0)    scale(1);   opacity: 1; }
                            78%  { opacity: 0.15; }
                            100% { transform: scale(1); opacity: 1; }
                        }
                    `}</style>
                    <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: "0.75rem" }}>
                        {!isEnded && (
                            <button type="button" className="primary-button"
                                style={{ padding: "0.45rem 1.1rem", fontSize: "0.875rem" }}
                                onClick={() => { setShowLookup(true); setLookupDetail(null); setLookupQuery(""); }}>
                                Patient Lookup
                            </button>
                        )}
                        {isEnded && (
                            <span style={{ background: "#f1f5f9", color: "#64748b",
                                padding: "0.4rem 0.9rem", borderRadius: "6px", fontWeight: 600, fontSize: "0.875rem" }}>
                                Simulation ended — read only
                            </span>
                        )}
                    </div>
                </div>

                {error && <p className="form-message form-message--error" role="alert">{error}</p>}

                <div style={{ display: "grid", gridTemplateColumns: selectedEnc ? "1fr 320px" : "1fr", gap: "1.25rem" }}>

                    {/* ── Left column ── */}
                    <div>
                        {/* Expected patients — reference only, check-in via Patient Lookup button */}
                        <section className="course-detail-section" style={{ marginBottom: "1.25rem" }}>
                            <div style={{ padding: "0.75rem 1.25rem", borderBottom: "1px solid var(--border)" }}>
                                <h4 style={{ margin: 0 }}>Expected patients ({expected.length})</h4>
                                <p style={{ margin: "0.25rem 0 0", fontSize: "0.8rem", color: "var(--text-muted)" }}>
                                    Use Patient Lookup to verify and check in patients.
                                </p>
                            </div>
                            {expected.length === 0 ? (
                                <p style={{ padding: "1.25rem", color: "var(--text-muted)", margin: 0, fontSize: "0.875rem" }}>
                                    No more expected patients.
                                </p>
                            ) : (
                                expected.map(enc => (
                                    <div key={enc.id} style={{
                                        display: "grid", gridTemplateColumns: "60px 1fr",
                                        gap: "0.75rem", padding: "0.9rem 1.25rem",
                                        borderBottom: "1px solid var(--border)",
                                        borderLeft: "3px solid transparent",
                                    }}>
                                        <span style={{ fontWeight: 700, color: "#2563eb", fontSize: "1rem", paddingTop: "2px" }}>
                                            {formatTime(enc.scheduled_time)}
                                        </span>
                                        <span>
                                            <strong style={{ display: "block" }}>{patientName(enc)}</strong>
                                            <span style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
                                                {enc.patient_templates?.age && `${enc.patient_templates.age}y `}
                                                {enc.patient_templates?.sex && `${enc.patient_templates.sex} · `}
                                                {enc.patient_templates?.chief_complaint}
                                            </span>
                                        </span>
                                    </div>
                                ))
                            )}
                        </section>

                        {/* Checked-in log */}
                        <section className="course-detail-section">
                            <div style={{ padding: "0.75rem 1.25rem", borderBottom: "1px solid var(--border)" }}>
                                <h4 style={{ margin: 0 }}>Checked-in log ({checkedIn.length})</h4>
                            </div>
                            {checkedIn.length === 0 ? (
                                <p style={{ padding: "1.25rem", color: "var(--text-muted)", margin: 0, fontSize: "0.875rem" }}>
                                    No patients checked in yet.
                                </p>
                            ) : (
                                <>
                                    <div style={{
                                        display: "grid", gridTemplateColumns: "1fr 100px 100px",
                                        padding: "0.5rem 1.25rem", background: "#f8fafc",
                                        fontSize: "0.72rem", fontWeight: 600, textTransform: "uppercase",
                                        letterSpacing: "0.04em", color: "var(--text-muted)",
                                        borderBottom: "1px solid var(--border)"
                                    }}>
                                        <span>Patient</span>
                                        <span>Checked in</span>
                                        <span>Room</span>
                                    </div>
                                    {checkedIn.map(enc => {
                                        const canDischarge = enc.status === "med_complete";
                                        const isDischarged = enc.status === "discharged";
                                        const isSelected = selected === enc.id;
                                        const assignment = roomAssignments.find(a => a.encounter_id === enc.id);
                                        const assignedRoom = assignment ? simulationRooms.find(
                                            room => room.id === assignment.simulation_room_id
                                        ) : null;
                                        return (
                                            <div key={enc.id}
                                                onClick={() => !isEnded && (enc.status === "checked_in" || canDischarge) && setSelected(isSelected ? null : enc.id)}
                                                style={{
                                                    display: "grid",
                                                    gridTemplateColumns: "1fr 100px 110px",
                                                    padding: "0.75rem 1.25rem",
                                                    borderBottom: "1px solid var(--border)",
                                                    alignItems: "center", fontSize: "0.875rem",
                                                    background: isSelected ? "#eff6ff" : canDischarge ? "#f0fdf4" : "#fff",
                                                    borderLeft: isSelected ? "3px solid #2563eb" : canDischarge ? "3px solid #15803d" : "3px solid transparent",
                                                    cursor: (enc.status === "checked_in" || canDischarge) && !isEnded ? "pointer" : "default",
                                                }}>
                                                <span>
                                                    <strong>{patientName(enc)}</strong>
                                                    <span style={{
                                                        marginLeft: "0.5rem", fontSize: "0.72rem", fontWeight: 600,
                                                        color: isDischarged ? "#64748b" : canDischarge ? "#15803d" : "var(--text-muted)"
                                                    }}>
                                                        {isDischarged ? "Discharged" : canDischarge ? "Ready for discharge" : enc.status.replace(/_/g, " ")}
                                                    </span>
                                                </span>
                                                <span style={{ color: "var(--text-muted)" }}>
                                                    {formatCheckedInTime(enc.checked_in_at)}
                                                </span>
                                                <span style={{
                                                    color: assignedRoom ? "#15803d":"var(--text-muted)",
                                                    fontSize: "0.8rem",
                                                    fontWeight: assignedRoom ? 600 : 400,
                                                }}>
                                                    {assignedRoom ? `Room ${assignedRoom.room_number}` : "—"}
                                                </span>
                                            </div>
                                        );
                                    })}
                                </>
                            )}
                        </section>
                    </div>

                    {/* ── Room / discharge panel (checked-in patients only) ── */}
                    {selectedEnc && (
                        <aside style={{
                            background: "#fff", border: "1px solid var(--border)",
                            borderRadius: "12px", padding: "1.25rem", alignSelf: "start"
                        }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem" }}>
                                <h4 style={{ margin: 0 }}>
                                    {selectedEnc.status === "med_complete" ? "Discharge" : "Room Assignment"}
                                </h4>
                                <button type="button" onClick={() => setSelected(null)}
                                    style={{ background: "none", border: "none", cursor: "pointer", fontSize: "1.1rem", color: "var(--text-muted)" }}>✕</button>
                            </div>

                            <p style={{ margin: "0 0 0.25rem", fontWeight: 700, fontSize: "1rem" }}>{patientName(selectedEnc)}</p>
                            <p style={{ margin: "0 0 0.75rem", fontSize: "0.875rem", color: "var(--text-muted)" }}>
                                {selectedEnc.patient_templates?.age && `Age ${selectedEnc.patient_templates.age} · `}
                                {selectedEnc.patient_templates?.sex}
                            </p>
                            {/* Insurance badge */}
                            {(() => {
                                const plan = INSURANCE_PLANS.find(p => p.id === selectedEnc.insurance_plan_id);
                                return plan ? (
                                    <div style={{ background: plan.bg, border: `1px solid ${plan.color}44`, borderRadius: "8px", padding: "0.5rem 0.75rem", marginBottom: "1rem", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                                        <span style={{ fontSize: "0.8rem", fontWeight: 600, color: plan.color }}>{plan.name}</span>
                                        <span style={{ fontSize: "0.68rem", fontWeight: 700, background: plan.color, color: "#fff", padding: "0.1rem 0.4rem", borderRadius: "999px" }}>{plan.type}</span>
                                    </div>
                                ) : (
                                    <div style={{ background: "#fef9c3", border: "1px solid #fde68a", borderRadius: "8px", padding: "0.5rem 0.75rem", marginBottom: "1rem", fontSize: "0.8rem", color: "#854d0e" }}>
                                        No insurance on file
                                    </div>
                                );
                            })()}

                            {selectedEnc.status === "med_complete" ? (
                                <>
                                    <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem", marginBottom: "1.25rem", fontSize: "0.875rem" }}>
                                        <div style={{ display: "flex", justifyContent: "space-between" }}>
                                            <span style={{ color: "var(--text-muted)" }}>Checked in</span>
                                            <span>{formatCheckedInTime(selectedEnc.checked_in_at)}</span>
                                        </div>
                                        {selectedEnc.med_completed_at && (
                                            <div style={{ display: "flex", justifyContent: "space-between" }}>
                                                <span style={{ color: "var(--text-muted)" }}>Seen by provider</span>
                                                <span>{formatCheckedInTime(selectedEnc.med_completed_at)}</span>
                                            </div>
                                        )}
                                    </div>
                                    <div style={{ background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: "8px", padding: "0.75rem 1rem", marginBottom: "1.25rem", fontSize: "0.875rem", color: "#15803d", fontWeight: 500 }}>
                                        Provider has completed the visit. Patient is ready to be discharged.
                                    </div>
                                    <button type="button" className="primary-button" style={{ width: "100%" }}
                                        onClick={() => { setShowDischarge(true); setFollowUp(""); }} disabled={isEnded}>
                                        Discharge patient
                                    </button>
                                </>
                            ) : (
                                <RoomsSlot
                                    encounterId={selectedEnc.id}
                                    simulationId={simId}
                                    round={sim?.current_round}
                                    encounterStatus={selectedEnc.status}
                                    isEnded={isEnded}
                                />
                            )}
                        </aside>
                    )}
                </div>
            </main>

            {/* ── Discharge + follow-up modal ── */}
            {showDischarge && selectedEnc && (
                <div style={{ position: "fixed", inset: 0, zIndex: 1100,
                    background: "rgba(0,0,0,0.45)", display: "flex",
                    alignItems: "center", justifyContent: "center" }}
                    onClick={() => setShowDischarge(false)}>
                    <div style={{ background: "#fff", borderRadius: "14px", width: "min(520px, 92vw)",
                        maxHeight: "88vh", display: "flex", flexDirection: "column",
                        boxShadow: "0 12px 40px rgba(0,0,0,0.2)", overflow: "hidden" }}
                        onClick={e => e.stopPropagation()}>

                        <div style={{ padding: "1.25rem 1.5rem", borderBottom: "1px solid var(--border)",
                            display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                            <div>
                                <h3 style={{ margin: 0, fontSize: "1.1rem" }}>Discharge — {patientName(selectedEnc)}</h3>
                                <p style={{ margin: "0.2rem 0 0", fontSize: "0.8rem", color: "var(--text-muted)" }}>
                                    Complete follow-up check before confirming
                                </p>
                            </div>
                            <button type="button" onClick={() => setShowDischarge(false)}
                                style={{ background: "none", border: "none", cursor: "pointer",
                                    fontSize: "1.2rem", color: "var(--text-muted)", padding: "0.1rem 0.3rem" }}>✕</button>
                        </div>

                        <div style={{ padding: "1.25rem 1.5rem", display: "flex", flexDirection: "column", gap: "1.1rem", overflowY: "auto", flex: 1 }}>
                            <div>
                            <p style={{ margin: "0 0 0.4rem", fontSize: "0.8rem", fontWeight: 600,
                                textTransform: "uppercase", letterSpacing: "0.04em", color: "var(--text-muted)" }}>
                                Follow-up instructions
                            </p>
                            <textarea
                                className="form-input"
                                rows={4}
                                placeholder="e.g. Schedule follow-up in 2 weeks, return to ED if symptoms worsen…"
                                value={followUp}
                                onChange={e => setFollowUp(e.target.value)}
                                style={{ resize: "vertical" }}
                                autoFocus
                            />
                            <p style={{ margin: "0.75rem 0 0", fontSize: "0.78rem", color: "var(--text-muted)" }}>
                                Leave blank if no follow-up is needed.
                            </p>
                            </div>
                        </div>

                        <div style={{ padding: "1rem 1.5rem", borderTop: "1px solid var(--border)",
                            display: "flex", gap: "0.75rem", justifyContent: "flex-end" }}>
                            <button type="button"
                                style={{ background: "none", border: "1px solid var(--border)", borderRadius: "8px",
                                    padding: "0.45rem 1rem", fontSize: "0.875rem", cursor: "pointer", color: "var(--text)" }}
                                onClick={() => setShowDischarge(false)}>
                                Cancel
                            </button>
                            <button type="button" className="primary-button"
                                style={{ padding: "0.45rem 1.1rem", fontSize: "0.875rem" }}
                                disabled={discharging}
                                onClick={handleDischarge}>
                                {discharging ? "Discharging…" : "Confirm discharge →"}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ── Patient Lookup modal ── */}
            {showLookup && (() => {
                const q = lookupQuery.trim().toLowerCase();
                const results = q.length < 2 ? [] : encounters.filter(enc => {
                    const t = enc.patient_templates;
                    const name = `${t?.first_name ?? ""} ${t?.last_name ?? ""}`.toLowerCase();
                    const pid = enc.id.slice(0, 8).toUpperCase().toLowerCase();
                    return name.includes(q) || pid.includes(q);
                });

                function Section({ label, children }) {
                    return (
                        <div style={{ marginBottom: "1rem" }}>
                            <p style={{ margin: "0 0 0.3rem", fontSize: "0.72rem", fontWeight: 700,
                                textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-muted)" }}>
                                {label}
                            </p>
                            {children}
                        </div>
                    );
                }

                const detail = lookupDetail;
                const t = detail?.patient_templates;
                const cb = t?.clinical_baseline ?? {};
                const dob = t?.date_of_birth
                    ? new Date(t.date_of_birth + "T00:00:00").toLocaleDateString([], { month: "2-digit", day: "2-digit", year: "numeric" })
                    : "—";
                const patientId = detail ? detail.id.slice(0, 8).toUpperCase() : "";

                return (
                    <div style={{ position: "fixed", inset: 0, zIndex: 1100,
                        background: "rgba(0,0,0,0.45)", display: "flex",
                        alignItems: "center", justifyContent: "center" }}
                        onClick={() => { setShowLookup(false); setLookupDetail(null); setLookupQuery(""); }}>
                        <div style={{ background: "#fff", borderRadius: "14px", width: "min(520px, 92vw)",
                            maxHeight: "85vh", display: "flex", flexDirection: "column",
                            boxShadow: "0 12px 40px rgba(0,0,0,0.2)" }}
                            onClick={e => e.stopPropagation()}>

                            {/* Header */}
                            <div style={{ padding: "1.25rem 1.5rem", borderBottom: "1px solid var(--border)",
                                display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                                <div>
                                    <h3 style={{ margin: 0, fontSize: "1.1rem" }}>
                                        {detail ? `${t?.first_name} ${t?.last_name}` : "Patient Lookup"}
                                    </h3>
                                    <p style={{ margin: "0.2rem 0 0", fontSize: "0.8rem", color: "var(--text-muted)" }}>
                                        {detail ? "Verify patient information before check-in" : "Search by name or patient ID"}
                                    </p>
                                </div>
                                <button type="button"
                                    onClick={() => { setShowLookup(false); setLookupDetail(null); setLookupQuery(""); }}
                                    style={{ background: "none", border: "none", cursor: "pointer",
                                        fontSize: "1.2rem", color: "var(--text-muted)", padding: "0.1rem 0.3rem" }}>✕</button>
                            </div>

                            {/* Body */}
                            <div style={{ padding: "1.25rem 1.5rem", overflowY: "auto", flex: 1 }}>
                                {!detail ? (
                                    /* ── Search view ── */
                                    <>
                                        <input
                                            className="form-input"
                                            type="text"
                                            placeholder="Name or patient ID…"
                                            value={lookupQuery}
                                            onChange={e => setLookupQuery(e.target.value)}
                                            autoFocus
                                            style={{ marginBottom: "1rem" }}
                                        />
                                        {results.length === 0 ? (
                                            <p style={{ color: "var(--text-muted)", fontSize: "0.875rem", textAlign: "center", padding: "1rem 0" }}>
                                                {q ? "No patients found." : "Start typing to search."}
                                            </p>
                                        ) : (
                                            results.map(enc => {
                                                const et = enc.patient_templates;
                                                const encPid = enc.id.slice(0, 8).toUpperCase();
                                                const statusColors = {
                                                    expected: { bg: "#eff6ff", color: "#1d4ed8" },
                                                    checked_in: { bg: "#f0fdf4", color: "#15803d" },
                                                    in_progress: { bg: "#f0fdf4", color: "#15803d" },
                                                    med_complete: { bg: "#f0fdf4", color: "#15803d" },
                                                    discharged: { bg: "#f8fafc", color: "#64748b" },
                                                };
                                                const sc = statusColors[enc.status] ?? { bg: "#f8fafc", color: "#64748b" };
                                                return (
                                                    <button key={enc.id} type="button"
                                                        onClick={() => setLookupDetail(enc)}
                                                        style={{ width: "100%", textAlign: "left", background: "#f8fafc",
                                                            border: "1px solid var(--border)", borderRadius: "10px",
                                                            padding: "0.75rem 1rem", marginBottom: "0.5rem",
                                                            cursor: "pointer", display: "flex", justifyContent: "space-between",
                                                            alignItems: "center", gap: "0.75rem" }}>
                                                        <div>
                                                            <strong style={{ display: "block", fontSize: "0.9rem" }}>
                                                                {et?.first_name} {et?.last_name}
                                                            </strong>
                                                            <span style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
                                                                ID: {encPid} · {et?.age && `${et.age}y `}{et?.sex}
                                                            </span>
                                                        </div>
                                                    </button>
                                                );
                                            })
                                        )}
                                    </>
                                ) : (
                                    /* ── Detail view ── */
                                    <>
                                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.6rem", marginBottom: "1.25rem" }}>
                                            {[
                                                ["Patient ID", patientId],
                                                ["Date of Birth", dob],
                                                ["Age", t?.age ? `${t.age} years` : "—"],
                                                ["Sex", t?.sex ?? "—"],
                                                ["Phone", t?.phone_number ?? "—"],
                                                ["Email", t?.email ?? "—"],
                                            ].map(([label, value]) => (
                                                <div key={label} style={{ background: "#f8fafc", borderRadius: "8px", padding: "0.6rem 0.85rem" }}>
                                                    <div style={{ fontSize: "0.7rem", fontWeight: 600, textTransform: "uppercase",
                                                        letterSpacing: "0.04em", color: "var(--text-muted)", marginBottom: "0.2rem" }}>
                                                        {label}
                                                    </div>
                                                    <div style={{ fontWeight: 600, fontSize: "0.875rem", wordBreak: "break-all" }}>{value}</div>
                                                </div>
                                            ))}
                                            {t?.address && (
                                                <div style={{ gridColumn: "1 / -1", background: "#f8fafc", borderRadius: "8px", padding: "0.6rem 0.85rem" }}>
                                                    <div style={{ fontSize: "0.7rem", fontWeight: 600, textTransform: "uppercase",
                                                        letterSpacing: "0.04em", color: "var(--text-muted)", marginBottom: "0.2rem" }}>
                                                        Address
                                                    </div>
                                                    <div style={{ fontWeight: 600, fontSize: "0.875rem" }}>{t.address}</div>
                                                </div>
                                            )}
                                            {(t?.emergency_contact_name || t?.emergency_contact_phone) && (
                                                <div style={{ gridColumn: "1 / -1", background: "#fff7ed", border: "1px solid #fed7aa", borderRadius: "8px", padding: "0.6rem 0.85rem" }}>
                                                    <div style={{ fontSize: "0.7rem", fontWeight: 600, textTransform: "uppercase",
                                                        letterSpacing: "0.04em", color: "#c2410c", marginBottom: "0.2rem" }}>
                                                        Emergency Contact
                                                    </div>
                                                    <div style={{ fontWeight: 600, fontSize: "0.875rem" }}>
                                                        {t.emergency_contact_name ?? "—"}
                                                        {t.emergency_contact_phone && <span style={{ fontWeight: 400, color: "var(--text-muted)", marginLeft: "0.5rem" }}>{t.emergency_contact_phone}</span>}
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                        {t?.chief_complaint && (
                                            <div style={{ background: "#eff6ff", border: "1px solid #bfdbfe", borderRadius: "8px",
                                                padding: "0.6rem 0.85rem", marginBottom: "1.25rem" }}>
                                                <div style={{ fontSize: "0.7rem", fontWeight: 600, textTransform: "uppercase",
                                                    letterSpacing: "0.04em", color: "#1d4ed8", marginBottom: "0.2rem" }}>
                                                    Chief Complaint
                                                </div>
                                                <div style={{ fontSize: "0.875rem" }}>{t.chief_complaint}</div>
                                            </div>
                                        )}

                                        {cb.allergies?.length > 0 && (
                                            <Section label="Allergies">
                                                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
                                                    {cb.allergies.map(a => (
                                                        <span key={a} style={{ background: "#fef2f2", color: "#b91c1c",
                                                            border: "1px solid #fecaca", borderRadius: "999px",
                                                            padding: "0.2rem 0.65rem", fontSize: "0.78rem", fontWeight: 600 }}>
                                                            {a}
                                                        </span>
                                                    ))}
                                                </div>
                                            </Section>
                                        )}

                                        {cb.medical_history?.length > 0 && (
                                            <Section label="Medical History">
                                                <ul style={{ margin: 0, paddingLeft: "1.1rem", fontSize: "0.85rem", color: "var(--text)" }}>
                                                    {cb.medical_history.map(h => <li key={h}>{h}</li>)}
                                                </ul>
                                            </Section>
                                        )}

                                        {cb.medications?.length > 0 && (
                                            <Section label="Current Medications">
                                                <div style={{ display: "flex", flexDirection: "column", gap: "0.3rem" }}>
                                                    {cb.medications.map((m, i) => (
                                                        <div key={i} style={{ fontSize: "0.82rem", background: "#f8fafc",
                                                            borderRadius: "6px", padding: "0.4rem 0.7rem" }}>
                                                            <strong>{m.name}</strong>
                                                            {m.dose && ` — ${m.dose}`}
                                                            {m.route && <span style={{ color: "var(--text-muted)" }}> {m.route}</span>}
                                                        </div>
                                                    ))}
                                                </div>
                                            </Section>
                                        )}

                                        {cb.surgical_history?.length > 0 && (
                                            <Section label="Surgical History">
                                                <ul style={{ margin: 0, paddingLeft: "1.1rem", fontSize: "0.85rem", color: "var(--text)" }}>
                                                    {cb.surgical_history.map(h => <li key={h}>{h}</li>)}
                                                </ul>
                                            </Section>
                                        )}

                                        {/* Insurance Verification */}
                                        <div style={{ borderTop: "1px solid var(--border)", paddingTop: "1rem", marginTop: "0.5rem" }}>
                                            <Section label="Insurance Verification">
                                                <select
                                                    className="form-input"
                                                    value={detail.insurance_plan_id ?? ""}
                                                    disabled={insuranceSaving || detail.status !== "expected"}
                                                    onChange={e => {
                                                        const val = e.target.value;
                                                        setLookupDetail(prev => ({ ...prev, insurance_plan_id: val || null }));
                                                        handleInsuranceChange(detail.id, val);
                                                    }}
                                                    style={{ marginBottom: "0.5rem" }}
                                                >
                                                    <option value="">— Select insurance plan —</option>
                                                    {INSURANCE_PLANS.map(p => (
                                                        <option key={p.id} value={p.id}>{p.name} ({p.type})</option>
                                                    ))}
                                                </select>
                                            </Section>
                                        </div>

                                        {/* Room assignment */}
                                        <div style={{ borderTop: "1px solid var(--border)", paddingTop: "1rem", marginTop: "0.5rem" }}>
                                            <Section label="Room Assignment">
                                                <RoomsSlot
                                                    encounterId={detail.id}
                                                    simulationId={simId}
                                                    round={sim?.current_round}
                                                    encounterStatus={detail.status}
                                                    isEnded={isEnded}
                                                />
                                            </Section>
                                        </div>
                                    </>
                                )}
                            </div>

                            {/* Footer */}
                            <div style={{ padding: "1rem 1.5rem", borderTop: "1px solid var(--border)",
                                display: "flex", gap: "0.75rem", justifyContent: "flex-end" }}>
                                {detail ? (
                                    <>
                                        <button type="button"
                                            style={{ background: "none", border: "1px solid var(--border)", borderRadius: "8px",
                                                padding: "0.45rem 1rem", fontSize: "0.875rem", cursor: "pointer", color: "var(--text)" }}
                                            onClick={() => setLookupDetail(null)}>
                                            ← Back to search
                                        </button>
                                        {!isEnded && (
                                            <button type="button" className="primary-button"
                                                style={{ padding: "0.45rem 1.1rem", fontSize: "0.875rem" }}
                                                disabled={checkingIn}
                                                onClick={() => handleCheckInFromLookup(detail.id)}>
                                                {checkingIn ? "Checking in…" : "Check in this patient →"}
                                            </button>
                                        )}
                                    </>
                                ) : (
                                    <button type="button"
                                        style={{ background: "none", border: "1px solid var(--border)", borderRadius: "8px",
                                            padding: "0.45rem 1rem", fontSize: "0.875rem", cursor: "pointer", color: "var(--text)" }}
                                        onClick={() => { setShowLookup(false); setLookupQuery(""); }}>
                                        Close
                                    </button>
                                )}
                            </div>
                        </div>
                    </div>
                );
            })()}
        </div>
    );
}
