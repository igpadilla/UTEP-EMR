import { useEffect, useState } from "react";
import { supabase } from "../supabase.js";
import { getReferrals, getReferralDisciplines, createReferral, updateReferralStatus } from "../services/referralService.js";
import "./ReferralManager.css";

// Background, Assessment and Recommendation (the Situation is the reason field).
const SBAR_FIELDS = [
    { key: "background", label: "Background", placeholder: "Relevant history and diagnoses" },
    { key: "assessment", label: "Assessment", placeholder: "Your findings that support this referral" },
    { key: "recommendation", label: "Recommendation", placeholder: "What you are asking for: evaluate only, evaluate and treat, or a specific question" },
];
const EMPTY_SBAR = { background: "", assessment: "", recommendation: "" };
// The receiver's response when completing a referral.
const RESPONSE_FIELDS = [
    { key: "findings", label: "Findings", placeholder: "What you found" },
    { key: "recommendations", label: "Recommendations", placeholder: "Your recommendations for the referring team" },
    { key: "followUp", label: "Follow-up plan", placeholder: "e.g. none, follow up in 2 weeks, discharged from service" },
];
const EMPTY_RESPONSE = { findings: "", recommendations: "", followUp: "", cancelReason: "" };

// Used only if the clinical roles cannot be loaded.
const DISCIPLINES = [
    "Physical Therapy",
    "Pharmacy",
    "Occupational Therapy",
    "Speech-Language Pathology",
    "Nursing",
    "Social Work",
    "Psychiatry",
];

export default function ReferralManager({ patientId, caseId, readOnly = false }) {
    const [referrals, setReferrals] = useState([]);
    const [showForm, setShowForm] = useState(false);
    const [discipline, setDiscipline] = useState(DISCIPLINES[0]);
    const [priority, setPriority] = useState("routine");
    const [reason, setReason] = useState("");
    const [sbar, setSbar] = useState(EMPTY_SBAR);   // reason holds the Situation
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [currentUser, setCurrentUser] = useState(null);
    const [actionModal, setActionModal] = useState(null);
    const [response, setResponse] = useState(EMPTY_RESPONSE);
    const [disciplines, setDisciplines] = useState(DISCIPLINES);
    const [loadError, setLoadError] = useState("");
    const [busyId, setBusyId] = useState(null);

    useEffect(() => {
        loadReferrals();
    }, [patientId, caseId]);

    useEffect(() => {
        getReferralDisciplines().then((names) => {
            if (!names.length) return;
            setDisciplines(names);
            setDiscipline((current) => names.includes(current) ? current : names[0]);
        }).catch((err) => console.error("Failed to load specialties:", err));
    }, []);

    async function loadReferrals() {
        try {
            const data = await getReferrals({ patientId, caseId });
            setReferrals(data || []);
            setLoadError("");
        } catch (err) {
            console.error("Failed to load referrals:", err);
            setLoadError("Could not load referrals. Refresh the chart to try again.");
        }

        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
            const { data: profile } = await supabase
                .from("profiles")
                .select("account_type")
                .eq("user_id", user.id)
                .single();
            setCurrentUser({ id: user.id, accountType: profile?.account_type });
        }
    }

    async function handleSubmit(e) {
        e.preventDefault();
        setError("");
        setLoading(true);
        try {
            await createReferral({
                patientId,
                caseId,
                targetDiscipline: discipline,
                priority,
                reason,
                ...sbar,
            });
            setReason("");
            setSbar(EMPTY_SBAR);
            setShowForm(false);
            await loadReferrals();
        } catch (err) {
            console.error("Failed to create referral:", err);
            setError(err.message || "Failed to create referral.");
        } finally {
            setLoading(false);
        }
    }

    // Returns true when saved, so the confirm box can stay open after a failure.
    async function handleStatus(id, newStatus, details = {}) {
        if (busyId) return false;
        setError("");
        setBusyId(id);
        try {
            await updateReferralStatus(id, newStatus, details);
            await loadReferrals();
            return true;
        } catch (err) {
            console.error("Failed to update referral:", err);
            setError(err.message || "Failed to update referral.");
            return false;
        } finally {
            setBusyId(null);
        }
    }

    return (
        <div className="referral-container">
            <div className="referral-header">
                <h3>Specialty Referrals</h3>
                {!readOnly && (
                    <button type="button" className="secondary-action-button" onClick={() => { setShowForm(!showForm); setError(""); }}>
                        {showForm ? "Cancel" : "+ New Referral"}
                    </button>
                )}
            </div>

            {error && <p className="referral-error" role="alert">{error}</p>}

            {showForm && (
                <form className="referral-form" onSubmit={handleSubmit}>
                    <label>
                        Specialty
                        <select value={discipline} onChange={(e) => setDiscipline(e.target.value)}>
                            {disciplines.map((d) => (
                                <option key={d} value={d}>{d}</option>
                            ))}
                        </select>
                    </label>

                    <label>
                        Priority
                        <select value={priority} onChange={(e) => setPriority(e.target.value)}>
                            <option value="routine">Routine</option>
                            <option value="urgent">Urgent</option>
                            <option value="stat">Stat</option>
                        </select>
                    </label>

                    <label>
                        Situation
                        <input
                            type="text"
                            placeholder="Why are you referring now? What is the clinical question?"
                            value={reason}
                            onChange={(e) => setReason(e.target.value)}
                            required
                        />
                    </label>

                    {SBAR_FIELDS.map(({ key, label, placeholder }) => <label key={key}>
                        {label}
                        <textarea
                            placeholder={placeholder}
                            value={sbar[key]}
                            onChange={(e) => setSbar({ ...sbar, [key]: e.target.value })}
                            rows={2}
                            required
                        />
                    </label>)}

                    <button type="submit" className="primary-action-button" disabled={loading}>
                        {loading ? "Submitting..." : "Submit Referral"}
                    </button>
                </form>
            )}

            {loadError ? (
                <p className="referral-error" role="alert">{loadError}</p>
            ) : referrals.length === 0 ? (
                <p className="referral-empty">No referrals recorded.</p>
            ) : (
                referrals.map((r) => {
                    const isStaff = currentUser?.accountType === "instructor" || currentUser?.accountType === "admin";
                    const isAuthor = r.referring_user_id === currentUser?.id;
                    const canAcceptOrComplete = isStaff || !isAuthor;

                    return (
                        <div key={r.id} className="referral-card">
                            <div className="referral-card-header">
                                <strong className={`referral-priority-${r.priority || "routine"}`}>{r.target_discipline} ({(r.priority || "routine").toUpperCase()})</strong>
                                <span className="referral-status">{r.status}</span>
                            </div>
                            <p className="referral-meta">
                                Referred by {r.profiles ? `${r.profiles.first_name} ${r.profiles.last_name}` : "Clinical Provider"} · {new Date(r.created_at).toLocaleDateString()}
                                {r.accepted_at && ` · Accepted ${new Date(r.accepted_at).toLocaleDateString()}`}
                                {r.completed_at && ` · Completed ${new Date(r.completed_at).toLocaleDateString()}`}
                                {r.cancelled_at && ` · Cancelled ${new Date(r.cancelled_at).toLocaleDateString()}`}
                            </p>
                            {r.background || r.assessment || r.recommendation ? (
                                <dl className="referral-sbar">
                                    <div><dt>Situation</dt><dd>{r.reason}</dd></div>
                                    {SBAR_FIELDS.map(({ key, label }) => r[key] && <div key={key}><dt>{label}</dt><dd>{r[key]}</dd></div>)}
                                </dl>
                            ) : <p className="referral-reason">{r.reason}</p>}
                            {r.notes && <p className="referral-notes">{r.notes}</p>}
                            {r.status === "cancelled" && (r.cancel_reason || r.response_notes) ? (
                                <div className="referral-response">
                                    <strong>Cancellation reason:</strong> {r.cancel_reason || r.response_notes}
                                </div>
                            ) : (r.response_notes || r.response_recommendations || r.follow_up_plan) && (
                                <dl className="referral-response">
                                    {r.response_notes && <div><dt>Findings</dt><dd>{r.response_notes}</dd></div>}
                                    {r.response_recommendations && <div><dt>Recommendations</dt><dd>{r.response_recommendations}</dd></div>}
                                    {r.follow_up_plan && <div><dt>Follow-up plan</dt><dd>{r.follow_up_plan}</dd></div>}
                                </dl>
                            )}

                            {(!readOnly || isStaff) && (
                                actionModal?.id === r.id ? (
                                    <div className="referral-action-box">
                                        {actionModal.status === "completed" ? <>
                                            {RESPONSE_FIELDS.map(({ key, label, placeholder }) => <label key={key}>
                                                {label}
                                                <textarea placeholder={placeholder} value={response[key]} rows={2}
                                                    onChange={(e) => setResponse({ ...response, [key]: e.target.value })} />
                                            </label>)}
                                        </> : <label>
                                            Reason for cancelling
                                            <textarea placeholder="Reason for return or cancellation..." value={response.cancelReason} rows={2}
                                                onChange={(e) => setResponse({ ...response, cancelReason: e.target.value })} />
                                        </label>}
                                        <div className="referral-action-buttons">
                                            <button
                                                type="button"
                                                className="primary-action-button"
                                                disabled={Boolean(busyId)}
                                                onClick={async () => {
                                                    if (actionModal.status === "completed" && !response.findings.trim()) {
                                                        setError("Add your findings before completing the referral.");
                                                        return;
                                                    }
                                                    const trimmed = Object.fromEntries(Object.entries(response).map(([key, value]) => [key, value.trim()]));
                                                    if (await handleStatus(r.id, actionModal.status, trimmed)) {
                                                        setActionModal(null);
                                                        setResponse(EMPTY_RESPONSE);
                                                    }
                                                }}
                                            >
                                                {busyId === r.id ? "Saving…" : `Confirm ${actionModal.status === "completed" ? "Complete" : "Cancel"}`}
                                            </button>
                                            <button type="button" className="secondary-action-button" disabled={Boolean(busyId)} onClick={() => { setActionModal(null); setResponse(EMPTY_RESPONSE); }}>
                                                Back
                                            </button>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="referral-actions">
                                        {canAcceptOrComplete && (
                                            <>
                                                {r.status === "pending" && (
                                                    <button type="button" className="secondary-action-button" disabled={Boolean(busyId)} onClick={() => handleStatus(r.id, "accepted")}>
                                                        {busyId === r.id ? "Saving…" : "Accept"}
                                                    </button>
                                                )}
                                                {r.status === "accepted" && (
                                                    <button
                                                        type="button"
                                                        className="secondary-action-button"
                                                        disabled={Boolean(busyId)}
                                                        onClick={() => {
                                                            setActionModal({ id: r.id, status: "completed" });
                                                            setResponse(EMPTY_RESPONSE);
                                                        }}
                                                    >
                                                        Complete
                                                    </button>
                                                )}
                                            </>
                                        )}

                                        {(isStaff || isAuthor) && r.status !== "cancelled" && r.status !== "completed" && (
                                            <button
                                                type="button"
                                                className="secondary-action-button btn-cancel"
                                                disabled={Boolean(busyId)}
                                                onClick={() => {
                                                    setActionModal({ id: r.id, status: "cancelled" });
                                                    setResponse(EMPTY_RESPONSE);
                                                }}
                                            >
                                                Cancel
                                            </button>
                                        )}
                                    </div>
                                )
                            )}
                        </div>
                    );
                })
            )}
        </div>
    );
}