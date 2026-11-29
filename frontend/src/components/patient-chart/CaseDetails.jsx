const STATUS_LABELS = {
    "not started": "Assigned",
    "in progress": "In progress",
    "revision_requested": "Revision requested",
    "pending review": "Submitted",
    "completed": "Completed",
};


function Detail({ label, value }) {
    return <div><dt>{label}</dt><dd>{value == null || value === "" ? "Not recorded" : value}</dd></div>;
}


// The case's scenario, instructions, assignment and feedback. Shown only on case copies.
export default function CaseDetails({ patient, caseInfo }) {
    const info = caseInfo ?? {};
    const baseline = patient.clinical_baseline && typeof patient.clinical_baseline === "object" && !Array.isArray(patient.clinical_baseline)
        ? Object.entries(patient.clinical_baseline).filter(([, value]) => value != null && String(value).trim() !== "")
        : [];
    const annotations = Array.isArray(info.chart_annotations) ? info.chart_annotations : [];

    return <section aria-labelledby="chart-case-details-heading">
        <div className="chart-section-heading">
            <h2 id="chart-case-details-heading">Case details</h2>
        </div>
        <div className="chart-card-grid chart-summary-grid">
            <article className="chart-card">
                <h3>Clinical scenario</h3>
                <dl className="chart-details">
                    <Detail label="Chief complaint" value={patient.chief_complaint} />
                    {baseline.map(([key, value]) => <Detail key={key} label={key} value={String(value)} />)}
                </dl>
            </article>
            <article className="chart-card">
                <h3>Instructions & expectations</h3>
                <dl className="chart-details">
                    <Detail label="Instructions" value={patient.student_instructions} />
                    <Detail label="Expectations" value={patient.expectations_rubric} />
                </dl>
            </article>
            <article className="chart-card">
                <h3>Assignment</h3>
                <dl className="chart-details">
                    <Detail label="Status" value={STATUS_LABELS[info.encounter_status] ?? info.encounter_status} />
                    <Detail label="Due date" value={info.due_date} />
                    <Detail label="Assignment notes" value={info.assignment_notes} />
                </dl>
            </article>
            <article className="chart-card">
                <h3>Feedback & score</h3>
                <dl className="chart-details">
                    <Detail label="Score" value={info.score == null ? null : `${info.score} / ${info.max_score ?? 100} pts`} />
                    <Detail label="Instructor feedback" value={info.instructor_feedback} />
                </dl>
                {annotations.length > 0 && <ul className="chart-case-annotations">
                    {annotations.map((annotation, index) => <li key={index}>
                        <strong>{annotation.section}:</strong> {annotation.comment}
                    </li>)}
                </ul>}
            </article>
        </div>
    </section>;
}
