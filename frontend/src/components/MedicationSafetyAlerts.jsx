import { useEffect, useState } from "react";
import { checkMedicationInteractions, medicationSafetyAvailable } from "../services/medicationSafetyService.js";
import "./MedicationSafetyAlerts.css";

const TYPE_LABELS = {
    drug_interaction: "Drug interaction",
    allergy: "Allergy conflict",
    duplicate_therapy: "Duplicate therapy",
    dosage: "Dosage",
};
const SEVERITIES = ["contraindicated", "major", "moderate", "minor"];

// Runs the backend safety check whenever the medications, the one being added, or the allergies change.
// Returns { status: "off" | "idle" | "checking" | "done" | "error", alerts }.
export function useMedicationSafety({ medications, candidate = null, allergies }) {
    const [state, setState] = useState({ status: medicationSafetyAvailable ? "idle" : "off", alerts: [] });
    const key = JSON.stringify([medications ?? [], candidate, allergies ?? []]);

    useEffect(() => {
        if (!medicationSafetyAvailable) return undefined;
        const hasMeds = (Array.isArray(medications) && medications.length > 0) || candidate;
        if (!hasMeds) { setState({ status: "idle", alerts: [] }); return undefined; }

        let cancelled = false;
        // Wait for a pause in typing (the dose field) before asking the backend.
        const timer = setTimeout(async () => {
            setState((current) => ({ ...current, status: "checking" }));
            try {
                const result = await checkMedicationInteractions({ medications, candidate, allergies });
                if (!cancelled) setState({ status: "done", alerts: Array.isArray(result?.alerts) ? result.alerts : [] });
            } catch (err) {
                console.warn("Medication safety check failed:", err.message);
                if (!cancelled) setState({ status: "error", alerts: [] });
            }
        }, 450);
        return () => { cancelled = true; clearTimeout(timer); };
        // `key` covers medications, candidate and allergies by value.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);

    return state;
}

// Advice only: shown to staff and students alike, and never blocks saving.
export default function MedicationSafetyAlerts({ status, alerts, emptyText = null }) {
    if (status === "off" || status === "idle") return null;
    const sorted = [...alerts].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));

    return (
        <div className="med-safety" aria-live="polite">
            {status === "checking" && !alerts.length && <p className="med-safety-note">Checking interactions and safety rules…</p>}
            {status === "error" && <p className="med-safety-note">The medication safety check is unavailable right now.</p>}
            {status === "done" && !sorted.length && emptyText && <p className="med-safety-note">{emptyText}</p>}
            {sorted.length > 0 && (
                <ul className="med-safety-list" aria-label="Medication safety alerts">
                    {sorted.map((alert, index) => {
                        const severity = SEVERITIES.includes(alert.severity) ? alert.severity : "moderate";
                        return (
                            <li key={alert.id ?? index} className={`med-safety-alert med-safety-${severity}`}>
                                <div className="med-safety-meta">
                                    <span className="med-safety-badge">{severity}</span>
                                    <span className="med-safety-type">{TYPE_LABELS[alert.type] ?? alert.type}</span>
                                    {alert.drugs?.length > 0 && <span className="med-safety-drugs">{alert.drugs.join(" + ")}</span>}
                                </div>
                                <p className="med-safety-title">{alert.title}</p>
                                {alert.description && <p className="med-safety-text">{alert.description}</p>}
                                {alert.recommendation && <p className="med-safety-text"><strong>Recommendation:</strong> {alert.recommendation}</p>}
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
}
