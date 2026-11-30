// Live end-to-end FLOWS against the LOCAL stack (npm run dev:local).
// Background (course, enrollment, case template) is set up through the local Supabase API;
// the clinical work is done through the app's screens, as each role would:
//   instructor: create patient, vitals, lab order + result, medication, diagnosis, SBAR referral
//   admin: patient portal access          instructor: share lab, prescription alert, assign the case
//   student: open case, vitals, SBAR referral, clinical note, submit
//   instructor: Case Review with the chart, return for revision   student: sees feedback, resubmits
//   instructor: approve                    patient: first sign-in, password change, lab + alert
//   admin: the Audit Log shows it all
//
//   E2E_PASSWORD=... npm run test:flows       (optional: E2E_BASE_URL, E2E_ADMIN, E2E_INSTRUCTOR, E2E_STUDENT, HEADED=1)
//   E2E_PASSWORD=... npm run test:flows:ui    UI only: the course, enrollment and case template are also made on screen,
//                                             and nothing is read from or written to the database directly.
//
// Each run creates its own uniquely named data in the LOCAL database only.
// Output: .cache/e2e-flows/ (or .cache/e2e-flows-ui/): report.md, report.json and a screenshot per step.
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile, rm } from "node:fs/promises";

const ROOT = new URL("../", import.meta.url).pathname;
const BASE = process.env.E2E_BASE_URL || "http://localhost:5173";
const PASSWORD = process.env.E2E_PASSWORD;
const EMAILS = {
    admin: process.env.E2E_ADMIN || "admin@test.com",
    instructor: process.env.E2E_INSTRUCTOR || "instructor@test.com",
    student: process.env.E2E_STUDENT || "student@test.com",
};
const UI = process.env.E2E_SETUP === "ui";
const OUT = new URL(UI ? "../.cache/e2e-flows-ui/" : "../.cache/e2e-flows/", import.meta.url);
const RUN = Date.now().toString(36).slice(-6).toUpperCase();
const PATIENT = { first: "E2E", last: `Flow${RUN}` };
const PATIENT_NAME = `${PATIENT.first} ${PATIENT.last}`;
const COURSE_NUMBER = `E2E ${RUN}`;
const TEMPLATE_TITLE = `E2E case ${RUN}`;
const PORTAL_EMAIL = `e2e-${RUN.toLowerCase()}@example.com`;
const PORTAL_TEMP = `Tmp${randomBytes(6).toString("hex")}1`;
const PORTAL_NEW = `New${randomBytes(6).toString("hex")}2`;

if (!PASSWORD) { console.error("Set E2E_PASSWORD to the local test accounts' password."); process.exit(1); }

// ── Safety and local API access ──────────────────────────────────────────────
const appEnv = await fetch(`${BASE}/src/supabase.js`).then((r) => r.text()).catch(() => "");
const appSupabase = appEnv.match(/"VITE_SUPABASE_URL":\s*"([^"]+)"/)?.[1];
const isLocal = (url) => /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url ?? "");
if (!isLocal(appSupabase)) {
    console.error(`Refusing to run: the app uses Supabase at ${appSupabase ?? "(unknown)"}, not a local one. Start with npm run dev:local.`);
    process.exit(1);
}
// Service-key access for background setup and database checks (not in UI mode).
let db = null;
if (!UI) {
    const status = JSON.parse(execFileSync("npx", ["--yes", "supabase@2.113.0", "status", "-o", "json"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
    if (!isLocal(status.API_URL)) { console.error(`Refusing to run: local Supabase status reports ${status.API_URL ?? "(none)"}.`); process.exit(1); }
    const { createClient } = createRequire(`${ROOT}frontend/package.json`)("@supabase/supabase-js");
    db = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
}

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

// ── Steps and report ─────────────────────────────────────────────────────────
const results = [];
let stopped = null;
const pages = {};
// Something worth fixing that doesn't stop the flow; shown in the report's warnings.
const finding = (page, text) => page._log.console.push(`Finding: ${text}`);
const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

async function step(name, who, action) {
    const page = pages[who];
    if (stopped) { results.push({ name, who, status: "SKIP", note: `after: ${stopped}` }); console.log(`SKIP ${who}: ${name}`); return; }
    if (page) page._log = { console: [], failed: [] };
    let error = null;
    try { await action(page); } catch (e) {
        const lines = e.message.split("\n").map((l) => l.trim()).filter(Boolean);
        error = [lines[0], lines.find((l) => /waiting for/.test(l))].filter(Boolean).join(" — ").slice(0, 400);
    }
    let shot = null, alerts = [];
    if (page) {
        await page.waitForTimeout(500);
        alerts = (await page.locator('[role="alert"]').allInnerTexts().catch(() => [])).map((t) => t.trim()).filter(Boolean);
        shot = `${String(results.length + 1).padStart(2, "0")}-${who}-${slug(name)}.png`;
        await page.screenshot({ path: new URL(shot, OUT).pathname, fullPage: true }).catch(() => {});
    }
    const warnings = page ? [...alerts, ...new Set(page._log.failed), ...page._log.console] : [];
    const entry = { name, who, status: error ? "FAIL" : "PASS", error, warnings, screenshot: shot };
    results.push(entry);
    console.log(`${entry.status} ${who}: ${name}${error ? ` — ${error}` : ""}${warnings.length ? `  (warnings: ${warnings[0]}${warnings.length > 1 ? ` +${warnings.length - 1}` : ""})` : ""}`);
    if (error) stopped = name;
}

async function openPage(who, context) {
    const page = await context.newPage();
    page._log = { console: [], failed: [] };
    page.on("dialog", (dialog) => dialog.accept());
    page.on("console", (msg) => { if (msg.type() === "error") page._log.console.push(msg.text().slice(0, 300)); });
    page.on("pageerror", (err) => page._log.console.push(`Uncaught: ${err.message.slice(0, 300)}`));
    page.on("response", (res) => { if (res.url().startsWith(appSupabase) && res.status() >= 400)
        page._log.failed.push(`${res.status()} ${res.request().method()} ${res.url().replace(appSupabase, "").split("?")[0]}`); });
    pages[who] = page;
    return page;
}

async function signIn(page, email, password) {
    await page.goto(BASE);
    await page.getByPlaceholder("name@utep.edu").fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.getByRole("button", { name: "Sign In" }).click();
}
const nav = (page) => page.getByRole("complementary", { name: "Primary navigation" });
const go = (page, label) => nav(page).getByRole("button", { name: label, exact: true }).click();
const tab = (page, name) => page.getByRole("tab", { name, exact: true }).click();
const see = (page, text, timeout = 10000) => page.getByText(text).first().waitFor({ timeout });
// The innermost element containing `text` that also has the button: one table row or card.
const rowButton = (page, text, button) => page.locator("tr, div").filter({ hasText: text })
    .filter({ has: page.getByRole("button", { name: button }) }).last().getByRole("button", { name: button });

async function openPatientChart(page) {
    await go(page, "Patient management");
    await page.getByPlaceholder("Search by name or age…").fill(PATIENT.last);
    await page.locator("tr.instructor-table-row").filter({ hasText: PATIENT.last }).first().click();
    await page.getByRole("heading", { name: PATIENT_NAME }).waitFor();
}
// The course menu shows a count badge once cases are assigned ("Cases 1").
const CASES_TAB = /^Cases( \d+)?$/;
async function openCourse(page) {
    await go(page, "Courses");
    await page.locator(".course-card").filter({ hasText: COURSE_NUMBER }).first().click();
    await page.getByRole("button", { name: "Home", exact: true }).waitFor();   // every role has Home; only instructors have Cases
}

// ── Background setup through the local API ───────────────────────────────────
const ids = {};
let courseId, patientId;
if (!UI) await step("setup: find the test accounts and create a nursing course", null, async () => {
    const { data, error } = await db.auth.admin.listUsers({ perPage: 1000 });
    if (error) throw error;
    for (const [role, email] of Object.entries(EMAILS)) {
        ids[role] = data.users.find((u) => u.email === email)?.id;
        if (!ids[role]) throw new Error(`No local account ${email}`);
    }
    const { data: profiles } = await db.from("profiles").select("user_id, first_name, last_name, account_type, active").in("user_id", Object.values(ids));
    for (const [role, id] of Object.entries(ids)) {
        const p = profiles.find((x) => x.user_id === id);
        if (p?.account_type !== role || !p.active) throw new Error(`${EMAILS[role]} is not an active ${role} (${p?.account_type})`);
        if (!p.first_name || !p.last_name) await db.from("profiles").update({ first_name: p.first_name || "Test", last_name: p.last_name || role[0].toUpperCase() + role.slice(1) }).eq("user_id", id);
    }
    const { data: course, error: courseError } = await db.from("courses")
        .insert({ instructor_id: ids.instructor, course_number: COURSE_NUMBER, crn: RUN, discipline: "nursing" }).select("id").single();
    if (courseError) throw courseError;
    courseId = course.id;
    const { error: enrollError } = await db.from("course_enrollments").insert({ course_id: courseId, student_id: ids.student, enrolled_by: ids.admin });
    if (enrollError) throw enrollError;
});

const browser = await chromium.launch({ headless: !process.env.HEADED, channel: process.env.PLAYWRIGHT_CHANNEL });
const ctx = {};
for (const who of ["instructor", "admin", "student", "patient"]) {
    ctx[who] = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await openPage(who, ctx[who]);
}

// ── Instructor builds the patient's chart ────────────────────────────────────
await step("sign in", "instructor", async (p) => { await signIn(p, EMAILS.instructor, PASSWORD); await nav(p).waitFor(); });
if (UI) await step("create a nursing course", "instructor", async (p) => {
    await go(p, "Courses");
    await p.getByRole("button", { name: "+ Add Course" }).click();
    await p.locator("#course_number").fill(COURSE_NUMBER);
    await p.locator("#crn").fill(RUN);
    await p.locator("#discipline").selectOption("nursing");
    await p.getByRole("button", { name: "Create Course" }).click();
    await p.locator(".course-card").filter({ hasText: COURSE_NUMBER }).first().waitFor();
});
await step("create patient", "instructor", async (p) => {
    await go(p, "Create patient");
    await p.getByLabel("First name *").fill(PATIENT.first);
    await p.getByLabel("Last name *").fill(PATIENT.last);
    await p.getByLabel("Age *").fill("58");
    await p.locator("form").getByRole("button", { name: "Create patient" }).click();
    await p.getByRole("heading", { name: PATIENT_NAME }).waitFor();
    if (db) patientId = (await db.from("patients").select("id").eq("last_name", PATIENT.last).single()).data.id;
});
await step("record vitals", "instructor", async (p) => {
    await tab(p, "Vitals");
    await p.getByRole("button", { name: "+ Record vitals" }).click();
    for (const [label, value] of [["Systolic BP (mmHg)", "128"], ["Diastolic BP (mmHg)", "82"], ["Heart rate (bpm)", "88"],
        ["Resp. rate (/min)", "18"], ["Temperature (°F)", "98.6"], ["SpO₂ (%)", "97"], ["Pain (0-10)", "2"]]) await p.getByLabel(label).fill(value);
    await p.getByRole("button", { name: "Save vitals" }).click();
    await see(p, "1 set on record");
});
await step("order a CBC and enter the result", "instructor", async (p) => {
    await tab(p, "Labs & Imaging");
    await p.getByRole("button", { name: "+ Place Order" }).click();
    await p.locator("#diag-test").selectOption("cbc");
    await p.locator("#diag-indication").fill("E2E: rule out anemia");
    await p.getByRole("button", { name: "Submit Order" }).click();
    await p.getByRole("button", { name: "Enter / Upload Result" }).first().click();
    for (const [name, value] of [["WBC", "7.2"], ["Hemoglobin", "13.5"], ["Hematocrit", "41"], ["Platelets", "250"]]) await p.getByLabel(name, { exact: true }).fill(value);
    await p.getByRole("button", { name: "Save Result" }).click();
    await p.getByRole("button", { name: "Share lab result with patient" }).waitFor();
});
await step("add a medication", "instructor", async (p) => {
    await tab(p, "Medications");
    await p.getByRole("button", { name: "Edit medications" }).click();
    await p.locator("select").filter({ has: p.locator("option", { hasText: "Lisinopril" }) }).selectOption("1");
    await p.getByPlaceholder("10–40").fill("20");
    await p.getByRole("button", { name: "Add", exact: true }).click();
    await p.getByRole("button", { name: "Save medications" }).click();
    await see(p, "Medications saved.");
});
await step("add an ICD-10 diagnosis", "instructor", async (p) => {
    await tab(p, "Diagnoses");
    await p.getByRole("button", { name: "Edit diagnoses" }).click();
    await p.getByLabel("Search ICD-10 diagnoses").fill("I10");
    await p.getByRole("button", { name: /I10/ }).first().click();
    await p.getByRole("button", { name: "Save diagnoses" }).click();
    await see(p, "Diagnoses saved.");
});
await step("send an SBAR referral", "instructor", async (p) => {
    await tab(p, "Referrals");
    await p.getByRole("button", { name: "+ New Referral" }).click();
    await p.getByLabel("Specialty").selectOption("Pharmacy");
    await p.getByLabel("Situation").fill("E2E: review antihypertensive therapy");
    await p.getByLabel("Background").fill("58 y/o with hypertension");
    await p.getByLabel("Assessment").fill("BP 128/82 on lisinopril 20 mg");
    await p.getByLabel("Recommendation").fill("Evaluate and recommend dose changes");
    await p.getByRole("button", { name: "Submit Referral" }).click();
    await see(p, "E2E: review antihypertensive therapy");
});

// ── Student signs in (their name is how the roster and Assign screens list them) ─
const student = {};
await step("sign in", "student", async (p) => {
    await signIn(p, EMAILS.student, PASSWORD);
    await nav(p).waitFor();
    const name = (await p.locator("header span.text-xs.font-medium").first().innerText()).trim();
    const parts = name.split(/\s+/);
    if (parts.length < 2) throw new Error(`The student account needs a first and last name (header shows "${name}")`);
    student.lastFirst = `${parts.slice(1).join(" ")}, ${parts[0]}`;
});

// ── Admin enrolls the student and gives the patient portal access ────────────
await step("sign in", "admin", async (p) => { await signIn(p, EMAILS.admin, PASSWORD); await nav(p).waitFor(); });
if (UI) await step("enroll the student in the course", "admin", async (p) => {
    await openCourse(p);
    await p.getByRole("button", { name: /^Roster( \d+)?$/ }).click();
    await p.locator("#roster-student").selectOption({ label: student.lastFirst });
    await p.getByRole("button", { name: "Enroll student" }).click();
    await see(p, "1 student enrolled");
});
await step("create patient portal access", "admin", async (p) => {
    await openPatientChart(p);
    await tab(p, "Visits");
    await p.getByLabel("Patient sign-in email").fill(PORTAL_EMAIL);
    await p.getByLabel("Temporary password").fill(PORTAL_TEMP);
    await p.getByRole("button", { name: "Create patient portal access" }).click();
    await see(p, "Portal access created", 20000);
});

// ── Instructor shares the lab, sends a prescription alert, assigns the case ─
await step("share the lab result with the patient", "instructor", async (p) => {
    await p.getByRole("button", { name: "Refresh chart" }).click();
    await tab(p, "Labs & Imaging");
    await p.getByRole("button", { name: "Share lab result with patient" }).click();
    await p.getByRole("button", { name: "Stop sharing with patient" }).waitFor();
});
await step("send a prescription alert", "instructor", async (p) => {
    await tab(p, "Medications");
    await p.getByLabel("Saved medication").selectOption("Lisinopril");
    await p.getByLabel("Demo pharmacy").fill("E2E Pharmacy");
    await p.getByRole("button", { name: "Send prescription alert" }).click();
    await see(p, "Prescription alert sent to the patient portal.");
});
if (!UI) await step("setup: create a case template from the patient (API)", null, async () => {
    const { error } = await db.from("patient_templates").insert({
        instructor_id: ids.instructor, course_id: courseId, patient_id: patientId, title: TEMPLATE_TITLE,
        first_name: PATIENT.first, last_name: PATIENT.last, age: 58, chief_complaint: "Headache and high blood pressure",
        student_instructions: "E2E: assess the patient and document a nursing admission assessment.",
        expectations_rubric: "Complete every section of the note.",
    });
    if (error) throw error;
});
if (UI) await step("create a case template from the patient", "instructor", async (p) => {
    await openCourse(p);
    await p.getByRole("button", { name: CASES_TAB }).click();
    await p.getByRole("button", { name: "From Patient" }).click();
    await p.getByPlaceholder("Search by name…").fill(PATIENT.last);
    await p.locator("button.instructor-picker-row").filter({ hasText: PATIENT.last }).first().click();
    await p.getByRole("heading", { name: PATIENT_NAME }).first().waitFor();   // chart pane loaded
    const steps = p.getByRole("tablist", { name: "Setup steps" });
    await p.locator("#title").fill(TEMPLATE_TITLE);
    const course = p.locator("#course_id");
    await course.locator("option", { hasText: COURSE_NUMBER }).waitFor({ state: "attached" });
    if (!await course.inputValue()) finding(p, "Case builder opened from a course doesn't preselect that course (minor: only matters when assigning from outside the course).");
    await course.selectOption({ label: `${COURSE_NUMBER} — CRN ${RUN}` });
    await steps.getByRole("tab", { name: /Scenario/ }).click();
    await p.locator("#chief_complaint").fill("Headache and high blood pressure");
    await p.locator("#student_instructions").fill("E2E: assess the patient and document a nursing admission assessment.");
    await steps.getByRole("tab", { name: /Grading/ }).click();
    await p.locator("#expectations_rubric").fill("Complete every section of the note.");
    await p.getByRole("button", { name: "Create Template" }).click();
    await p.getByRole("button", { name: CASES_TAB }).waitFor({ timeout: 15000 });
    await p.getByRole("button", { name: CASES_TAB }).click();
    await see(p, TEMPLATE_TITLE);
});
await step("assign the case to the student", "instructor", async (p) => {
    await openCourse(p);
    await p.getByRole("button", { name: CASES_TAB }).click();
    await rowButton(p, TEMPLATE_TITLE, "Assign").click();
    await p.getByLabel(student.lastFirst).check();
    await p.getByRole("button", { name: "Assign to 1 Student" }).click();
    // On success the Assign screen closes and the course's case list is back.
    await rowButton(p, TEMPLATE_TITLE, "Assign").waitFor({ timeout: 15000 });
    if (db) {
        const { data } = await db.from("assigned_cases").select("id").eq("student_id", ids.student).eq("course_id", courseId);
        if (!data?.length) throw new Error("No assigned case was created");
    }
});

// ── Student works the case ───────────────────────────────────────────────────
await step("open the case from the Dashboard", "student", async (p) => {
    // The student signed in before the case was assigned; reload, as they would, to get the new case.
    await p.reload();
    await go(p, "Dashboard");
    await rowButton(p, PATIENT.last, /^(Start Case|Continue)$/).click();
    await p.getByRole("tablist", { name: "Chart sections" }).waitFor();
    await tab(p, "Case & Notes");
    await see(p, "E2E: assess the patient");
    await p.getByRole("heading", { name: "Clinical note" }).waitFor();
});
await step("case copy has the chart's lab, medication and referral", "student", async (p) => {
    await tab(p, "Summary");
    await see(p, "Lisinopril");
    await see(p, "Complete Blood Count");
    await tab(p, "Referrals");
    await see(p, "E2E: review antihypertensive therapy");
});
await step("record vitals on the case (range warnings off by default)", "student", async (p) => {
    await tab(p, "Vitals");
    await p.getByRole("button", { name: "+ Record vitals" }).click();
    // Heart rate 130 is above the normal range; the course hasn't turned range warnings on, so nothing says so.
    for (const [label, value] of [["Systolic BP (mmHg)", "132"], ["Diastolic BP (mmHg)", "84"], ["Heart rate (bpm)", "130"]]) await p.getByLabel(label).fill(value);
    await p.getByLabel("Resp. rate (/min)").focus();
    await p.waitForTimeout(300);
    if (await p.getByText("High - confirm value").count()) throw new Error("The form warned about a high value with range warnings off");
    if (await p.getByText("Within range").count()) throw new Error("The form said \"Within range\" with range warnings off");
    await p.getByRole("button", { name: "Save vitals" }).click();
    await see(p, /sets on record/);
    if (await p.locator(".vitals-flag-label").count()) throw new Error("The flowsheet flagged values with range warnings off");
});
await step("send an SBAR referral from the case", "student", async (p) => {
    await tab(p, "Referrals");
    await p.getByRole("button", { name: "+ New Referral" }).click();
    await p.getByLabel("Specialty").selectOption("Physical Therapy");
    await p.getByLabel("Situation").fill("E2E student: gait instability");
    await p.getByLabel("Background").fill("Dizziness on standing");
    await p.getByLabel("Assessment").fill("Unsteady gait");
    await p.getByLabel("Recommendation").fill("Evaluate and treat");
    await p.getByRole("button", { name: "Submit Referral" }).click();
    await see(p, "E2E student: gait instability");
});
const fillNote = async (p, text) => {
    const note = p.getByRole("region", { name: "Clinical note" });
    const boxes = note.locator("textarea, input[type='text']");
    // The note form loads after the tab opens.
    await boxes.first().waitFor({ timeout: 10000 }).catch(() => { throw new Error("No note fields in Case & Notes"); });
    const count = await boxes.count();
    for (let i = 0; i < count; i++) if (await boxes.nth(i).isEditable()) await boxes.nth(i).fill(`${text} (${i + 1})`);
};
await step("write and submit the clinical note", "student", async (p) => {
    await tab(p, "Case & Notes");
    await fillNote(p, "E2E first draft");
    await p.getByRole("button", { name: "Submit for Review" }).click();
    await see(p, "Submitted for instructor review.");
});

// ── Instructor reviews ───────────────────────────────────────────────────────
const openReview = async (p) => {
    await openCourse(p);
    await p.getByRole("button", { name: "Home", exact: true }).click();
    await rowButton(p, PATIENT.last, "Grade").click();
    await p.getByText("Case Review", { exact: true }).waitFor();
};
await step("Case Review shows the student's chart", "instructor", async (p) => {
    await openReview(p);
    await p.getByRole("button", { name: "Chart", exact: true }).click();
    await p.getByRole("tablist", { name: "Chart sections" }).waitFor();
    await tab(p, "Referrals");
    await see(p, "E2E student: gait instability");
    await p.getByRole("button", { name: "Student note", exact: true }).click();
    await see(p, "E2E first draft");
});
await step("score and return for revision", "instructor", async (p) => {
    const scores = p.locator('input[type="number"][max]');
    for (let i = 0; i < await scores.count(); i++) await scores.nth(i).fill("20");
    await p.getByPlaceholder("Leave overall comments for the student…").fill("E2E feedback: expand the assessment.");
    await p.getByRole("button", { name: "Return for Revision" }).click();
    await p.getByText("Case Review", { exact: true }).waitFor({ state: "hidden", timeout: 15000 });
});
await step("student sees the feedback and resubmits", "student", async (p) => {
    await go(p, "Dashboard");
    await rowButton(p, PATIENT.last, "Revise").click();
    await tab(p, "Case & Notes");
    await see(p, "E2E feedback: expand the assessment.");
    await fillNote(p, "E2E revised");
    await p.getByRole("button", { name: "Submit for Review" }).click();
    await see(p, "Submitted for instructor review.");
});
await step("approve and sign off", "instructor", async (p) => {
    await openReview(p);
    await see(p, "E2E revised");
    await p.getByRole("button", { name: "Approve & Sign Off" }).click();
    await p.getByText("Case Review", { exact: true }).waitFor({ state: "hidden", timeout: 15000 });
    await see(p, "1 completed");   // course Home: Cases card
    if (db) {
        const { data } = await db.from("assigned_cases").select("encounter_status").eq("student_id", ids.student).eq("course_id", courseId).single();
        if (data.encounter_status !== "completed") throw new Error(`Case status is ${data.encounter_status}, expected completed`);
    }
});

// ── Course setting: vital range warnings ────────────────────────────────────
await step("turn on vital range warnings in course Settings", "instructor", async (p) => {
    await openCourse(p);
    await p.getByRole("button", { name: "Settings", exact: true }).click();
    const box = p.getByRole("checkbox", { name: /Warn students about vital sign ranges/ });
    if (await box.isChecked()) throw new Error("Range warnings were already on for a new course");
    await box.check();
    await p.waitForTimeout(500);
    await p.reload();
    await openCourse(p);
    await p.getByRole("button", { name: "Settings", exact: true }).click();
    if (!await p.getByRole("checkbox", { name: /Warn students about vital sign ranges/ }).isChecked()) throw new Error("The setting did not save");
});
await step("student's case chart now flags the high heart rate", "student", async (p) => {
    await p.getByRole("button", { name: "Refresh chart" }).click();
    await tab(p, "Vitals");
    await p.locator(".vitals-flag-label").first().waitFor();
    await tab(p, "Summary");
    await see(p, "▲ H");
});

// ── Patient portal ───────────────────────────────────────────────────────────
await step("first sign-in and password change", "patient", async (p) => {
    await signIn(p, PORTAL_EMAIL, PORTAL_TEMP);
    await p.locator("#new-password").fill(PORTAL_NEW);
    await p.locator("#confirm-password").fill(PORTAL_NEW);
    await p.getByRole("button", { name: "Update Password" }).click();
    await see(p, "Prescription alerts", 15000);
});
await step("sees the shared lab and the prescription alert", "patient", async (p) => {
    await see(p, "E2E Pharmacy");
    await p.getByRole("button", { name: "Mark as read" }).first().click();
    await p.getByText("Read", { exact: true }).waitFor();
    await p.getByRole("button", { name: "Lab Results", exact: true }).click();
    await see(p, "Complete Blood Count");
});

// ── Admin audit log ──────────────────────────────────────────────────────────
await step("Audit Log shows the patient's activity", "admin", async (p) => {
    await go(p, "Audit Log");
    await p.getByPlaceholder("Patient's name").fill(PATIENT.last);
    // One search per action, so a busy first page can't hide one of them.
    for (const action of ["VIEW", "INSERT", "UPDATE"]) {
        await p.locator('select[name="action"]').selectOption(action);
        await p.getByRole("button", { name: "Search", exact: true }).click();
        await p.locator("table.audit-table tbody tr").filter({ hasText: action }).filter({ hasText: PATIENT.last }).first()
            .waitFor({ timeout: 10000 }).catch(() => { throw new Error(`No ${action} entry for the patient`); });
    }
});
await step("Sign-ins shows the patient's sign-in", "admin", async (p) => {
    await p.getByRole("tab", { name: "Sign-ins" }).click();
    await p.getByPlaceholder("Name or email").fill(PORTAL_EMAIL);
    await p.getByRole("button", { name: "Search", exact: true }).click();
    await p.locator("table.audit-table").getByText("Sign-in").first().waitFor();
});

await browser.close();

const counts = { PASS: 0, FAIL: 0, SKIP: 0 };
for (const r of results) counts[r.status]++;
const md = [`# Live E2E flows`, ``, `Run ${RUN} · patient "${PATIENT_NAME}" · course "${COURSE_NUMBER}" · ${new Date().toLocaleString()}`, ``,
    `**${counts.PASS} passed, ${counts.FAIL} failed, ${counts.SKIP} skipped.**`, ``,
    `| # | Result | Who | Step | Problem | Warnings | Screenshot |`, `|---|---|---|---|---|---|---|`,
    ...results.map((r, i) => `| ${i + 1} | ${r.status} | ${r.who ?? "setup"} | ${r.name} | ${(r.error ?? r.note ?? "").replace(/\|/g, "\\|")} | ${(r.warnings ?? []).join("<br>").replace(/\|/g, "\\|")} | ${r.screenshot ?? ""} |`)].join("\n");
await writeFile(new URL("report.md", OUT), md + "\n");
await writeFile(new URL("report.json", OUT), JSON.stringify(results, null, 2));
console.log(`\n${counts.PASS} passed, ${counts.FAIL} failed, ${counts.SKIP} skipped. Report: .cache/${UI ? "e2e-flows-ui" : "e2e-flows"}/report.md`);
