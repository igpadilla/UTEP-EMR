# HIPAA Readiness

Checklist of what the EMR does to protect patient health information (PHI), what is postponed, and what must happen before real patient data is stored.

> **Until a BAA is signed with Supabase, only test patients may be stored.** All patients are treated as test patients for now.

---

## In place

| Safeguard | How it works | Where |
| --- | --- | --- |
| Unique user accounts and role-based access | Every user has their own login; Row Level Security limits what each role can read or change. | `supabase/migrations` |
| Automatic logoff | Signed out after 30 minutes idle, with a 2-minute warning. | `frontend/src/App.jsx` |
| No leftover screens between users | Signing out or switching accounts returns to the Dashboard and clears the previous user's access. | `frontend/src/App.jsx` |
| Records are never hard deleted | Patients are archived (`archived_at`) instead of deleted; a database trigger blocks every patient delete. Vitals are corrected with a reason, never edited or deleted. | `20261113230000_archive_patients_instead_of_delete.sql` |
| Audit trail of changes | Database triggers log every insert, update, and delete on patient data tables (including room occupancies) and on accounts (`profiles`, `profile_roles`) to `phi_audit_log`: who, when, which record, which patient, and which fields changed (names only, no values). Saves that change nothing are skipped. Case templates and course enrollments (which decide who can see a case) are audited too. Case-copy entries are linked to the original patient. Sending a prescription alert to a patient is logged by `notify_patient_prescription`. | `20261114000000_create_phi_audit_log.sql`, `20261114000200_audit_account_changes.sql`, `20261114000400_audit_result_patient.sql`, `20261114211415_add_room_occupancy_audit.sql`, `20261118000000_patient_prescription_alerts.sql`, `20261129020000_complete_hipaa_audit_log.sql` |
| Audit trail of views | Opening a patient record, a case chart, a lab/imaging attachment, or a case in Case Review is logged as `VIEW` under the viewer's account. | `20261114000100_log_record_views.sql`, `20261114000300_log_attachment_views.sql`, `frontend/src/services/auditService.js` |
| Audit trail of exports | Downloading the patient registry (CSV/XML) is logged as `EXPORT` with the format and number of records **before** the file is created; if the log entry fails, no file is made. | `log_patient_export` in `20261129020000_complete_hipaa_audit_log.sql`, `frontend/src/components/PatientFiles.jsx` |
| Where each entry came from | Every new entry records the caller's IP address and browser, read by the database from the API request (not sent by the app, so it can't be faked from the browser). Edge functions record them from their own request. | `private.request_ip()` in `20261129020000_complete_hipaa_audit_log.sql`, `supabase/functions/_shared/audit.mjs` |
| Who made account changes | Edge functions (service role) record the signed-in admin who made each account change (`ACCOUNT_CREATED`, `ACCOUNT_DEACTIVATED`, `EMAIL_CHANGED`, `PORTAL_ACCOUNT_CREATED`, …). | `supabase/functions/_shared/audit.mjs` |
| Tamper-proof log | Nobody, including the service role, can edit or delete `phi_audit_log`. Only admins can read it. | `20261114000000_create_phi_audit_log.sql` |
| Log review | Admin-only **Audit Log** page. *Record activity*: search by person, patient, action, and record type within a date range, 25/50/100 per page. *Sign-ins*: Supabase sign-ins, sign-outs, password and account changes by name or email, event, and date range (session refreshes hidden unless chosen). Searches use indexes and stay fast as the log grows. | `frontend/src/pages/AuditLog.jsx`, `get_phi_audit_log` / `get_auth_audit_log` in `20261129020000_complete_hipaa_audit_log.sql` |
| Private file storage | Lab/imaging attachments are in a private bucket; download links expire after 60 seconds. | `frontend/src/services/diagnosticsService.js` |
| Hardened database functions | Signed-out users cannot call any app function; trigger-only functions are not exposed; functions use a fixed `search_path`. Remaining Security Advisor warnings are intentional app RPCs that check permissions inside. | `20261114000600_security_advisor_fixes.sql` |
| Supabase sign-ins | Sign-ins, failed attempts, and sign-outs are recorded by Supabase in `auth.audit_log_entries`, and shown on the Audit Log page under **Sign-ins**. Keep storing them in the database (the default) so they are kept as long as the audit log. | Supabase Auth |

## Postponed until development is done

These make testing harder, so they are turned on before launch.

- **Stronger passwords** (8+ characters with a letter and a number, everywhere). Saved in a git stash: `git stash list`, then `git stash pop` the entry named "HIPAA: password policy (later)". Also set the same rule in the hosted dashboard: Authentication → Sign In / Providers → Password.
- **Close the forced-password-change bypass**: `set_must_change_password_false()` lets a user clear their own flag without changing the password. Clear the flag only when the password actually changes (for example, a trigger on `auth.users`).
- **Multi-factor authentication (MFA)**, at least for admins and instructors: an authenticator-app setup screen and a code step at login. Enable TOTP in `supabase/config.toml` (`[auth.mfa.totp]`) and in the hosted project.

## Audit log retention and review

**Retention.** Keep `phi_audit_log` and `auth.audit_log_entries` for at least **6 years** (HIPAA keeps required documentation for 6 years). Nothing in the app deletes entries.
- Measured size: about 300 bytes per entry including indexes. At roughly 1 MB per active user per year, even all UTEP health students (~4,400) stay around 32 GB after 6 years, which is a few dollars a month of extra disk on Supabase.
- Once a year, export the previous year's entries (Supabase Studio or `psql`, CSV) to storage covered by a BAA, as a second copy. Keep the database copy too unless storage becomes a problem.

**Review routine** (weekly, by an admin, recorded in a short note: date, who reviewed, anything found):
1. Record activity → Action **EXPORT**: every registry download has a reason.
2. Record activity → Record type **Account** / **Account role** / **Course enrollment**: account, role and enrollment changes were expected.
3. Record activity, last 7 days, sorted by time: views late at night or in bulk by one person; views of patients from people with no reason to see them.
4. Sign-ins, last 7 days: repeated sign-ins from unfamiliar IP addresses, password resets nobody asked for.
5. Report anything unexplained under the breach-notification plan.

## Team rules

- Never `console.log` patient, case, or form objects. Log a short message and the error only.
- Do not add error tracking or analytics (Sentry, LogRocket, etc.) unless patient data is scrubbed from what it sends and the vendor signs a BAA.
- Do not hard delete clinical records. Archive or mark them instead.
- New tables that hold patient data need the audit trigger:
  ```sql
  create trigger audit_<table> after insert or update or delete on public.<table>
      for each row execute function private.log_phi_change();
  ```
- New screens that show a patient's record or files should call `logRecordView(...)` from `auditService.js`.
- Any download or bulk copy of patient data must log first (like `logPatientExport(...)`) and create the file only if logging succeeded.
- New `security definer` functions in `public` must `revoke execute ... from public, anon` (Supabase grants `anon` directly) and set `search_path = ''`. Re-run the Security Advisor after adding one.
- Never put patient details in URLs, emails (invites, password resets), or edge function logs.

## Before storing real patient data

- [ ] Supabase: Team or Enterprise plan, signed BAA, HIPAA add-on, project set to **High Compliance**, connection logging (`log_connections`) left on, and the Security Advisor clean. See [Supabase HIPAA projects](https://supabase.com/docs/guides/platform/hipaa-projects).
- [ ] Confirm hosting HIPAA terms for the frontend (Vercel) and the API (Render, which receives login tokens and medication lists), or move to providers that sign a BAA.
- [ ] Turn on the postponed items above (passwords, MFA).
- [ ] Re-run the Supabase Security Advisor on the hosted project. Expected: only "Signed-In Users Can Execute SECURITY DEFINER Function" warnings for the app's own RPCs, and info notes for tables locked with no policies (`patient_portal_accounts`, `patient_prescription_alerts`, `permissions`, `role_permissions`).
- [ ] Adopt the audit log retention and review routine below, and assign who does the review.
- [ ] Administrative work: risk assessment, access and security policies, breach-notification plan, staff training, BAAs with every vendor that touches PHI.

## Optional improvements

- Store old values of changed fields in the audit log (record history the client requirements mention).
- Unarchive patients from the app (today only through Supabase Studio).