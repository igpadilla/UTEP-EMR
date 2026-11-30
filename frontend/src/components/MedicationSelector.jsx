import { useEffect, useState } from "react";
import medicines from "../data/medicines.json";
import { medicationName, medicationDetails } from "./medicationDisplay.js";
import { checkMedicationInteractions } from "../services/medicationSafetyService.js";

const FREQUENCIES = [1, 2, 3, 4];

const SEVERITY_STYLES = {
    contraindicated: {
        bg: "#fef2f2",
        border: "#ef4444",
        badgeBg: "#dc2626",
        badgeText: "#ffffff",
        title: "#991b1b",
    },
    major: {
        bg: "#fff7ed",
        border: "#f97316",
        badgeBg: "#ea580c",
        badgeText: "#ffffff",
        title: "#9a3412",
    },
    moderate: {
        bg: "#fefce8",
        border: "#eab308",
        badgeBg: "#ca8a04",
        badgeText: "#ffffff",
        title: "#854d0e",
    },
    minor: {
        bg: "#eff6ff",
        border: "#60a5fa",
        badgeBg: "#2563eb",
        badgeText: "#ffffff",
        title: "#1e40af",
    },
};

const ALERT_TYPE_LABELS = {
    drug_interaction: "Drug Interaction",
    allergy: "Allergy Conflict",
    duplicate_therapy: "Duplicate Therapy",
    dosage: "Dosage Alert",
};

export default function MedicationSelector({ value = [], onChange, allergies = [], patientId = null }) {
    // value: array of { medicine, dosage, frequency }
    const safeValue = Array.isArray(value) ? value : [];
    const safeAllergies = Array.isArray(allergies) ? allergies : [];

    const [selected, setSelected] = useState(null); // medicine object
    const [dosage, setDosage] = useState("");
    const [frequency, setFrequency] = useState(1);
    const [dosageError, setDosageError] = useState("");

    const [safetyResult, setSafetyResult] = useState(null);
    const [checkingSafety, setCheckingSafety] = useState(false);
    const [safetyError, setSafetyError] = useState("");

    const medsKey = JSON.stringify(safeValue);
    const allergiesKey = JSON.stringify(safeAllergies);

    useEffect(() => {
        const parsedDosage = parseFloat(dosage);
        const candidate = selected
            ? {
                  medicine: selected,
                  dosage: Number.isFinite(parsedDosage) ? parsedDosage : undefined,
                  frequency,
              }
            : null;

        if (safeValue.length === 0 && !candidate) {
            setSafetyResult(null);
            setSafetyError("");
            setCheckingSafety(false);
            return;
        }

        let cancelled = false;
        const timer = setTimeout(async () => {
            setCheckingSafety(true);
            setSafetyError("");
            try {
                const res = await checkMedicationInteractions({
                    medications: safeValue,
                    candidate,
                    allergies: safeAllergies,
                    patientId,
                });
                if (!cancelled) setSafetyResult(res);
            } catch (err) {
                if (!cancelled) {
                    setSafetyResult(null);
                    setSafetyError(err?.message || "Unable to reach medication safety service.");
                }
            } finally {
                if (!cancelled) setCheckingSafety(false);
            }
        }, 200);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [medsKey, allergiesKey, selected, dosage, frequency, patientId]);

    function handleSelect(med) {
        setSelected(med);
        setDosage("");
        setDosageError("");
    }

    function handleAdd() {
        if (!selected) return;

        const d = parseFloat(dosage);
        if (isNaN(d) || d < selected.min || d > selected.max) {
            setDosageError(`Dosage must be between ${selected.min}–${selected.max} ${selected.unit}.`);
            return;
        }

        onChange([...safeValue, { medicine: selected, dosage: d, frequency }]);
        setSelected(null);
        setDosage("");
        setFrequency(1);
        setDosageError("");
    }

    function handleRemove(index) {
        onChange(safeValue.filter((v, itemIndex) => itemIndex !== index));
    }

    const alerts = safetyResult?.alerts ?? [];

    return (
        <div>
            {/* Added medications */}
            {safeValue.length > 0 && (
                <div style={{ marginBottom: "0.75rem" }}>
                    {safeValue.map((entry, index) => (
                        <div key={index} style={tagStyle}>
                            <span>
                                <strong>{medicationName(entry)}</strong>
                                {medicationDetails(entry) && <> — {medicationDetails(entry)}</>}
                            </span>
                            <button
                                type="button"
                                onClick={() => handleRemove(index)}
                                aria-label={`Remove ${medicationName(entry)}`}
                                style={removeStyle}
                            >
                                ✕
                            </button>
                        </div>
                    ))}
                </div>
            )}

            <select
                value={selected?.id ?? ""}
                onChange={(e) => {
                    const med = medicines.find((m) => m.id === parseInt(e.target.value));
                    med ? handleSelect(med) : setSelected(null);
                    setDosageError("");
                }}
                style={{ width: "100%", padding: "0.4rem", boxSizing: "border-box" }}
            >
                <option value="">— Select a medication —</option>
                {medicines
                    .filter((m) => !safeValue.some((v) => v?.medicine?.id === m.id || medicationName(v).toLowerCase() === m.name.toLowerCase()))
                    .map((m) => (
                        <option key={m.id} value={m.id}>
                            #{m.id} — {m.name} ({m.min}–{m.max} {m.unit})
                        </option>
                    ))}
            </select>

            {/* Dosage + Frequency */}
            {selected && (
                <div style={{ marginTop: "0.5rem", display: "flex", gap: "0.5rem", alignItems: "flex-end", flexWrap: "wrap" }}>
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.2rem" }}>
                        <label style={{ fontSize: "0.8rem" }}>
                            Dosage ({selected.unit}) — {selected.min}–{selected.max}
                        </label>
                        <input
                            type="number"
                            value={dosage}
                            onChange={(e) => { setDosage(e.target.value); setDosageError(""); }}
                            min={selected.min}
                            max={selected.max}
                            step="any"
                            placeholder={`${selected.min}–${selected.max}`}
                            style={{ width: "120px", padding: "0.4rem" }}
                        />
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: "0.2rem" }}>
                        <label style={{ fontSize: "0.8rem" }}>Frequency (per day)</label>
                        <select
                            value={frequency}
                            onChange={(e) => setFrequency(parseInt(e.target.value))}
                            style={{ padding: "0.4rem" }}
                        >
                            {FREQUENCIES.map((f) => (
                                <option key={f} value={f}>{f}x / day</option>
                            ))}
                        </select>
                    </div>

                    <button type="button" onClick={handleAdd} style={{ padding: "0.4rem 0.9rem" }}>
                        Add
                    </button>
                </div>
            )}

            {dosageError && (
                <p style={{ color: "red", fontSize: "0.85rem", marginTop: "0.25rem" }}>{dosageError}</p>
            )}

            {/* Live Medication Safety & Interaction Alerts */}
            {checkingSafety && (
                <p style={{ fontSize: "0.8rem", color: "#64748b", marginTop: "0.6rem" }}>
                    Checking drug interactions and safety rules...
                </p>
            )}

            {!checkingSafety && safetyError && (
                <p style={{ fontSize: "0.8rem", color: "#94a3b8", marginTop: "0.6rem" }}>
                    Safety check unavailable: {safetyError}
                </p>
            )}

            {!checkingSafety && alerts.length > 0 && (
                <div style={{ marginTop: "0.75rem", display: "flex", flexDirection: "column", gap: "0.5rem" }} role="alert">
                    {alerts.map((alert) => {
                        const style = SEVERITY_STYLES[alert.severity] ?? SEVERITY_STYLES.moderate;
                        return (
                            <div
                                key={alert.id}
                                style={{
                                    background: style.bg,
                                    border: `1px solid ${style.border}`,
                                    borderLeft: `4px solid ${style.border}`,
                                    borderRadius: "6px",
                                    padding: "0.6rem 0.75rem",
                                    fontSize: "0.85rem",
                                }}
                            >
                                <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap", marginBottom: "0.25rem" }}>
                                    <span
                                        style={{
                                            background: style.badgeBg,
                                            color: style.badgeText,
                                            fontSize: "0.7rem",
                                            fontWeight: 700,
                                            textTransform: "uppercase",
                                            padding: "0.1rem 0.45rem",
                                            borderRadius: "4px",
                                            letterSpacing: "0.03em",
                                        }}
                                    >
                                        {alert.severity}
                                    </span>
                                    <span style={{ fontSize: "0.75rem", fontWeight: 600, color: "#475569" }}>
                                        {ALERT_TYPE_LABELS[alert.type] ?? alert.type}
                                    </span>
                                    {alert.drugs?.length > 0 && (
                                        <span style={{ fontSize: "0.75rem", color: "#64748b" }}>
                                            ({alert.drugs.join(" + ")})
                                        </span>
                                    )}
                                </div>
                                <div style={{ fontWeight: 600, color: style.title, marginBottom: "0.2rem" }}>
                                    {alert.title}
                                </div>
                                <div style={{ color: "#334155", marginBottom: "0.25rem" }}>
                                    {alert.description}
                                </div>
                                {alert.recommendation && (
                                    <div style={{ fontSize: "0.8rem", color: "#475569" }}>
                                        <strong>Recommendation:</strong> {alert.recommendation}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}

const tagStyle = {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: "0.4rem 0.6rem",
    marginBottom: "0.4rem",
    background: "#f0f6ff",
    border: "1px solid #c0d8f0",
    borderRadius: "6px",
    fontSize: "0.9rem",
};

const removeStyle = {
    background: "none",
    border: "none",
    cursor: "pointer",
    color: "#888",
    fontSize: "0.85rem",
    padding: "0 0.2rem",
};
