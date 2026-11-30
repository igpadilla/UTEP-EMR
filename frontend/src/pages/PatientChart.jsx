import { useEffect, useRef, useState } from "react";
import VitalsPanel from "../components/vitals/VitalsPanel.jsx";
import ReferralManager from "../components/ReferralManager.jsx";
import DiagnosticsPanel from "../components/diagnostics/DiagnosticsPanel.jsx";
import PatientSummary from "../components/patient-chart/PatientSummary.jsx";
import PatientDemographics from "../components/patient-chart/PatientDemographics.jsx";
import CaseDetails from "../components/patient-chart/CaseDetails.jsx";
import PatientAllergiesHistory from "../components/patient-chart/PatientAllergiesHistory.jsx";
import PatientDiagnoses from "../components/patient-chart/PatientDiagnoses.jsx";
import PatientImmunizations from "../components/patient-chart/PatientImmunizations.jsx";
import PatientMedications from "../components/patient-chart/PatientMedications.jsx";
import PatientVisits from "../components/patient-chart/PatientVisits.jsx";
import { patientList } from "../components/patient-chart/patientChartForm.js";
import { archivePatient, loadPatientChart } from "../services/patientChartService.js";
import NotesPanel from "../components/NotesPanel.jsx";
import { formatDob, patientAge } from "../lib/age.js";
import "./PatientChart.css";

const EDITABLE_STATUSES = ["not started", "in progress", "revision_requested"];

const TABS = ["Summary", "Demographics", "Vitals", "Labs & Imaging", "Medications", "Allergies & History", "Diagnoses", "Visits", "Referrals"];
// Case copies also get the case's details (scenario, instructions, assignment, feedback) and the student's clinical note.
const CASE_TABS = ["Summary", "Case & Notes", ...TABS.slice(1)];


export default function PatientChart({
    id, caseId, backTo, backId = null, onNavigate, canEditPatient = false, canManagePortal = false, embedded = false, onArchived, onPatientSaved, onPatientCreated, fromCourse = null, simMode = false,
    hideCaseNote = false,   // the page shows the note itself; pass a string to change the message shown instead
}) {
    const creating = !id && !caseId && canEditPatient && Boolean(onPatientCreated);
    const tabs = caseId ? CASE_TABS : TABS;
    const [patient, setPatient] = useState(null);
    const [caseStatus, setCaseStatus] = useState(null);
    const [caseInfo, setCaseInfo] = useState(null);
    const [activeTab, setActiveTab] = useState("Summary");
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [reload, setReload] = useState(0);
    const [editingSection, setEditingSection] = useState(null);
    const tabButtons = useRef([]);
    const noticeTimerRef = useRef(null);

    useEffect(() => {
        return () => {
            if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
        };
    }, []);

    useEffect(() => {
        let cancelled = false;
        if (creating) {
            setPatient({});
            setEditingSection("demographics");
            setLoading(false);
            return;
        }
        async function load() {
            setLoading(true);
            setError("");
            setPatient(null);
            try {
                const chart = await loadPatientChart({ patientId: id, caseId });
                if (cancelled) return;
                setPatient(chart.patient);
                setCaseStatus(chart.caseStatus);
                setCaseInfo(chart.caseInfo ?? null);
            } catch (loadError) {
                if (!cancelled) setError(loadError.message);
            } finally {
                if (!cancelled) setLoading(false);
            }
        }
        load();
        return () => { cancelled = true; };
    }, [id, caseId, reload, creating]);

    function goBack() {
        onNavigate(backTo ?? "patientLookup", backId ?? id, fromCourse ? { fromCourse, course: fromCourse } : {});
    }

    function chooseTab(tab) {
        if (editingSection) return;
        dismissNotice();
        setActiveTab(tab);
    }

    function dismissNotice() {
        if (noticeTimerRef.current) {
            clearTimeout(noticeTimerRef.current);
            noticeTimerRef.current = null;
        }
        setNotice("");
    }

    function triggerNotice(message) {
        if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
        setNotice(message);
        if (message) {
            noticeTimerRef.current = setTimeout(() => {
                setNotice("");
                noticeTimerRef.current = null;
            }, 2000);
        }
    }

    function moveTab(event, index) {
        if (editingSection) return;
        let next;
        if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
        else if (event.key === "ArrowLeft") next = (index + tabs.length - 1) % tabs.length;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = tabs.length - 1;
        else return;
        event.preventDefault();
        chooseTab(tabs[next]);
        tabButtons.current[next]?.focus();
    }

    async function archive() {
        if (!confirm(`Archive ${patient.first_name} ${patient.last_name}? They will be hidden from patient lists.`)) return;
        try {
            await archivePatient(patient);
            onArchived();
        } catch (archiveError) {
            triggerNotice(archiveError.message);
        }
    }

    function savedPatient(saved, message) {
        if (creating) {
            onPatientCreated(saved);
            return;
        }
        setPatient(saved);
        setEditingSection(null);
        triggerNotice(message);
        onPatientSaved?.(saved);
    }

    if (loading) return <main className="chart-content"><p role="status">Loading chart…</p>
        {!embedded && <button type="button" className="secondary-action-button" onClick={goBack}>← Back</button>}</main>;
    if (error || !patient) return <main className="chart-content">
        <p className="form-message form-message-error" role="alert">{error || "Patient not found."}</p>
        <div className="chart-actions"><button type="button" className="secondary-action-button" onClick={() => setReload((value) => value + 1)}>Try again</button>
            {!embedded && <button type="button" className="secondary-action-button" onClick={goBack}>← Back</button>}</div>
    </main>;

    const allergies = patientList(patient.allergies);
    const canEdit = canEditPatient && !caseId && (Boolean(patient.id) || creating);
    const locked = Boolean(caseId) && !EDITABLE_STATUSES.includes(caseStatus);
    // Vital-sign range warnings: always on a patient's own chart; on a case copy only if its course turned them on.
    const showVitalRanges = !caseId || caseInfo?.vital_range_warnings === true;
    const activeIndex = tabs.indexOf(activeTab);
    const sectionProps = {
        patient, canEdit, onCancel: () => setEditingSection(null), onSaved: savedPatient, creating,
    };

    if (creating) return (
        <main className="chart-page">
            <div className="chart-content">
                <PatientDemographics {...sectionProps} editing />
            </div>
        </main>
    );

    return (
        <main className={embedded ? "chart-page chart-embedded" : "chart-page"}>
            <section className="chart-header">
                <div className="chart-banner">
                    <div>
                        <h1>{[patient.first_name, patient.last_name].filter(Boolean).join(" ") || (creating ? "New patient" : "Patient")}
                            {caseId && <span className="chart-case-tag">Case copy</span>}
                        </h1>
                        <p className="chart-banner-details">
                            {patientAge(patient) == null ? "Age not recorded" : `${patientAge(patient)} y`} · {patient.sex || "Sex not recorded"}
                            {patient.date_of_birth && ` · DOB ${formatDob(patient.date_of_birth)}`}
                        </p>
                    </div>
                    <div className="chart-banner-right">
                        {allergies.length ? <span className="chart-allergies">Allergies: {allergies.join(", ")}</span>
                            : <span className="chart-no-allergies">No allergies recorded</span>}
                        <div className="chart-actions">
                            <button type="button" className="secondary-action-button" disabled={Boolean(editingSection)} onClick={() => {
                                dismissNotice(); setReload((value) => value + 1);
                            }}>Refresh chart</button>
                            {onArchived && canEdit && !creating && <button type="button" className="secondary-action-button chart-archive-button"
                                disabled={Boolean(editingSection)} onClick={archive}>Archive patient</button>}
                            {!embedded && <button type="button" className="secondary-action-button" disabled={Boolean(editingSection)} onClick={goBack}>{simMode ? "← Back to Patients" : "← Back"}</button>}
                        </div>
                    </div>
                </div>

                <nav className="chart-tabs" role="tablist" aria-label="Chart sections">
                    {tabs.map((tab, index) => <button key={tab} type="button" role="tab"
                        id={`chart-tab-${index}`} aria-controls={`chart-panel-${index}`}
                        aria-selected={tab === activeTab} tabIndex={tab === activeTab ? 0 : -1}
                        ref={(button) => { tabButtons.current[index] = button; }}
                        className={tab === activeTab ? "chart-tab chart-tab-active" : "chart-tab"}
                        disabled={Boolean(editingSection) && tab !== activeTab}
                        onKeyDown={(event) => moveTab(event, index)} onClick={() => chooseTab(tab)}>{tab}</button>)}
                </nav>
            </section>

            <div className="chart-content" role="tabpanel" id={`chart-panel-${activeIndex}`} aria-labelledby={`chart-tab-${activeIndex}`}>
                {notice && (
                    <div className="form-message form-message-success chart-notice-dismissible" role="status">
                        <span>{notice}</span>
                        <button
                            type="button"
                            className="chart-notice-close-button"
                            onClick={dismissNotice}
                            aria-label="Dismiss message"
                        >
                            ×
                        </button>
                    </div>
                )}
                {caseId && ["Summary", "Demographics", "Allergies & History", "Diagnoses"].includes(activeTab)
                    && <p className="chart-edit-hint">These are the patient details saved with this case. They are read-only here.</p>}

                {activeTab === "Summary" ? <PatientSummary patient={patient} patientId={id} caseId={caseId} onOpenTab={chooseTab} showVitalRanges={showVitalRanges} />
                    : activeTab === "Case & Notes" ? <>
                        <CaseDetails patient={patient} caseInfo={caseInfo} />
                        <section className="chart-case-note" aria-labelledby="chart-case-note-heading">
                            <div className="chart-section-heading">
                                <h2 id="chart-case-note-heading">Clinical note</h2>
                            </div>
                            {hideCaseNote
                                ? <p className="chart-muted">{typeof hideCaseNote === "string" ? hideCaseNote : "Write and submit your note below the chart on this page."}</p>
                                : <NotesPanel caseId={caseId} simMode={simMode} locked={locked} />}
                        </section>
                    </>
                    : activeTab === "Demographics" ? <PatientDemographics {...sectionProps} editing={editingSection === "demographics"}
                        onEdit={() => setEditingSection("demographics")} />
                    : activeTab === "Allergies & History" ? <>
                        <PatientAllergiesHistory {...sectionProps} editing={editingSection === "history"}
                            onEdit={() => setEditingSection("history")} />
                        <PatientImmunizations {...sectionProps} editing={editingSection === "immunizations"}
                            onEdit={() => setEditingSection("immunizations")} />
                    </>
                    : activeTab === "Diagnoses" ? <PatientDiagnoses {...sectionProps} editing={editingSection === "diagnoses"}
                        onEdit={() => setEditingSection("diagnoses")} />
                    : activeTab === "Vitals" ? <VitalsPanel patientId={id} caseId={caseId} locked={locked} showRanges={showVitalRanges} />
                    : activeTab === "Labs & Imaging" ? <DiagnosticsPanel patientId={id} caseId={caseId} locked={locked} canReleaseToPortal={canEdit} />
                    : activeTab === "Medications" ? <PatientMedications {...sectionProps} editing={editingSection === "medications"}
                        onEdit={() => setEditingSection("medications")} />
                    : activeTab === "Visits" ? <PatientVisits {...sectionProps} caseId={caseId} canManagePortal={canManagePortal} />
                    : activeTab === "Referrals" ? <ReferralManager patientId={id} caseId={caseId} readOnly={locked} />
                    : <p className="chart-placeholder">{activeTab} is coming soon.</p>}
            </div>

        </main>
    );
}
