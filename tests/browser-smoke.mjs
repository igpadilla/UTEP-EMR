import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import { openAccountGroup, openAccountPage } from "./account-navigation.mjs";
import { createServer } from "../frontend/node_modules/vite/dist/node/index.js";



// Run the real React app against an intercepted API; never touch a live project.
const root = fileURLToPath(new URL("../frontend", import.meta.url));
const artifacts = fileURLToPath(new URL("../.cache/verification/", import.meta.url));
await mkdir(artifacts, { recursive: true });
const server = await createServer({ root, configFile: `${root}/vite.config.js`,
    define: {
        "import.meta.env.VITE_SUPABASE_URL": JSON.stringify("http://127.0.0.1:54321"),
        "import.meta.env.VITE_SUPABASE_ANON_KEY": JSON.stringify("test-anon-key"),
    },
    server: { host: "127.0.0.1", port: 5189, strictPort: true },
});



let browser, page;

try {
    await server.listen();
    browser = await chromium.launch({ headless: true,
        channel: process.env.PLAYWRIGHT_CHANNEL || (process.platform === "win32" ? "msedge" : undefined),
    });
    page = await browser.newPage({ viewport: { width: 1366, height: 1000 } });
    await page.clock.install();
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.setDefaultTimeout(10000);
    let accountActive = true;
    let accountType = "admin";
    let profileUnavailable = false;
    let authUnavailable = false;
    let sessionMissing = false;
    let profileChecks = 0;
    let enrolled = false;
    let creationCalls = 0;
    let gradeSaved;
    const listRequests = [];
    const students = Array.from({ length: 31 }, (_, i) => ({
        user_id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
        first_name: "Student", last_name: String(i + 1).padStart(2, "0"),
        email: `student${i + 1}@example.edu`, active: i % 2 === 0,
    }));
    const course = { id:"22222222-2222-4222-8222-222222222222", course_number:"P", crn:"1", discipline:null,
        instructor_id:"11111111-1111-4111-8111-111111111111", profiles:{first_name:"Course",last_name:"Instructor"} };
    let roster = [students[0]];
    const enrollmentRequests = [];
    const criteria = [{ key: "complaint", label: "Chief complaint", maxPoints: 2 }, { key: "history", label: "History", maxPoints: 8 }];
    const assigned = { id: "case-1", course_id: course.id, encounter_status: "pending review", assigned_at: "2026-10-01",
        encounter_notes: "Student clinical findings", patient_snapshot: {}, rubric_scores: {},
        patient_templates: { first_name: "Test", last_name: "Patient", chief_complaint: "Follow-up",
            rubric_criteria: criteria, expectations_rubric: "Reference guide for the existing review workflow" },
        profiles: { first_name: "Student", last_name: "One" },
    };
    const user = { id: "11111111-1111-4111-8111-111111111111", email: "admin@example.edu", role: "authenticated", aud: "authenticated", user_metadata: {}, app_metadata: {} };
    const jwt = `${Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url")}.${Buffer.from(JSON.stringify({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600, role: "authenticated" })).toString("base64url")}.test`;
    await page.route("http://127.0.0.1:54321/**", async (route) => {
        const request = route.request(), url = new URL(request.url());
        const reply = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
        if (url.pathname.endsWith('/rpc/has_permission')) return reply(true);
        if (url.pathname.endsWith('/rpc/log_record_view')) return reply(null);
        if (url.pathname.endsWith('/rpc/get_phi_audit_log')) return reply([]);
        if (url.pathname.endsWith('/simulation_participants')) return reply([]);
        if (['course_announcements','simulations'].some((table)=>url.pathname.endsWith(`/${table}`))) return reply([]);
        if (url.pathname.endsWith('/rpc/get_course_student_emails')) return reply(roster.map((row)=>({user_id:row.user_id,email:row.email})));
        if (url.pathname.endsWith("/token")) return reply({ access_token: jwt, refresh_token: "test-refresh", token_type: "bearer", expires_in: 3600, user });
        if (url.pathname.endsWith("/user")) {
            if (sessionMissing) return reply({ error_code: "session_not_found", message: "Session not found" }, 401);
            if (authUnavailable) return reply({ message: "Temporary auth service failure" }, 503);
            return reply(user);
        }
        if (url.pathname.endsWith("/logout")) return reply({});
        if (url.pathname.endsWith("/profiles")) {
            if (url.searchParams.get("account_type") === "eq.student") return reply(students.filter((student) => student.active));
            profileChecks++;
            if (profileUnavailable === "network") return route.abort("internetdisconnected");
            if (profileUnavailable) return reply({ message: "Temporary profile service failure" }, 503);
            return reply({ user_id: user.id, first_name: "Test", last_name: "User", account_type: accountType, active: accountActive });
        }
        if (url.pathname.endsWith("/courses")) return reply(url.searchParams.has("id") ? course : [course]);
        if (url.pathname.endsWith("/course_enrollments")) {
            if (request.method() === "DELETE") {
                const studentId = url.searchParams.get("student_id")?.replace("eq.", "");
                roster = roster.filter((student) => student.user_id !== studentId);
                return reply([{id:"removed-enrollment"}]);
            }
            return reply(roster.map((student) => ({ student_id:student.user_id,profiles:student })));
        }
        if (["roles", "profile_roles"].some((table) => url.pathname.endsWith(`/${table}`))) return reply([]);
        if (url.pathname.endsWith("/manage-students")) {
            if (request.method() === "PATCH") {
                const body = request.postDataJSON();
                const student = students.find((s) => s.user_id === body.userId);
                if ("active" in body) student.active = body.active;
                return reply({ student });
            }
            listRequests.push(url.searchParams);
            let matches = students.filter((student) => {
                const search = (url.searchParams.get("search") || "").toLowerCase();
                const status = url.searchParams.get("status");
                return `${student.first_name} ${student.last_name} ${student.email}`.toLowerCase().includes(search)
                    && (status === "all" || student.active === (status === "active"));
            });
            const pageNumber = Math.min(Number(url.searchParams.get("page")), Math.max(1, Math.ceil(matches.length / 25)));
            return reply({ students: matches.slice((pageNumber - 1) * 25, pageNumber * 25), page: pageNumber, total: matches.length, pageSize: 25 });
        }
        if (url.pathname.endsWith("/create-student")) {
            creationCalls++;
            const data = request.postDataJSON();
            const id = `created-student-${students.length}`;
            students.push({user_id:id,first_name:data.firstName,last_name:data.lastName,email:data.email,active:true});
            return reply({ student: { id, ...data } }, 201);
        }
        if (url.pathname.endsWith("/enroll-in-course")) {
            const body = request.postDataJSON();
            enrollmentRequests.push(body);
            if (!enrolled) { enrolled = true; return reply({ error: "Test enrollment unavailable" }, 500); }
            const student = students.find((student) => student.user_id === body.studentId);
            if (student && !roster.some((row) => row.user_id === student.user_id)) roster.push(student);
            return reply({ enrolled: true });
        }
        if (url.pathname.endsWith("/rpc/my_live_patient_access")) return reply({ read: false, register: false, schedule: false, checkIn: false });
        if (url.pathname.endsWith("/patient_templates")) return reply([]);
        if (url.pathname.endsWith("/assigned_cases")) {
            if (request.method() === "PATCH") {
                gradeSaved = request.postDataJSON();
                Object.assign(assigned, gradeSaved);
                return reply(assigned);
            }
            return reply([assigned]);
        }
        if (url.pathname.endsWith("/audit_logs")) return reply([]);
        throw new Error(`Unexpected test API request: ${request.method()} ${url.pathname}`);
    });
    await page.goto("http://127.0.0.1:5189");
    await page.getByLabel("Email", { exact: true }).fill("admin@example.edu");
    await page.getByLabel("Password", { exact: true }).fill("test-password");
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    await page.getByRole("heading", { name: "Audit Log", exact: true }).waitFor();
    await page.evaluate(() => { document.documentElement.style.fontSize = "150%"; });
    for (const role of ["Instructor", "Student", "Admin"]) {
        await openAccountPage(page, "Create", role);
        const fields = page.getByRole("region", { name: `Create ${role} Account` }).getByRole("textbox");
        await fields.first().waitFor();
        assert.ok(await fields.evaluateAll((inputs) => inputs.length >= 3 && inputs.every((input) => {
            const style = getComputedStyle(input);
            const innerHeight = input.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
            return innerHeight + 1 >= parseFloat(style.lineHeight);
        })), `${role} creation fields must fit larger text`);
    }
    await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
    await openAccountPage(page, "Management", "Student");
    assert.equal(await page.getByLabel("First Name", { exact: true }).count(), 0);
    assert.equal(await page.getByLabel("CSV or XML data").count(), 0);
    await page.getByText("Page 1 of 2").waitFor();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByText("Page 2 of 2").waitFor();
    await page.getByLabel("Search by name or email").fill("student31@example.edu");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByText("1 matching student", { exact: true }).waitFor();
    assert.equal(listRequests.at(-1).get("page"), "1");
    await page.getByRole("button", { name: "Deactivate", exact: true }).click();
    await page.getByRole("button", { name: "Confirm", exact: true }).click();
    await page.getByText("Student deactivated. Their existing work has been kept.").waitFor();
    await page.getByRole("button", { name: "Reactivate", exact: true }).click();
    await page.getByText("Student reactivated. They can sign in again.").waitFor();
    await page.getByLabel("Account status", { exact: true }).selectOption("inactive");
    await page.getByText("No students match your search or status filter.").waitFor();
    await page.getByRole("button", { name: "Clear filters", exact: true }).click();
    await page.getByText("Page 1 of 2").waitFor();
    console.log("PASS: directory pagination, search, filters, deactivation, and reactivation");

    await openAccountPage(page, "Create", "Student");
    assert.equal(await page.getByRole("heading", { name: "Student Accounts", exact: true }).count(), 0);
    await page.getByLabel("First Name", { exact: true }).fill("   ");
    await page.getByLabel("Last Name", { exact: true }).fill("Smith");
    await page.getByLabel("Email", { exact: true }).fill("ana@example.edu");
    await page.getByRole("button", { name: "Create Student", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "First and last names" }).waitFor();
    assert.equal(creationCalls, 0);

    await page.getByLabel("First Name", { exact: true }).fill("New");
    await page.getByLabel("Last Name", { exact: true }).fill("Student");
    await page.getByLabel("Email", { exact: true }).fill("new.student@example.edu");
    assert.equal(await page.getByLabel("Temporary Password", { exact: true }).inputValue(), "NStudent2026!UTEP");
    await page.getByRole("button", { name: "Create Student", exact: true }).click();
    await page.getByRole("heading", { name: "Student management", exact: true }).waitFor();
    await page.getByRole("status").filter({hasText:"New Student was created successfully."}).waitFor();
    await page.getByLabel("Search by name or email").fill("new.student@example.edu");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByRole("cell", { name: "new.student@example.edu", exact: true }).waitFor();
    assert.equal(await page.getByLabel("First Name", { exact: true }).count(), 0);
    creationCalls = 0;
    await openAccountPage(page, "Create", "Student");

    await page.getByLabel("CSV or XML data").fill("Ana Smith,invalid,P,1");
    await page.getByRole("button", { name: "Run Bulk Import", exact: true }).click();
    await page.getByText("Row 1: Enter a valid email address.").waitFor();
    assert.equal(creationCalls, 0);
    const xml = '<students><student><fullName>Ana Smith</fullName><email>ana@example.edu</email><courseNumber>P</courseNumber><crn>1</crn></student></students>';
    const xmlChecks = await page.evaluate(async (input) => {
        const {parseStudentXml} = await import('/src/lib/studentImport.js');
        return [
            parseStudentXml(input.replace('Ana Smith','Ana &amp; Maria Smith')),
            parseStudentXml('<students><student>'),
            parseStudentXml('<!DOCTYPE students [<!ENTITY private SYSTEM "file:///private">]><students/>'),
            parseStudentXml(input.replace('</student>', '<email>extra@example.edu</email></student>')),
            parseStudentXml(input.replace('</students>',input.match(/<student>.*<\/student>/)[0]+'</students>')),
        ];
    },xml);
    assert.equal(xmlChecks[0].rows[0].firstName,'Ana');
    assert.equal(xmlChecks[0].rows[0].lastName,'& Maria Smith');
    assert.ok(xmlChecks.slice(1).every((result)=>result.errors.length));
    await page.getByLabel('Choose roster file',{exact:true}).setInputFiles({name:'class.xml',mimeType:'application/xml',buffer:Buffer.from(xml)});
    await page.getByLabel('CSV or XML data',{exact:true}).filter({hasText:''}).waitFor();
    await page.waitForFunction((input)=>document.getElementById('bulk-data').value===input,xml);
    await page.getByRole("button", { name: "Run Bulk Import", exact: true }).click();
    await page.getByRole("cell").filter({ hasText: "Account created; enrollment failed" }).waitFor();
    assert.equal(await page.locator(".student-import-credentials code").count(), 1);
    const password = await page.locator(".student-import-credentials code").textContent();
    await page.getByRole("button", { name: "Retry unfinished rows", exact: true }).click();
    await page.getByText("Account created and enrolled", { exact: true }).waitFor();
    assert.equal(creationCalls, 1);
    assert.equal(await page.locator(".student-import-credentials code").textContent(), password);
    await page.screenshot({ path: `${artifacts}/student-management-desktop.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${artifacts}/student-management-mobile.png`, fullPage: true });
    await page.setViewportSize({ width: 1366, height: 1000 });
    console.log("PASS: validation, CSV errors, retained credentials, and enrollment-only retry");

    await page.getByRole("button", { name: "Courses", exact: true }).click();
    await page.getByText("P", { exact: true }).click();
    await page.getByRole("button", { name:/^Roster\b/ }).click();
    await page.getByLabel("Student to enroll",{exact:true}).selectOption(students[2].user_id);
    await page.getByRole("button",{name:"Enroll student",exact:true}).click();
    await page.getByText("03, Student",{exact:true}).waitFor();
    assert.equal(enrollmentRequests.at(-1).courseId, course.id);
    await page.getByRole("button",{name:"Remove",exact:true}).last().click();
    await page.getByText("03, Student",{exact:true}).waitFor({state:"hidden"});
    await page.getByRole("button", { name: "Import Roster (CSV/XML)", exact: true }).click();
    enrolled = false;
    const beforeCourseImport = creationCalls;
    await page.getByLabel("CSV or XML data").fill("Wrong Course,wrong@example.edu,OTHER,2");
    await page.getByRole("button",{name:"Run Bulk Import",exact:true}).click();
    await page.getByRole("alert").filter({hasText:"Use course P, CRN 1"}).waitFor();
    assert.equal(creationCalls,beforeCourseImport);
    await page.getByLabel('Choose roster file',{exact:true}).setInputFiles({name:'class.csv',mimeType:'text/csv',buffer:Buffer.from('Ana Jones,ana.jones@example.edu,P,1')});
    await page.waitForFunction(()=>document.getElementById('bulk-data').value==='Ana Jones,ana.jones@example.edu,P,1');
    await page.getByRole("button", { name: "Run Bulk Import", exact: true }).click();
    await page.getByRole("cell").filter({ hasText: "Account created; enrollment failed" }).waitFor();
    const coursePassword = await page.locator(".student-import-credentials code").textContent();
    await page.getByRole("button", { name: "Retry unfinished rows", exact: true }).click();
    await page.getByText("Account created and enrolled", { exact: true }).waitFor();
    assert.equal(creationCalls, beforeCourseImport + 1);
    assert.equal(await page.locator(".student-import-credentials code").textContent(), coursePassword);
    assert.equal(enrollmentRequests.at(-1).courseId, course.id);
    assert.ok(await page.getByRole("button", { name: "Start a new import", exact: true }).isVisible());
    await page.screenshot({path:`${artifacts}/admin-roster.png`,fullPage:true});
    console.log("PASS: admin enrolls/removes students and course roster import stays open with the correct course and retained passwords");

    // Cases belong to instructors; admins manage accounts and courses.
    assert.equal(await page.getByRole("button", { name:/^Case Management/ }).count(), 0);
    accountType = "instructor";
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    for (const group of ["Management", "Create"]) {
        const menu = await openAccountGroup(page, group);
        await menu.getByRole("button", { name: "Student", exact: true }).waitFor({ state: "hidden" });
        assert.deepEqual(await menu.getByRole("button").allInnerTexts(), ["Patient"]);
    }
    assert.equal(await page.getByRole("button",{name:"Remove",exact:true}).count(),0);
    assert.equal(await page.getByRole("button",{name:"Enroll student",exact:true}).count(),0);
    await page.getByText("01, Student",{exact:true}).waitFor();
    await page.screenshot({path:`${artifacts}/instructor-roster.png`,fullPage:true});
    await page.getByRole("button",{name:"Dashboard",exact:true}).click();
    assert.equal(await page.getByRole("button",{name:/^Student Accounts/}).count(),0);

    // An old open admin page also stops showing the account forms after a role change
    accountType = "admin";
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await openAccountPage(page, "Create", "Student");
    await page.getByRole("button",{name:"Create Student",exact:true}).waitFor();
    accountType = "instructor";
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.getByRole("button",{name:"Create Student",exact:true}).waitFor({state:"hidden"});
    assert.equal(await page.getByLabel("CSV or XML data").count(),0);
    await page.getByRole("button", { name: "Courses", exact: true }).click();
    await page.getByText("P", { exact: true }).click();
    await page.getByRole("button", { name: /^Cases\b/ }).click();
    await page.getByRole("row").filter({ hasText: "Follow-up" }).click();
    console.log("PASS: instructors keep rosters and case management but cannot open student forms, import or change enrollment");
    await page.getByRole("button", { name: "Grade", exact: true }).click();
    await page.getByText("Reference guide for the existing review workflow").waitFor();
    await page.getByLabel("Chief complaint", { exact: true }).fill("3");
    await page.getByLabel("History", { exact: true }).fill("7");
    await page.getByRole("button", { name: "Approve & Sign Off", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "Enter a score from 0 to 2" }).waitFor();
    assert.equal(gradeSaved, undefined);
    await page.getByLabel("Chief complaint", { exact: true }).fill("1.5");
    await page.screenshot({ path: `${artifacts}/grading-desktop.png`, fullPage: true });
    await page.getByRole("button", { name: "Approve & Sign Off", exact: true }).click();
    await page.getByRole("button", { name: "View", exact: true }).waitFor();
    assert.equal(gradeSaved.score, 8.5);
    assert.equal(gradeSaved.max_score, 10);
    console.log("PASS: reference guide, score bounds, and correct custom-rubric denominator");

    accountActive = false;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.getByText("Your account is inactive.", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Sign In", exact: true }).waitFor();
    assert.equal(await page.getByRole("complementary", { name: "Primary navigation" }).count(), 0);
    assert.deepEqual(pageErrors, []);
    console.log("PASS: an already-open app signs out a deactivated account on focus; no browser errors");

    accountActive = true;
    accountType = "student";
    assigned.encounter_status = "in progress";
    await page.getByLabel("Email", { exact: true }).fill("student@example.edu");
    await page.getByLabel("Password", { exact: true }).fill("test-password");
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    await page.getByRole("button", { name: "Assigned Cases", exact: true }).click();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const draft = page.getByPlaceholder("Document your clinical reasoning, findings, assessment, and plan…");
    const note = "Unsaved student note that must survive a connection failure";
    await draft.fill(note);
    const originalDraft = await draft.elementHandle();
    const warning = page.getByRole("status").filter({ hasText: "Unable to check your account right now" });

    profileUnavailable = "network";
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await warning.waitFor();
    assert.equal(await draft.inputValue(), note);
    assert.ok(await originalDraft.evaluate((element) => element.isConnected), "The note editor must not unmount");
    profileUnavailable = false;
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await warning.waitFor({ state: "hidden" });
    assert.equal(await draft.inputValue(), note);

    profileUnavailable = true;
    const beforeInterval = profileChecks;
    await page.clock.fastForward(60_000);
    await warning.waitFor();
    assert.ok(profileChecks > beforeInterval);
    assert.equal(await draft.inputValue(), note);
    profileUnavailable = false;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await warning.waitFor({ state: "hidden" });

    authUnavailable = true;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await warning.waitFor();
    assert.equal(await draft.inputValue(), note);
    authUnavailable = false;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await warning.waitFor({ state: "hidden" });
    assert.equal(await draft.inputValue(), note);
    assert.ok(await originalDraft.evaluate((element) => element.isConnected));
    console.log("PASS: focus, visibility, and timed account checks preserve a student's unsaved note through profile/auth failures and recovery");

    sessionMissing = true;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.getByRole("button", { name: "Sign In", exact: true }).waitFor();
    assert.equal(await draft.count(), 0);
    assert.deepEqual(pageErrors, []);
    console.log("PASS: a confirmed missing session still removes protected content and returns to sign-in");

    sessionMissing = false;
    profileUnavailable = true;
    await page.getByLabel("Email", { exact: true }).fill("student@example.edu");
    await page.getByLabel("Password", { exact: true }).fill("test-password");
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "Unable to load your account" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Assigned Cases", exact: true }).count(), 0);
    profileUnavailable = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByRole("button", { name: "Continue", exact:true }).waitFor();
    assert.deepEqual(pageErrors, []);
    console.log("PASS: initial account-load errors still block protected pages until a successful retry");
} catch (error) {
    if (page) await page.screenshot({ path: `${artifacts}/failure.png`, fullPage: true }).catch(() => {});
    console.error(error);
    throw error;
} finally {
    await browser?.close();
    await server.close();
}
