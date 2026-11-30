import { useEffect, useState } from "react";
import { getVitals } from "../../services/vitalsService.js";
import { getDiagnosticOrders } from "../../services/diagnosticsService.js";
import { getFlag, getBloodPressureFlag } from "../vitals/vitalRanges.js";
import { medicationName, medicationDetails } from "../medicationDisplay.js";
import { patientList } from "./patientChartForm.js";

const FLAG_LABELS = {
    low: "▼ L", high: "▲ H", critical: "◆ Critical",
    critical_low: "◆ Critical L", critical_high: "◆ Critical H", abnormal: "▲ Abnormal",
};

// The vitals shown from the latest set.
const VITAL_ROWS = [
    { label: "Blood pressure", unit: "mmHg",
        value: (set) => set.systolic_bp == null && set.diastolic_bp == null ? null : `${set.systolic_bp ?? "—"}/${set.diastolic_bp ?? "—"}`,
        flag: (set) => getBloodPressureFlag(set.systolic_bp, set.diastolic_bp) },
    { label: "Heart rate", unit: "bpm", field: "heart_rate" },
    { label: "Resp. rate", unit: "/min", field: "resp_rate" },
    { label: "Temperature", unit: "°F", field: "temperature_f" },
    { label: "SpO₂", unit: "%", field: "spo2" },
    { label: "Pain", unit: "/10", field: "pain_score" },
];


function Flag({ value }) {
    return value && FLAG_LABELS[value] ? <span className={`chart-summary-flag chart-summary-flag-${value}`}>{FLAG_LABELS[value]}</span> : null;
}


// One card per chart tab, with a button that opens that tab.
function SummaryCard({ title, tab, onOpenTab, children }) {
    return <article className="chart-card chart-summary-card">
        <div className="chart-summary-card-heading">
            <h3>{title}</h3>
            <button type="button" className="chart-summary-link" onClick={() => onOpenTab(tab)}>View {tab} →</button>
        </div>
        {children}
    </article>;
}


// Overview of the other chart tabs. Demographics and case details have their own tabs.
export default function PatientSummary({ patient, patientId, caseId, onOpenTab, showVitalRanges = true }) {
    const [latestVitals, setLatestVitals] = useState(null);
    const [orders, setOrders] = useState([]);
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState({ vitals: false, labs: false });

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        // Load both; one failing should not hide the other.
        Promise.allSettled([getVitals({ patientId, caseId }), getDiagnosticOrders({ patientId, caseId })])
            .then(([vitalsResult, ordersResult]) => {
                if (cancelled) return;
                setLatestVitals(vitalsResult.status === "fulfilled" ? vitalsResult.value?.[0] ?? null : null);
                setOrders(ordersResult.status === "fulfilled" ? ordersResult.value ?? [] : []);
                setFailed({ vitals: vitalsResult.status === "rejected", labs: ordersResult.status === "rejected" });
                setLoading(false);
            });
        return () => { cancelled = true; };
    }, [patientId, caseId]);

    const medications = Array.isArray(patient.current_medications) ? patient.current_medications.filter(Boolean) : [];
    const allergies = patientList(patient.allergies);
    const medicalHistory = patientList(patient.medical_history);
    const immunizations = Array.isArray(patient.immunizations) ? patient.immunizations.filter((entry) => entry?.vaccine) : [];
    const activeDiagnoses = (Array.isArray(patient.diagnoses) ? patient.diagnoses : [])
        .filter((entry) => typeof entry === "string" ? entry.trim() : entry && (entry.status || "active") === "active");
    const recentOrders = orders.slice(0, 5);
    const pendingOrders = orders.filter((order) => !["completed", "cancelled"].includes(order.status)).length;

    return <section aria-labelledby="chart-summary-heading">
        <div className="chart-section-heading">
            <h2 id="chart-summary-heading">Patient summary</h2>
        </div>
        <div className="chart-card-grid chart-summary-grid">
            <SummaryCard title="Latest vitals" tab="Vitals" onOpenTab={onOpenTab}>
                {loading ? <p className="chart-muted" role="status">Loading vitals…</p>
                    : failed.vitals ? <p className="chart-muted">Vitals could not be loaded. Open the Vitals tab to try again.</p>
                    : !latestVitals ? <p className="chart-muted">No vitals recorded.</p>
                    : <>
                        <p className="chart-summary-meta">Measured {new Date(latestVitals.measured_at).toLocaleString()}</p>
                        <dl className="chart-details">
                            {VITAL_ROWS.map((row) => {
                                const value = row.value ? row.value(latestVitals) : latestVitals[row.field];
                                return <div key={row.label}><dt>{row.label}</dt>
                                    <dd>{value == null || value === "" ? "—" : `${value} ${row.unit}`}
                                        {showVitalRanges && value != null && value !== "" && <Flag value={row.flag ? row.flag(latestVitals) : getFlag(row.field, value)} />}</dd></div>;
                            })}
                        </dl>
                    </>}
            </SummaryCard>

            <SummaryCard title="Labs & imaging" tab="Labs & Imaging" onOpenTab={onOpenTab}>
                {loading ? <p className="chart-muted" role="status">Loading orders…</p>
                    : failed.labs ? <p className="chart-muted">Orders could not be loaded. Open the Labs & Imaging tab to try again.</p>
                    : !orders.length ? <p className="chart-muted">No diagnostic orders recorded.</p>
                    : <>
                        <p className="chart-summary-meta">{orders.length} order(s) · {pendingOrders} awaiting results</p>
                        <ul className="chart-summary-list">
                            {recentOrders.map((order) => {
                                const latestResult = [...(order.diagnostic_results ?? [])]
                                    .sort((a, b) => (b.resulted_at ?? "").localeCompare(a.resulted_at ?? ""))[0];
                                return <li key={order.id}>
                                    <strong>{order.test_name}</strong> · {(order.status || "ordered").replace("_", " ")}
                                    {latestResult?.overall_flag !== "normal" && <Flag value={latestResult?.overall_flag} />}
                                </li>;
                            })}
                        </ul>
                    </>}
            </SummaryCard>

            <SummaryCard title="Medications" tab="Medications" onOpenTab={onOpenTab}>
                {medications.length ? <ul className="chart-summary-list">
                    {medications.map((entry, index) => {
                        const details = typeof entry === "string" ? "" : medicationDetails(entry);
                        return <li key={index}><strong>{medicationName(entry)}</strong>{details && ` · ${details}`}</li>;
                    })}
                </ul> : <p className="chart-muted">No medications recorded.</p>}
            </SummaryCard>

            <SummaryCard title="Allergies & history" tab="Allergies & History" onOpenTab={onOpenTab}>
                <dl className="chart-details">
                    <div><dt>Allergies</dt><dd>{allergies.length ? allergies.join(", ") : "None recorded"}</dd></div>
                    <div><dt>Medical history</dt><dd>{medicalHistory.length ? medicalHistory.join(", ") : "None recorded"}</dd></div>
                    <div><dt>Immunizations</dt><dd>{immunizations.length
                        ? immunizations.map((entry) => [entry.vaccine, entry.date].filter(Boolean).join(" · ")).join(", ")
                        : "None recorded"}</dd></div>
                </dl>
            </SummaryCard>

            <SummaryCard title="Active diagnoses" tab="Diagnoses" onOpenTab={onOpenTab}>
                {activeDiagnoses.length ? <ul className="chart-summary-list">
                    {activeDiagnoses.map((entry, index) => <li key={index}>
                        {typeof entry === "string" ? entry : [entry.code, entry.description].filter(Boolean).join(" — ")}
                    </li>)}
                </ul> : <p className="chart-muted">No active diagnoses.</p>}
            </SummaryCard>
        </div>
    </section>;
}
