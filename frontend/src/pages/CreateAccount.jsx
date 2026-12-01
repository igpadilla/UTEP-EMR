import { useState } from "react";

const EMPTY_FORM = { firstName: "", lastName: "", email: "", password: "", confirmPassword: "" };

export default function CreateAccount({
    onNavigate, canManageAccounts, accountType, createAccount, managementPage, generatePassword, children,
}) {
    const [form, setForm] = useState(EMPTY_FORM);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState("");
    const label = accountType[0].toUpperCase() + accountType.slice(1);
    const hasNames = form.firstName.trim() && form.lastName.trim();
    const password = generatePassword ? (hasNames ? generatePassword(form) : "") : form.password;

    function handleChange({ target: { name, value } }) {
        setForm((current) => ({ ...current, [name]: value }));
    }

    async function handleSubmit(event) {
        event.preventDefault();
        if (!canManageAccounts || submitting) return;
        if (!generatePassword && password !== form.confirmPassword) {
            setError("The passwords do not match.");
            return;
        }

        setError("");
        setSubmitting(true);
        try {
            const account = await createAccount({ ...form, password });
            const credentialNotice = generatePassword ? ` Temporary password: ${password}` : "";
            onNavigate(managementPage, null, {
                notice: `${account.firstName} ${account.lastName} was created successfully.${credentialNotice}`,
            });
        } catch (submissionError) {
            setError(submissionError.message || `Unable to create the ${accountType} account.`);
        } finally {
            setSubmitting(false);
        }
    }

    if (!canManageAccounts) return <main className="student-management-main">
        <p role="alert">Only admins can manage {accountType} accounts</p>
        <button type="button" onClick={() => onNavigate("dashboard")}>Back to Dashboard</button>
    </main>;

    return <main className="student-management-main">
        <header className="student-management-header">
            <div>
                <h2>{generatePassword ? "Create students" : `Create ${accountType}`}</h2>
                <p>{generatePassword ? "Create an account or import a student roster."
                    : `The new ${accountType} must set a new password before accessing the app.`}</p>
            </div>
            <button className="secondary-action-button" type="button"
                onClick={() => onNavigate(managementPage)} disabled={submitting}>
                {label} management
            </button>
        </header>

        <section className="student-form-panel" aria-labelledby={`create-${accountType}-heading`}>
            <div className="student-form-heading">
                <h3 id={`create-${accountType}-heading`}>Create {label} Account</h3>
                <p>{generatePassword ? "All fields are required."
                    : "Use at least 8 characters with a letter and a number for the temporary password."}</p>
            </div>
            {error && <p className="form-message form-message-error" role="alert">{error}</p>}

            <form className="student-form" onSubmit={handleSubmit}>
                <div className="student-form-grid">
                    <div className="student-form-field">
                        <label htmlFor={`${accountType}-first-name`}>First Name</label>
                        <input id={`${accountType}-first-name`} name="firstName" type="text" value={form.firstName}
                            onChange={handleChange} autoComplete="given-name" maxLength={100} disabled={submitting} required />
                    </div>
                    <div className="student-form-field">
                        <label htmlFor={`${accountType}-last-name`}>Last Name</label>
                        <input id={`${accountType}-last-name`} name="lastName" type="text" value={form.lastName}
                            onChange={handleChange} autoComplete="family-name" maxLength={100} disabled={submitting} required />
                    </div>
                    <div className="student-form-field student-form-field-wide">
                        <label htmlFor={`${accountType}-email`}>Email</label>
                        <input id={`${accountType}-email`} name="email" type="email" value={form.email}
                            onChange={handleChange} autoComplete="email" maxLength={254} disabled={submitting} required />
                    </div>
                    {generatePassword ? <div className="student-form-field student-form-field-wide">
                        <label htmlFor={`${accountType}-password`}>Temporary Password</label>
                        <input id={`${accountType}-password`} type="text" value={password}
                            placeholder="Generated from the first and last name" readOnly />
                    </div> : <>
                        <div className="student-form-field">
                            <label htmlFor={`${accountType}-password`}>Temporary Password</label>
                            <input id={`${accountType}-password`} name="password" type="password" value={form.password}
                                onChange={handleChange} autoComplete="new-password" minLength={8} disabled={submitting} required />
                        </div>
                        <div className="student-form-field">
                            <label htmlFor={`${accountType}-confirm-password`}>Confirm Temporary Password</label>
                            <input id={`${accountType}-confirm-password`} name="confirmPassword" type="password"
                                value={form.confirmPassword} onChange={handleChange} autoComplete="new-password"
                                minLength={8} disabled={submitting} required />
                        </div>
                    </>}
                </div>
                <div className="student-form-actions">
                    <button className="primary-action-button" type="submit" disabled={submitting}>
                        {submitting ? `Creating ${label}...` : `Create ${label}`}
                    </button>
                </div>
            </form>
        </section>
        {children}
    </main>;
}
