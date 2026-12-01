import { useState } from "react";

export default function AccountRow({ account, accountType, updateAccount, deleteAccount, onChanged }) {
    const label = accountType[0].toUpperCase() + accountType.slice(1);
    const [editing, setEditing] = useState(false);
    const [firstName, setFirstName] = useState(account.first_name ?? "");
    const [lastName, setLastName] = useState(account.last_name ?? "");
    const [email, setEmail] = useState(account.email ?? "");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [confirming, setConfirming] = useState("");

    function beginEdit() {
        setFirstName(account.first_name ?? "");
        setLastName(account.last_name ?? "");
        setEmail(account.email ?? "");
        setError("");
        setConfirming("");
        setEditing(true);
    }



    async function saveNames(event) {
        event.preventDefault();
        setBusy(true);
        setError("");
        try {
            await updateAccount(account.user_id, {
                firstName: firstName.trim(), lastName: lastName.trim(),
            });
            setEditing(false);
            onChanged(`${label} name updated.`);
        } catch (saveError) {
            setError(saveError.message);
        } finally {
            setBusy(false);
        }}

    async function saveEmail(event) {
        event.preventDefault();
        setBusy(true);
        setError("");
        try {
            await updateAccount(account.user_id, { email: email.trim() });
            setEditing(false);
            onChanged(`${label} email updated.`);
        } catch (saveError) {
            setError(saveError.message);
        } finally {
            setBusy(false);
        }
    }

    async function changeStatus() {
        setBusy(true);
        setError("");
        try {
            await updateAccount(account.user_id, { active: !account.active });
            setConfirming("");
            onChanged(account.active
                ? accountType === "student" ? "Student deactivated. Their existing work has been kept." : `${label} deactivated. Sign-in is disabled.`
                : `${label} reactivated. They can sign in again.`);
        } catch (statusError) {
            setError(statusError.message);
        } finally {
            setBusy(false);
        }
    }

    async function remove() {
        setBusy(true);
        setError("");
        try {
            await deleteAccount(account.user_id);
            onChanged(`${label} account deleted.`);
        } catch (deleteError) {
            setError(deleteError.message);
            setConfirming("");
        } finally {
            setBusy(false);
        }
    }

    if (editing) {
        return (
            <tr className="student-edit-row">
                <td colSpan={4}>
                    <div className="student-edit-heading">
                        <strong>Edit {accountType}</strong>
                        <button type="button" className="student-text-button" disabled={busy}
                            onClick={() => { setEditing(false); setError(""); }}>Close</button>
                    </div>


                    <form className="student-edit-form" onSubmit={saveNames}>
                        <label>First name
                            <input value={firstName} onChange={(event) => setFirstName(event.target.value)}
                                maxLength={100} disabled={busy} required />
                        </label>
                        <label>Last name
                            <input value={lastName} onChange={(event) => setLastName(event.target.value)}
                                maxLength={100} disabled={busy} required />
                        </label>
                        <button type="submit" className="student-small-button" disabled={busy}>Save name</button>
                    </form>
                    
                    <form className="student-edit-form student-email-form" onSubmit={saveEmail}>
                        <label>Email
                            <input type="email" value={email} onChange={(event) => setEmail(event.target.value)}
                                maxLength={254} disabled={busy} required />
                        </label>
                        <button type="submit" className="student-small-button" disabled={busy}>Save email</button>
                    </form>
                    {error && <p className="student-row-error" role="alert">{error}</p>}
                </td>
            </tr>
        );
    }

    return (
        <tr>
            <td className="student-name-cell">{`${account.first_name ?? ""} ${account.last_name ?? ""}`.trim() || "Name not set"}</td>
            <td className="student-email-cell">{account.email}</td>
            <td><span className={`student-status ${account.active && !account.pending_setup ? "is-active" : "is-inactive"}`}>
                {account.active ? account.pending_setup ? "Password setup required" : "Active" : "Inactive"}
            </span></td>

            <td>
                <div className="student-row-actions">
                    {confirming ? (
                        <>
                            <span className="student-confirm-label">
                                {confirming === "delete" ? "Delete permanently?" : accountType === "student"
                                    ? "Deactivate login and keep their work?" : `Deactivate this ${accountType}’s login?`}
                            </span>
                            <button type="button" className="student-small-button student-danger-button" disabled={busy}
                                onClick={confirming === "delete" ? remove : changeStatus}>Confirm</button>
                            <button type="button" className="student-small-button" disabled={busy}
                                onClick={() => setConfirming("")}>Cancel</button>
                        </>
                    ) : 
                    
                    (
                        <>
                            <button type="button" className="student-small-button" disabled={busy} onClick={beginEdit}>Edit</button>
                            <button type="button" className="student-small-button" disabled={busy}
                                onClick={() => account.active ? setConfirming("deactivate") : changeStatus()}>
                                {account.active ? "Deactivate" : "Reactivate"}
                            </button>
                            {deleteAccount && !account.active && <button type="button" className="student-small-button student-danger-button"
                                disabled={busy} onClick={() => setConfirming("delete")}>Delete</button>}
                        </>
                    )}
                </div>
                {error && <p className="student-row-error" role="alert">{error}</p>}
            </td>
        </tr>
        
    
    );}
