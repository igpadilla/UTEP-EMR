import { AccountDirectory } from "./StudentDirectory.jsx";

export default function StaffManagement({ accountType, accounts, createPage, onNavigate, notice, currentUserId, onSelfDeactivated }) {
    const label = accountType === "admin" ? "Admin" : "Instructor";
    async function saveAccount(userId, changes) {
        await accounts.update(userId, changes);
        if (userId === currentUserId && changes.active === false) onSelfDeactivated();
    }

    return <main className="student-management-main">
        <header className="student-management-header">
            <div>
                <h2>{label} management</h2>
                <p>Create and manage {accountType} accounts.</p>
            </div>
            <button type="button" className="primary-action-button" onClick={() => onNavigate(createPage)}>
                Create {accountType}
            </button>
        </header>
        {notice && <p className="form-message form-message-success" role="status">{notice}</p>}
        <AccountDirectory accountType={accountType} listAccounts={accounts.list} updateAccount={saveAccount} />
    </main>;
}
