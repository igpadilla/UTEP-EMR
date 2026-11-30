import { useEffect, useState } from "react";
import { getPhiAuditLog, getAuthAuditLog } from "../services/auditService.js";
import "./AuditLog.css";

const ACTIONS = ["VIEW", "INSERT", "UPDATE", "DELETE", "EXPORT", "ACCOUNT_CREATED", "ACCOUNT_DEACTIVATED", "ACCOUNT_ACTIVATED",
    "ACCOUNT_RENAMED", "EMAIL_CHANGED", "ACCOUNT_DELETED", "PORTAL_ACCOUNT_CREATED"];
// Record type filter: table name and the label shown on the page.
const RECORDS = [
    ["patients", "Patient record"], ["assigned_cases", "Case copy"], ["vital_sign_sets", "Vitals"],
    ["clinical_notes", "Clinical note"], ["diagnostic_orders", "Lab/imaging order"], ["diagnostic_results", "Lab/imaging result"],
    ["referrals", "Referral"], ["appointments", "Appointment"], ["visits", "Visit"], ["room_occupancies", "Room occupancy"],
    ["patient_portal_accounts", "Patient portal account"], ["patient_templates", "Case template"],
    ["profiles", "Account"], ["profile_roles", "Account role"], ["course_enrollments", "Course enrollment"],
];
const SIGN_IN_EVENTS = [
    ["login", "Sign-in"], ["logout", "Sign-out"], ["user_signedup", "Account signed up"],
    ["user_updated_password", "Password changed"], ["user_recovery_requested", "Password reset requested"],
    ["user_modified", "Account changed"], ["user_deleted", "Account deleted"], ["token_refreshed", "Session refreshed"],
];
const PAGE_SIZES = [25, 50, 100];
const EMPTY = {
    records: { who: "", patient: "", action: "", record: "", from: "", to: "" },
    signins: { who: "", event: "", from: "", to: "" },
};


// A short browser name for the table; the full text is in the tooltip.
function browserName(userAgent) {
    if (!userAgent) return "";
    for (const [pattern, name] of [[/Edg\//, "Edge"], [/OPR\//, "Opera"], [/Chrome\//, "Chrome"], [/Firefox\//, "Firefox"], [/Safari\//, "Safari"]]) {
        if (pattern.test(userAgent)) return name;
    }
    return userAgent.split(/[ /]/)[0];
}


export default function AuditLog() {
    const [view, setView] = useState("records");
    const [form, setForm] = useState(EMPTY.records);
    const [filters, setFilters] = useState(EMPTY.records);
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(50);
    const [result, setResult] = useState({ rows: [], hasMore: false });
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setError("");
        const load = view === "records" ? getPhiAuditLog : getAuthAuditLog;
        load({ ...filters, page, pageSize })
            .then((data) => { if (!cancelled) setResult(data); })
            .catch((err) => { if (!cancelled) { setError(err.message); setResult({ rows: [], hasMore: false }); } })
            .finally(() => { if (!cancelled) setLoading(false); });
        return () => { cancelled = true; };
    }, [view, filters, page, pageSize]);

    function switchView(next) {
        if (next === view) return;
        setView(next);
        setForm(EMPTY[next]);
        setFilters(EMPTY[next]);
        setPage(1);
        setResult({ rows: [], hasMore: false });
    }

    function update(e) {
        setForm({ ...form, [e.target.name]: e.target.value });
    }

    function apply(e) {
        e.preventDefault();
        if (form.from && form.to && form.from > form.to) {
            setError("The From date must be on or before the To date.");
            return;
        }
        setFilters(form);
        setPage(1);
    }

    function clear() {
        setForm(EMPTY[view]);
        setFilters(EMPTY[view]);
        setPage(1);
    }

    const first = (page - 1) * pageSize + 1;
    const last = first + result.rows.length - 1;

    return (
        <main className="audit-log">
            <h1>Audit Log</h1>
            <p className="audit-muted">Who viewed, changed or exported patient records and accounts, and when people signed in. Entries cannot be edited or removed.</p>

            <div className="audit-tabs" role="tablist" aria-label="Audit log views">
                {[["records", "Record activity"], ["signins", "Sign-ins"]].map(([key, label]) => (
                    <button key={key} type="button" role="tab" aria-selected={view === key}
                        className={view === key ? "audit-tab audit-tab-active" : "audit-tab"}
                        onClick={() => switchView(key)}>{label}</button>
                ))}
            </div>

            <form className="audit-filters" onSubmit={apply}>
                {view === "records" ? <>
                    <label>Who <input name="who" type="search" value={form.who} onChange={update} placeholder="Person's name" /></label>
                    <label>Patient <input name="patient" type="search" value={form.patient} onChange={update} placeholder="Patient's name" /></label>
                    <label>Action
                        <select name="action" value={form.action} onChange={update}>
                            <option value="">All actions</option>
                            {ACTIONS.map((action) => <option key={action} value={action}>{action}</option>)}
                        </select>
                    </label>
                    <label>Record type
                        <select name="record" value={form.record} onChange={update}>
                            <option value="">All records</option>
                            {RECORDS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </select>
                    </label>
                </> : <>
                    <label>Who <input name="who" type="search" value={form.who} onChange={update} placeholder="Name or email" /></label>
                    <label>Event
                        <select name="event" value={form.event} onChange={update}>
                            <option value="">All (without session refreshes)</option>
                            {SIGN_IN_EVENTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </select>
                    </label>
                </>}
                <label>From <input name="from" type="date" value={form.from} onChange={update} /></label>
                <label>To <input name="to" type="date" value={form.to} onChange={update} /></label>
                <div className="audit-filter-actions">
                    <button type="submit" className="primary-action-button">Search</button>
                    <button type="button" className="secondary-action-button" onClick={clear}>Clear</button>
                </div>
            </form>

            {error && <p role="alert" className="form-message form-message-error">{error}</p>}

            <div className="audit-table-wrap">
                {view === "records" ? (
                    <table className="audit-table">
                        <thead>
                            <tr><th>When</th><th>Who</th><th>Action</th><th>Record</th><th>Patient</th><th>Account</th><th>Case student</th><th>Details</th><th>From</th></tr>
                        </thead>
                        <tbody>
                            {result.rows.map((row) => (
                                <tr key={row.id}>
                                    <td>{new Date(row.occurred_at).toLocaleString()}</td>
                                    <td>{row.who ?? "System"}</td>
                                    <td>{row.action}</td>
                                    <td>{row.record}</td>
                                    <td>{row.patient ?? "—"}</td>
                                    <td>{row.account ?? "—"}</td>
                                    <td>{row.case_student ?? "—"}</td>
                                    <td>{row.details ?? row.changed_fields?.join(", ") ?? "—"}</td>
                                    <td title={row.user_agent ?? ""}>{[row.ip_address, browserName(row.user_agent)].filter(Boolean).join(" · ") || "—"}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                ) : (
                    <table className="audit-table">
                        <thead>
                            <tr><th>When</th><th>Who</th><th>Email</th><th>Event</th><th>IP address</th></tr>
                        </thead>
                        <tbody>
                            {result.rows.map((row, index) => (
                                <tr key={`${row.occurred_at}-${index}`}>
                                    <td>{new Date(row.occurred_at).toLocaleString()}</td>
                                    <td>{row.who ?? "—"}</td>
                                    <td>{row.email ?? "—"}</td>
                                    <td>{(SIGN_IN_EVENTS.find(([value]) => value === row.event) ?? [null, row.event])[1]}</td>
                                    <td>{row.ip_address ?? "—"}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
                {!loading && result.rows.length === 0 && !error && <p className="audit-muted">No entries match these filters.</p>}
                {loading && <p className="audit-muted" role="status">Loading…</p>}
            </div>

            <div className="audit-paging">
                <span>{result.rows.length ? `Page ${page} · entries ${first}–${last}` : `Page ${page}`}</span>
                <label>Per page
                    <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}>
                        {PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
                    </select>
                </label>
                <button type="button" className="secondary-action-button" disabled={page === 1 || loading}
                    onClick={() => setPage(page - 1)}>Previous</button>
                <button type="button" className="secondary-action-button" disabled={!result.hasMore || loading}
                    onClick={() => setPage(page + 1)}>Next</button>
            </div>
        </main>
    );
}
