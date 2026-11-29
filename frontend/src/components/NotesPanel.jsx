import { useEffect, useState } from "react";
import { supabase } from "../supabase.js";
import DynamicClinicalNoteForm from "./DynamicClinicalNoteForm.jsx";
import { getClinicalNoteTemplatesForCase } from "../services/clinicalNoteTemplateService.js";
import { saveCaseNotes, submitCase, signCase } from "../services/studentCaseService.js";

function serialize(template, data) {
    return JSON.stringify({
        format: "clinical-note-v1",
        template: {
            id: template.id,
            name: template.name,
            description: template.description,
            fields: template.fields,
        },
        data,
    });
}

// Notes saved before note templates: plain text, or the older PT SOAP object.
function olderNoteText(raw, parsed) {
    if (!parsed || typeof parsed !== "object") return raw;
    return [["Subjective", parsed.subjective], ["Objective", parsed.objective],
        ["Assessment", [parsed.assessment?.icd10_code, parsed.assessment?.clinical_rationale].filter(Boolean).join(" — ")],
        ["Plan", parsed.plan]]
        .filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`).join("\n\n");
}


export default function NotesPanel({ caseId, simMode = false, locked = false }) {
    const [templates, setTemplates] = useState([]);
    const [selectedId, setSelectedId] = useState("");
    const [noteData, setNoteData] = useState({});
    const [encounterStatus, setEncounterStatus] = useState(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [success, setSuccess] = useState("");
    const [olderNote, setOlderNote] = useState(null);     // { text, editable } for notes saved before templates
    const [hasDiscipline, setHasDiscipline] = useState(true);
    const [hasAddendums, setHasAddendums] = useState(false);

    const selectedTemplate = templates.find(t => t.id === selectedId) ?? null;
    const isSigned = encounterStatus === "completed" || encounterStatus === "pending review";

    useEffect(() => {
        if (!caseId) { setLoading(false); return; }
        let cancelled = false;

        async function load() {
            setLoading(true);
            setError("");
            try {
                // Load case encounter_notes + status
                const { data: caseRow, error: caseErr } = await supabase
                    .from("assigned_cases")
                    .select("encounter_notes, encounter_status, addendums")
                    .eq("id", caseId)
                    .single();
                if (caseErr) throw caseErr;

                // Load available templates for this case's discipline
                const { clinicalRole, templates: tmplList } = await getClinicalNoteTemplatesForCase(caseId);

                if (cancelled) return;

                // Restore saved note if present
                let savedData = {};
                let savedTemplateId = "";
                let parsed = null;
                try { parsed = JSON.parse(caseRow.encounter_notes ?? "null"); } catch { /* plain-text note */ }
                if (parsed?.format === "clinical-note-v1") {
                    savedData = parsed.data ?? {};
                    // Prefer saved template so it stays selected even if removed from list
                    const inList = tmplList.find(t => t.id === parsed.template?.id);
                    if (!inList && parsed.template) tmplList.push(parsed.template);
                    savedTemplateId = parsed.template?.id ?? "";
                } else if (caseRow.encounter_notes) {
                    // Older notes keep their own text so a blank template never overwrites them.
                    // Plain text can be edited here; the older PT SOAP format is read-only here.
                    setOlderNote({
                        text: olderNoteText(caseRow.encounter_notes, parsed),
                        editable: !parsed || typeof parsed !== "object",
                    });
                }

                setTemplates(tmplList);
                setSelectedId(savedTemplateId || tmplList[0]?.id || "");
                setNoteData(savedData);
                setEncounterStatus(caseRow.encounter_status);
                setHasDiscipline(Boolean(clinicalRole));
                setHasAddendums(Array.isArray(caseRow.addendums) && caseRow.addendums.length > 0);
            } catch (e) {
                if (!cancelled) setError(e.message);
            } finally {
                if (!cancelled) setLoading(false);
            }
        }

        load();
        return () => { cancelled = true; };
    }, [caseId]);

    async function handleSaveDraft() {
        if ((!selectedTemplate && !olderNote) || saving) return;
        setSaving(true);
        setError("");
        setSuccess("");
        try {
            await saveCaseNotes(caseId, olderNote ? olderNote.text : serialize(selectedTemplate, noteData));
            setSuccess("Draft saved.");
        } catch (e) {
            setError(e.message);
        } finally {
            setSaving(false);
        }
    }

    async function handleSign() {
        if ((!selectedTemplate && !olderNote) || saving) return;
        if (olderNote && !olderNote.text.trim()) {
            setError("Please add encounter notes before submitting.");
            return;
        }
        // Check required fields
        const missing = olderNote ? [] : (selectedTemplate.fields ?? []).filter(f => {
            if (!f.required) return false;
            const val = f.key.split(".").reduce((o, k) => o?.[k], noteData);
            return !String(val ?? "").trim();
        });
        if (missing.length) {
            setError(`Please complete: ${missing.map(f => f.label).join(", ")}.`);
            return;
        }
        setSaving(true);
        setError("");
        setSuccess("");
        try {
            const serialized = olderNote ? olderNote.text : serialize(selectedTemplate, noteData);
            if (simMode) {
                await signCase(caseId, serialized);
                setEncounterStatus("completed");
                setSuccess("Note signed.");
            } else {
                await submitCase(caseId, serialized);
                setEncounterStatus("pending review");
                setSuccess("Submitted for instructor review.");
            }
        } catch (e) {
            setError(e.message);
        } finally {
            setSaving(false);
        }
    }

    if (loading) return <p style={{ padding: "1.25rem", color: "var(--text-muted)" }}>Loading notes…</p>;

    if (!caseId) return (
        <p style={{ padding: "1.25rem", color: "var(--text-muted)" }}>
            Clinical notes are written on case copies of this patient.
        </p>
    );

    if (!templates.length && !olderNote) return (
        <p style={{ padding: "1.25rem", color: "var(--text-muted)" }}>
            {hasDiscipline
                ? "No clinical note templates are configured for this discipline."
                : "This case is not linked to a course with a clinical discipline, so there is no note form yet. Ask your instructor to set the course's discipline."}
        </p>
    );

    const readOnly = locked || isSigned || hasAddendums || (olderNote && !olderNote.editable);

    return (
        <div style={{ padding: "1.25rem", maxWidth: "800px" }}>
            {error && <p className="form-message form-message-error" role="alert">{error}</p>}
            {success && <p className="form-message form-message-success" role="status">{success}</p>}

            {isSigned && (
                <div style={{
                    background: "#f0fdf4", border: "1px solid #86efac", borderRadius: "8px",
                    padding: "0.75rem 1rem", marginBottom: "1rem", fontSize: "0.875rem",
                    color: "#15803d", fontWeight: 500
                }}>
                    {encounterStatus === "completed"
                        ? "✓ Note signed — no further edits allowed."
                        : "Note submitted for instructor review."}
                </div>
            )}

            {hasAddendums && !isSigned && (
                <p style={{ color: "var(--text-muted)", fontSize: "0.875rem" }}>
                    This note has addendums, so it can no longer be edited. Add addendums from Assigned Cases.
                </p>
            )}

            {olderNote && <p style={{ color: "var(--text-muted)", fontSize: "0.875rem" }}>
                This note was saved in an older format{olderNote.editable ? "." : ". Edit it from Assigned Cases."}
            </p>}

            {/* Template selector — only show if multiple */}
            {templates.length > 1 && !readOnly && !olderNote && (
                <div style={{ marginBottom: "1rem" }}>
                    <label className="form-label">Note type</label>
                    <select className="form-input" value={selectedId}
                        onChange={e => { setSelectedId(e.target.value); setNoteData({}); }}>
                        {templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                </div>
            )}

            {olderNote ? <>
                <label htmlFor="older-encounter-notes" className="form-label">Encounter notes</label>
                <textarea id="older-encounter-notes" className="form-input" rows={10} style={{ width: "100%" }}
                    value={olderNote.text} readOnly={readOnly} disabled={saving}
                    onChange={e => setOlderNote({ ...olderNote, text: e.target.value })} />
            </> : <DynamicClinicalNoteForm
                template={selectedTemplate}
                value={noteData}
                onChange={setNoteData}
                readOnly={readOnly}
                disabled={saving}
            />}

            {!readOnly && (
                <div style={{ display: "flex", gap: "0.75rem", marginTop: "1.5rem" }}>
                    <button type="button" className="secondary-action-button"
                        disabled={saving} onClick={handleSaveDraft}>
                        {saving ? "Saving…" : "Save Draft"}
                    </button>
                    <button type="button" className="primary-action-button"
                        disabled={saving} onClick={handleSign}>
                        {saving ? "Saving…" : simMode ? "Sign Note" : "Submit for Review"}
                    </button>
                </div>
            )}
        </div>
    );
}
