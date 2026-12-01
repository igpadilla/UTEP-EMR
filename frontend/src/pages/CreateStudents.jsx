import BulkStudentImport from "../components/BulkStudentImport.jsx";
import { temporaryPassword } from "../lib/temporaryPassword.js";
import { createStudent } from "../services/students.js";
import CreateAccount from "./CreateAccount.jsx";

export default function CreateStudents({ onNavigate, canManageAccounts = false }) {
    return <CreateAccount onNavigate={onNavigate} canManageAccounts={canManageAccounts}
        accountType="student" managementPage="studentManagement"
        createAccount={createStudent} generatePassword={temporaryPassword}>
        <BulkStudentImport />
    </CreateAccount>;
}
