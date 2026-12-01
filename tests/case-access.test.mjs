// Replays every migration into an empty database, then checks who can do what
// on assigned cases as a real signed-in student, instructor, or admin would.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const MIGRATIONS = new URL("../supabase/migrations/", import.meta.url);

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const TEACHER = "00000000-0000-4000-8000-00000000000b";
const OTHER_TEACHER = "00000000-0000-4000-8000-00000000000e";
const NURSE_STUDENT = "00000000-0000-4000-8000-00000000000c";
const PT_STUDENT = "00000000-0000-4000-8000-00000000000d";
const NURSING_COURSE = "30000000-0000-4000-8000-000000000001";
const PT_COURSE = "30000000-0000-4000-8000-000000000002";
const TEMPLATE = "10000000-0000-4000-8000-000000000001";
const NURSE_CASE = "20000000-0000-4000-8000-000000000001";
const PT_CASE = "20000000-0000-4000-8000-000000000002";
const PATIENT = "40000000-0000-4000-8000-000000000001";

async function setup() {
    const db = new PGlite();
    await db.exec(`
        create role anon; create role authenticated; create role service_role;
        create schema auth;
        create table auth.users(id uuid primary key, email text, encrypted_password text,
                                raw_app_meta_data jsonb, raw_user_meta_data jsonb);
        create function auth.uid() returns uuid language sql stable as
            $$ select nullif(current_setting('test.user_id', true), '')::uuid $$;
        grant usage on schema auth, public to authenticated;
        grant execute on function auth.uid() to authenticated;
        alter default privileges in schema public grant all on tables to authenticated;
    `);
    const files = (await readdir(MIGRATIONS)).filter((f) => f.endsWith(".sql")).sort();
    for (const file of files) await db.exec(await readFile(new URL(file, MIGRATIONS), "utf8"));

    await db.exec(`
        insert into auth.users values ('${ADMIN}','a@x'),('${TEACHER}','t@x'),('${OTHER_TEACHER}','o@x'),
            ('${NURSE_STUDENT}','n@x'),('${PT_STUDENT}','p@x');
        update profiles set account_type = 'admin' where user_id = '${ADMIN}';
        update profiles set account_type = 'instructor' where user_id in ('${TEACHER}','${OTHER_TEACHER}');
        insert into courses(id, instructor_id, course_number, crn, discipline) values
            ('${NURSING_COURSE}','${TEACHER}','NURS 1','1','nursing'),
            ('${PT_COURSE}','${TEACHER}','PT 1','2','physical_therapy');
        insert into course_enrollments(course_id, student_id, enrolled_by) values
            ('${NURSING_COURSE}','${NURSE_STUDENT}','${ADMIN}'),
            ('${PT_COURSE}','${PT_STUDENT}','${ADMIN}');
        insert into patient_templates(id, instructor_id, first_name, last_name, age, chief_complaint, hidden_diagnosis, traps, answer_key)
            values ('${TEMPLATE}','${TEACHER}','Maria','G',58,'chest pain','NSTEMI','[{"t":"trap"}]','Order troponin and ECG');
        -- Cases an admin assigned before admins lost that right; the course instructor manages them through the course.
        insert into assigned_cases(id, template_id, student_id, assigned_by, course_id, patient_snapshot) values
            ('${NURSE_CASE}','${TEMPLATE}','${NURSE_STUDENT}','${ADMIN}','${NURSING_COURSE}','{"first_name":"Maria","traps":[1],"rubric_criteria":[1],"answer_key":"secret"}'),
            ('${PT_CASE}','${TEMPLATE}','${PT_STUDENT}','${ADMIN}','${PT_COURSE}','{"first_name":"Maria"}');
        insert into patients(id, first_name, last_name, age) values ('${PATIENT}','John','Doe',45);
    `);
    return db;
}

// Run one statement as a signed-in user. Returns rows, or throws the database error.
async function as(db, userId, sql) {
    await db.exec(`set test.user_id = '${userId}'; set role authenticated;`);
    try {
        return (await db.query(sql)).rows;
    } finally {
        await db.exec("reset role;");
    }
}

test("students work only on their own open case and cannot grade it", async () => {
    const db = await setup();
    try {
        await as(db, NURSE_STUDENT, `update assigned_cases set encounter_status = 'in progress' where id = '${NURSE_CASE}'`);
        await as(db, NURSE_STUDENT, `update assigned_cases set encounter_notes = 'draft' where id = '${NURSE_CASE}'`);

        await assert.rejects(as(db, NURSE_STUDENT, `update assigned_cases set score = 100 where id = '${NURSE_CASE}'`), /only change their case notes/);
        await assert.rejects(as(db, NURSE_STUDENT, `update assigned_cases set encounter_status = 'completed' where id = '${NURSE_CASE}'`), /start or submit/);

        // The other student cannot see or touch this case.
        assert.equal((await as(db, PT_STUDENT, `update assigned_cases set encounter_notes = 'x' where id = '${NURSE_CASE}' returning id`)).length, 0);

        await as(db, NURSE_STUDENT, `update assigned_cases set encounter_status = 'pending review', encounter_notes = 'final' where id = '${NURSE_CASE}'`);
        await assert.rejects(as(db, NURSE_STUDENT, `update assigned_cases set encounter_notes = 'late edit' where id = '${NURSE_CASE}'`), /submitted/);

        // The course instructor grades it even though the admin assigned it.
        const graded = await as(db, TEACHER, `update assigned_cases set score = 90, encounter_status = 'completed' where id = '${NURSE_CASE}' returning score`);
        assert.equal(Number(graded[0].score), 90);
        assert.equal((await as(db, OTHER_TEACHER, `select id from assigned_cases`)).length, 0);
    } finally {
        await db.close();
    }
});

test("students never see the answer key", async () => {
    const db = await setup();
    try {
        assert.equal((await as(db, NURSE_STUDENT, `select hidden_diagnosis, answer_key from patient_templates`)).length, 0);
        const [tpl] = await as(db, TEACHER, `select answer_key from patient_templates where id = '${TEMPLATE}'`);
        assert.equal(tpl.answer_key, "Order troponin and ECG");
        const [row] = await as(db, NURSE_STUDENT, `select patient_snapshot from assigned_cases where id = '${NURSE_CASE}'`);
        assert.deepEqual(row.patient_snapshot, { first_name: "Maria" });
    } finally {
        await db.close();
    }
});

test("cases go only to enrolled students, one open copy per template", async () => {
    const db = await setup();
    
    try {
        const assign = (student, course) => as(db, TEACHER, `insert into assigned_cases(template_id, student_id, assigned_by, course_id)
            values ('${TEMPLATE}','${student}','${TEACHER}','${course}') returning id`);
        await assert.rejects(assign(PT_STUDENT, NURSING_COURSE), /row-level security/);   // not enrolled there
        await assert.rejects(assign(NURSE_STUDENT, NURSING_COURSE), /row-level security/); // already has this case
        await db.exec(`update assigned_cases set is_archived = true where id = '${NURSE_CASE}'`);
        assert.equal((await assign(NURSE_STUDENT, NURSING_COURSE)).length, 1);
        await assert.rejects(as(db, OTHER_TEACHER, `insert into assigned_cases(template_id, student_id, assigned_by, course_id)
            values ('${TEMPLATE}','${PT_STUDENT}','${OTHER_TEACHER}','${PT_COURSE}')`), /row-level security/);
    } finally {
        await db.close();
    }
});

test("vitals follow the case's course discipline, not a global role", async () => {
    const db = await setup();
    try {
        const record = (student, caseId) => as(db, student,
            `insert into vital_sign_sets(assigned_case_id, heart_rate) values ('${caseId}', 80) returning id`);
        // Neither student has a profile_roles row; the Nursing course grants vitals.write, PT does not.
        assert.equal((await record(NURSE_STUDENT, NURSE_CASE)).length, 1);
        await assert.rejects(record(PT_STUDENT, PT_CASE), /row-level security/);
        await assert.rejects(record(PT_STUDENT, NURSE_CASE), /row-level security/);
        assert.equal((await as(db, TEACHER, `select id from vital_sign_sets`)).length, 1);
        assert.equal((await as(db, PT_STUDENT, `select id from vital_sign_sets`)).length, 0);

        // Vitals close when the case is submitted and open again when the instructor returns it.
        await db.exec(`set test.user_id = ''; update assigned_cases set encounter_status = 'pending review' where id = '${NURSE_CASE}'`); // as the system, not a signed-in user
        await assert.rejects(record(NURSE_STUDENT, NURSE_CASE), /row-level security/);
        await db.exec(`set test.user_id = ''; update assigned_cases set encounter_status = 'revision_requested' where id = '${NURSE_CASE}'`); // as the system, not a signed-in user
        assert.equal((await record(NURSE_STUDENT, NURSE_CASE)).length, 1);
    } finally {
        await db.close();
    }
});

test("live patients, referrals and audit logs are scoped", async () => {
    const db = await setup();
    try {
        assert.equal((await as(db, NURSE_STUDENT, `select id from patients`)).length, 0);
        assert.equal((await as(db, NURSE_STUDENT, `update patients set diagnoses = '[{"code":"I10"}]' where id = '${PATIENT}' returning id`)).length, 0);
        assert.equal((await as(db, TEACHER, `select id from patients`)).length, 1);
        await assert.rejects(as(db, NURSE_STUDENT, `insert into visits(patient_id, created_by) values ('${PATIENT}','${NURSE_STUDENT}')`), /row-level security/);
        await assert.rejects(as(db, TEACHER, `insert into visits(patient_id, created_by) values ('${PATIENT}','${ADMIN}')`), /row-level security/);
        assert.equal((await as(db, TEACHER, `insert into visits(patient_id, created_by) values ('${PATIENT}','${TEACHER}') returning id`)).length, 1);

        await as(db, NURSE_STUDENT, `insert into referrals(case_id, referring_user_id, target_discipline, reason)
            values ('${NURSE_CASE}','${NURSE_STUDENT}','pharmacy','meds')`);
        assert.equal((await as(db, PT_STUDENT, `select id from referrals`)).length, 0);
        assert.equal((await as(db, PT_STUDENT, `update referrals set status = 'cancelled' returning id`)).length, 0);
        assert.equal((await as(db, TEACHER, `select id from referrals`)).length, 1);

        await as(db, NURSE_STUDENT, `insert into audit_logs(case_id, actor_id, action_type) values ('${NURSE_CASE}','${NURSE_STUDENT}','NOTES_SAVED')`);
        await assert.rejects(as(db, NURSE_STUDENT, `insert into audit_logs(case_id, actor_id, action_type)
            values ('${NURSE_CASE}','${NURSE_STUDENT}','CASE_SIGNED_OFF')`), /row-level security/);
        await as(db, TEACHER, `insert into audit_logs(case_id, actor_id, action_type) values ('${NURSE_CASE}','${TEACHER}','CASE_SIGNED_OFF')`);
    } finally {
        await db.close();
    }
});

test("clinical notes: student drafts and submits, instructor finalizes", async () => {
    const db = await setup();
    try {
        const [note] = await as(db, NURSE_STUDENT, `insert into clinical_notes(assigned_case_id, author_id, discipline, note_type)
            values ('${NURSE_CASE}','${NURSE_STUDENT}','nursing','admission') returning note_id`);
        const id = note.note_id;
        await assert.rejects(as(db, NURSE_STUDENT, `update clinical_notes set status = 'final' where note_id = '${id}'`), /row-level security/);
        await as(db, NURSE_STUDENT, `update clinical_notes set status = 'pending_review' where note_id = '${id}'`);
        assert.equal((await as(db, NURSE_STUDENT, `update clinical_notes set note_data = '{"x":1}' where note_id = '${id}' returning note_id`)).length, 0);
        assert.equal((await as(db, PT_STUDENT, `select note_id from clinical_notes`)).length, 0);
        assert.equal((await as(db, TEACHER, `update clinical_notes set status = 'final', reviewed_by = '${TEACHER}' where note_id = '${id}' returning status`))[0].status, "final");
    } finally {
        await db.close();
    }
});

test("only admins change enrollments while instructors keep their rosters and grading", async () => {
    const db = await setup();
    try {
        // The admin enrolled these students; the course owner still sees them.
        assert.equal((await as(db, TEACHER, `select id from course_enrollments`)).length, 2);
        assert.equal((await as(db, OTHER_TEACHER, `select id from course_enrollments`)).length, 0);
        await assert.rejects(as(db, OTHER_TEACHER, `insert into course_enrollments(course_id, student_id, enrolled_by)
            values ('${NURSING_COURSE}','${PT_STUDENT}','${OTHER_TEACHER}')`), /row-level security/);
        await assert.rejects(as(db, TEACHER, `insert into course_enrollments(course_id, student_id, enrolled_by)
            values ('${NURSING_COURSE}','${PT_STUDENT}','${TEACHER}')`), /row-level security/);
        assert.equal((await as(db, TEACHER, `delete from course_enrollments where course_id='${NURSING_COURSE}' returning id`)).length, 0);
        assert.equal((await as(db, TEACHER, `update course_enrollments set course_id='${PT_COURSE}' returning id`)).length, 0);
        // Only admins manage courses, so an instructor's delete removes nothing.
        assert.equal((await as(db, TEACHER, `delete from courses where id='${NURSING_COURSE}' returning id`)).length, 0);

        await as(db, ADMIN, `insert into course_enrollments(course_id,student_id,enrolled_by)
            values ('${NURSING_COURSE}','${PT_STUDENT}','${ADMIN}')`);
        assert.equal((await as(db, TEACHER, `select id from course_enrollments where course_id='${NURSING_COURSE}'`)).length, 2);
        await as(db, ADMIN, `delete from course_enrollments where course_id='${NURSING_COURSE}' and student_id='${NURSE_STUDENT}'`);
        assert.equal((await as(db, NURSE_STUDENT, `select id from assigned_cases where id='${NURSE_CASE}'`)).length, 1);
        assert.equal(Number((await as(db, TEACHER, `update assigned_cases set score=80 where id='${NURSE_CASE}' returning score`))[0].score), 80);

        await db.exec(`update profiles set active=false where user_id='${PT_STUDENT}'`);
        await assert.rejects(as(db, ADMIN, `insert into course_enrollments(course_id,student_id,enrolled_by)
            values ('${NURSING_COURSE}','${PT_STUDENT}','${ADMIN}')`), /row-level security/);
        await assert.rejects(as(db, ADMIN, `insert into course_enrollments(course_id,student_id,enrolled_by)
            values ('${NURSING_COURSE}','${OTHER_TEACHER}','${ADMIN}')`), /row-level security/);
        const backupAdmin = "10000000-0000-4000-8000-000000000099";
        await db.exec(`insert into auth.users (id, email) values ('${backupAdmin}', 'backup-admin@example.test');
            update profiles set account_type='admin' where user_id='${backupAdmin}';`);
        await db.exec(`update profiles set active=false where user_id='${ADMIN}'`);
        assert.equal((await as(db, ADMIN, `delete from course_enrollments returning id`)).length, 0);
    } finally {
        await db.close();
    }
});

test("only instructors create and manage cases and templates", async () => {
    const db = await setup();
    try {
        await assert.rejects(as(db, ADMIN, `insert into assigned_cases(template_id, student_id, assigned_by, course_id)
            values ('${TEMPLATE}','${PT_STUDENT}','${ADMIN}','${PT_COURSE}')`), /row-level security/);
        assert.equal((await as(db, ADMIN, `select id from assigned_cases`)).length, 0);
        assert.equal((await as(db, ADMIN, `update assigned_cases set is_archived = true returning id`)).length, 0);
        assert.equal((await as(db, ADMIN, `select id from patient_templates`)).length, 0);
        assert.equal((await as(db, NURSE_STUDENT, `select id from patient_templates`)).length, 0);

        await assert.rejects(as(db, ADMIN, `insert into patient_templates(instructor_id, first_name, last_name, age, chief_complaint)
            values ('${ADMIN}','A','B',30,'x')`), /row-level security/);
        // The course instructor still sees and manages the case the admin assigned earlier.
        assert.equal((await as(db, TEACHER, `select id from assigned_cases`)).length, 2);
        // A course owner reads the template behind a case in their course even though
        // another instructor built it, so grading keeps the rubric and traps.
        assert.equal((await as(db, OTHER_TEACHER, `select id from patient_templates`)).length, 0);
        const OTHER_COURSE = "30000000-0000-4000-8000-000000000009";
        await db.exec(`
            set test.user_id = '';
            insert into courses(id, instructor_id, course_number, crn, discipline)
                values ('${OTHER_COURSE}','${OTHER_TEACHER}','NURS 9','9','nursing');
            update assigned_cases set course_id = '${OTHER_COURSE}' where id = '${NURSE_CASE}';
        `);
        const [tpl] = await as(db, OTHER_TEACHER, `select traps, rubric_criteria from patient_templates where id = '${TEMPLATE}'`);
        assert.ok(tpl.traps);
    } finally {
        await db.close();
    }
});

test("front desk and biller keep Patient Lookup; clinical students do not", async () => {
    const db = await setup();
    try {
        const FRONT = "00000000-0000-4000-8000-0000000000f1";
        const BILLER = "00000000-0000-4000-8000-0000000000f2";
        const BILLING_COURSE = "30000000-0000-4000-8000-000000000003";
        await db.exec(`
            insert into auth.users values ('${FRONT}','f@x'),('${BILLER}','b@x');
            -- Front desk through the student's profile role, biller through the course discipline.
            insert into profile_roles(user_id, role_id) select '${FRONT}', role_id from roles where role_name = 'front_desk';
            insert into courses(id, instructor_id, course_number, crn, discipline)
                values ('${BILLING_COURSE}','${OTHER_TEACHER}','BILL 1','3','biller');
            insert into course_enrollments(course_id, student_id, enrolled_by) values ('${BILLING_COURSE}','${BILLER}','${ADMIN}');
        `);
        const access = async (user) => (await as(db, user, `select public.my_live_patient_access() as a`))[0].a;
        assert.deepEqual(await access(FRONT), { read: true, register: true, schedule: true, checkIn: true });
        // A biller reads; the app hides the buttons they cannot use.
        assert.deepEqual(await access(BILLER), { read: true, register: false, schedule: false, checkIn: false });
        assert.deepEqual(await access(TEACHER), { read: true, register: true, schedule: true, checkIn: true });
        assert.deepEqual(await access(ADMIN), { read: true, register: true, schedule: true, checkIn: true });
        assert.deepEqual(await access(NURSE_STUDENT), { read: false, register: false, schedule: false, checkIn: false });

        // Front desk schedules and checks in.
        assert.equal((await as(db, FRONT, `select id from patients`)).length, 1);
        await as(db, FRONT, `insert into appointments(patient_id, scheduled_date) values ('${PATIENT}', current_date)`);
        await as(db, FRONT, `insert into visits(patient_id) values ('${PATIENT}')`);

        // Biller reads patients and visits but changes nothing.
        assert.equal((await as(db, BILLER, `select id from patients`)).length, 1);
        assert.equal((await as(db, BILLER, `select id from visits`)).length, 1);
        await assert.rejects(as(db, BILLER, `insert into visits(patient_id) values ('${PATIENT}')`), /row-level security/);
        await assert.rejects(as(db, BILLER, `insert into appointments(patient_id, scheduled_date) values ('${PATIENT}', current_date)`), /row-level security/);
        await assert.rejects(as(db, BILLER, `insert into patients(first_name, last_name, age) values ('C','D',40)`), /row-level security/);
        assert.equal((await as(db, BILLER, `select id from appointments`)).length, 0);

        // Front desk registers a patient; the biller sees it and still cannot add one.
        assert.equal((await as(db, FRONT, `insert into patients(first_name, last_name, age) values ('A','B',30) returning id`)).length, 1);
        assert.equal((await as(db, BILLER, `select id from patients`)).length, 2);

        // Nursing students still see nothing.
        assert.equal((await as(db, NURSE_STUDENT, `select id from visits`)).length, 0);
        assert.equal((await as(db, NURSE_STUDENT, `select id from appointments`)).length, 0);
    } finally {
        await db.close();
    }
});

test("a case built from a patient snapshots the whole chart into the student's case", async () => {
    const db = await setup();
    const CHART_TEMPLATE = "10000000-0000-4000-8000-000000000002";
    const CHART_CASE = "20000000-0000-4000-8000-000000000003";
    try {
        // The instructor builds the patient's chart: allergies, then two readings, one later marked as an error.
        await db.exec(`update patients set allergies = '{penicillin}', current_medications = '[{"name":"Metformin"}]', diagnoses = '[{"code":"I10","description":"Hypertension","status":"active","onset_date":"2026-01-01"}]' where id = '${PATIENT}'`);
        await as(db, TEACHER, `insert into vital_sign_sets(patient_id, systolic_bp, diastolic_bp, heart_rate, measured_at)
            values ('${PATIENT}', 158, 94, 88, now() - interval '1 day'), ('${PATIENT}', 150, 90, 84, now())`);
        await as(db, TEACHER, `insert into vital_sign_sets(patient_id, heart_rate) values ('${PATIENT}', 200)`);
        await as(db, TEACHER, `update vital_sign_sets set status = 'entered_in_error', correction_reason = 'typo' where heart_rate = 200`);

        await as(db, TEACHER, `insert into patient_templates(id, instructor_id, first_name, last_name, age, chief_complaint, patient_id)
            values ('${CHART_TEMPLATE}','${TEACHER}','John','Doe',45,'headache','${PATIENT}')`);
        await as(db, TEACHER, `insert into assigned_cases(id, template_id, student_id, assigned_by, course_id, patient_snapshot)
            values ('${CHART_CASE}','${CHART_TEMPLATE}','${NURSE_STUDENT}','${TEACHER}','${NURSING_COURSE}','{"first_name":"Old copy","chief_complaint":"headache"}')`);

        // The record comes from the chart as it is now, and the case's own fields are kept.
        const [{ patient_snapshot: snap }] = await as(db, NURSE_STUDENT, `select patient_snapshot from assigned_cases where id = '${CHART_CASE}'`);
        assert.equal(snap.first_name, "John");
        assert.equal(snap.last_name, "Doe");
        assert.deepEqual(snap.allergies, ["penicillin"]);
        assert.deepEqual(snap.current_medications, [{ name: "Metformin" }]);
        assert.deepEqual(snap.diagnoses, [{ code: "I10", description: "Hypertension", status: "active", onset_date: "2026-01-01" }]);
        assert.equal(snap.chief_complaint, "headache");
        assert.equal(snap.id, undefined);

        // The student sees both current readings on their own case, as baseline rows; the error is not copied.
        const copied = await as(db, NURSE_STUDENT, `select source, systolic_bp, recorded_by from current_vital_sign_sets
            where assigned_case_id = '${CHART_CASE}' order by measured_at`);
        assert.deepEqual(copied.map((v) => [v.source, v.systolic_bp]), [["baseline", 158], ["baseline", 150]]);
        assert.ok(copied.every((v) => v.recorded_by === TEACHER));

        // Baseline rows are the instructor's: the student cannot remove them, and they are not logged as the student's work.
        assert.equal((await as(db, NURSE_STUDENT, `update vital_sign_sets set status = 'entered_in_error', correction_reason = 'x'
            where assigned_case_id = '${CHART_CASE}' returning id`)).length, 0);
        assert.equal((await db.query(`select 1 from audit_logs where case_id = '${CHART_CASE}' and action_type like 'VITALS%'`)).rows.length, 0);

        // Later chart edits do not change the case that was already assigned.
        await as(db, TEACHER, `insert into vital_sign_sets(patient_id, systolic_bp) values ('${PATIENT}', 120)`);
        await db.exec(`update patients set allergies = '{sulfa}' where id = '${PATIENT}'`);
        assert.equal((await db.query(`select 1 from vital_sign_sets where assigned_case_id = '${CHART_CASE}'`)).rows.length, 2);
        assert.deepEqual((await db.query(`select patient_snapshot->'allergies' a from assigned_cases where id = '${CHART_CASE}'`)).rows[0].a, ["penicillin"]);

        // Older templates with no patient keep the snapshot they were given and copy no vitals.
        assert.equal((await db.query(`select 1 from vital_sign_sets where assigned_case_id in ('${NURSE_CASE}','${PT_CASE}')`)).rows.length, 0);
        assert.equal((await db.query(`select patient_snapshot->>'first_name' f from assigned_cases where id = '${PT_CASE}'`)).rows[0].f, "Maria");

        // Patients are never hard deleted (archived instead), so a template's patient stays in place.
        await db.exec(`insert into patients(id, first_name, last_name, age) values ('40000000-0000-4000-8000-000000000002','Ana','Ruiz',30);
            update patient_templates set patient_id = '40000000-0000-4000-8000-000000000002' where id = '${TEMPLATE}'`);
        await assert.rejects(db.query(`delete from patients where id = '40000000-0000-4000-8000-000000000002'`), /cannot be deleted/);
    } finally {
        await db.close();
    }
});

test("referrals follow pending, accepted, completed and cannot be rewritten", async () => {
    const db = await setup();
    try {
        const [mine] = await as(db, NURSE_STUDENT, `insert into referrals(case_id, referring_user_id, target_discipline, reason, background, assessment, recommendation)
            values ('${NURSE_CASE}','${NURSE_STUDENT}','Pharmacy','meds','HTN, T2DM','BP 100/56 on 3 agents','Review antihypertensives') returning id`);
        const [theirs] = await as(db, TEACHER, `insert into referrals(case_id, referring_user_id, target_discipline, reason)
            values ('${NURSE_CASE}','${TEACHER}','Nursing','vitals') returning id`);

        // Students cannot fake a finished referral, rewrite what was sent, or skip steps.
        await assert.rejects(as(db, NURSE_STUDENT, `insert into referrals(case_id, referring_user_id, target_discipline, reason, status)
            values ('${NURSE_CASE}','${NURSE_STUDENT}','Pharmacy','x','completed')`), /start as pending/);
        await assert.rejects(as(db, NURSE_STUDENT, `update referrals set reason = 'changed' where id = '${theirs.id}'`), /cannot be edited/);
        await assert.rejects(as(db, NURSE_STUDENT, `update referrals set assessment = 'changed' where id = '${mine.id}'`), /cannot be edited/);
        await assert.rejects(as(db, NURSE_STUDENT, `update referrals set status = 'completed', response_notes = 'fake' where id = '${theirs.id}'`), /pending to accepted/);
        await assert.rejects(as(db, NURSE_STUDENT, `update referrals set status = 'accepted' where id = '${mine.id}'`), /you sent/);
        await assert.rejects(as(db, NURSE_STUDENT, `update referrals set status = 'cancelled' where id = '${theirs.id}'`), /Only the person who sent/);

        // The normal steps work and record who did them.
        await as(db, NURSE_STUDENT, `update referrals set status = 'accepted' where id = '${theirs.id}'`);
        await as(db, TEACHER, `update referrals set status = 'accepted' where id = '${mine.id}'`);
        await assert.rejects(as(db, TEACHER, `update referrals set follow_up_plan = 'early' where id = '${mine.id}'`), /when completing/);
        await as(db, TEACHER, `update referrals set status = 'completed', response_notes = 'Reviewed',
            response_recommendations = 'Hold amlodipine', follow_up_plan = 'Recheck BP in 1 week' where id = '${mine.id}'`);
        await assert.rejects(as(db, TEACHER, `update referrals set status = 'pending' where id = '${mine.id}'`), /pending to accepted/);
        await as(db, NURSE_STUDENT, `update referrals set status = 'cancelled', cancel_reason = 'not needed' where id = '${theirs.id}'`)
            .then(() => assert.fail("only the sender or an instructor can cancel"), (error) => assert.match(error.message, /Only the person who sent/));
        await as(db, TEACHER, `update referrals set status = 'cancelled', cancel_reason = 'not needed' where id = '${theirs.id}'`);

        const rows = (await db.query(`select id, status, accepted_by, completed_by, completed_at, cancelled_by, cancel_reason,
            background, response_recommendations, follow_up_plan from referrals where case_id = '${NURSE_CASE}'`)).rows;
        const done = rows.find((r) => r.id === mine.id), cancelled = rows.find((r) => r.id === theirs.id);
        assert.equal(done.status, "completed");
        assert.equal(done.accepted_by, TEACHER);
        assert.equal(done.completed_by, TEACHER);
        assert.ok(done.completed_at);
        assert.equal(done.background, "HTN, T2DM");
        assert.equal(done.response_recommendations, "Hold amlodipine");
        assert.equal(done.follow_up_plan, "Recheck BP in 1 week");
        assert.equal(cancelled.accepted_by, NURSE_STUDENT);
        assert.equal(cancelled.cancelled_by, TEACHER);
        assert.equal(cancelled.cancel_reason, "not needed");
    } finally {
        await db.close();
    }
});

test("SBAR referrals and their responses are copied into a case", async () => {
    const db = await setup();
    const SBAR_TEMPLATE = "10000000-0000-4000-8000-000000000005";
    const SBAR_CASE = "20000000-0000-4000-8000-000000000006";
    try {
        await as(db, TEACHER, `insert into referrals(patient_id, referring_user_id, target_discipline, reason, background, assessment, recommendation,
                status, response_notes, response_recommendations, follow_up_plan)
            values ('${PATIENT}', '${TEACHER}', 'Nursing', 'wound check', 'post-op day 2', 'dressing saturated', 'assess and redress',
                'completed', 'clean wound', 'daily dressing', 'recheck in 2 days')`);
        await as(db, TEACHER, `insert into patient_templates(id, instructor_id, first_name, last_name, age, chief_complaint, patient_id)
            values ('${SBAR_TEMPLATE}','${TEACHER}','John','Doe',45,'wound','${PATIENT}')`);
        await as(db, TEACHER, `insert into assigned_cases(id, template_id, student_id, assigned_by, course_id, patient_snapshot)
            values ('${SBAR_CASE}','${SBAR_TEMPLATE}','${NURSE_STUDENT}','${TEACHER}','${NURSING_COURSE}','{"chief_complaint":"wound"}')`);
        const [copy] = await as(db, NURSE_STUDENT, `select reason, background, assessment, recommendation, response_notes, response_recommendations, follow_up_plan
            from referrals where case_id = '${SBAR_CASE}'`);
        assert.deepEqual(Object.values(copy), ["wound check", "post-op day 2", "dressing saturated", "assess and redress",
            "clean wound", "daily dressing", "recheck in 2 days"]);
    } finally {
        await db.close();
    }
});

test("referrals on a patient's chart are copied into a case built from that patient", async () => {
    const db = await setup();
    const REF_TEMPLATE = "10000000-0000-4000-8000-000000000003";
    const REF_CASE = "20000000-0000-4000-8000-000000000004";
    try {
        // The instructor records two referrals on the chart; one is already accepted.
        await as(db, TEACHER, `insert into referrals(patient_id, referring_user_id, target_discipline, priority, status, reason, notes)
            values ('${PATIENT}', '${TEACHER}', 'Physical Therapy', 'urgent', 'pending', 'gait training', 'uses a cane'),
                   ('${PATIENT}', '${TEACHER}', 'Pharmacy', 'routine', 'accepted', 'med review', null)`);

        await as(db, TEACHER, `insert into patient_templates(id, instructor_id, first_name, last_name, age, chief_complaint, patient_id)
            values ('${REF_TEMPLATE}','${TEACHER}','John','Doe',45,'headache','${PATIENT}')`);
        await as(db, TEACHER, `insert into assigned_cases(id, template_id, student_id, assigned_by, course_id, patient_snapshot)
            values ('${REF_CASE}','${REF_TEMPLATE}','${NURSE_STUDENT}','${TEACHER}','${NURSING_COURSE}','{"chief_complaint":"headache"}')`);

        // The student sees both on their own case, as they stood on the chart.
        const copied = await as(db, NURSE_STUDENT, `select target_discipline, priority, status, reason, notes from referrals
            where case_id = '${REF_CASE}' order by target_discipline`);
        assert.deepEqual(copied.map((r) => [r.target_discipline, r.priority, r.status, r.reason, r.notes]), [
            ["Pharmacy", "routine", "accepted", "med review", null],
            ["Physical Therapy", "urgent", "pending", "gait training", "uses a cane"],
        ]);

        // The chart's own referrals are untouched, and later chart changes do not reach the case.
        await as(db, TEACHER, `insert into referrals(patient_id, referring_user_id, target_discipline, reason)
            values ('${PATIENT}', '${TEACHER}', 'Nursing', 'wound care')`);
        assert.equal((await db.query(`select 1 from referrals where case_id = '${REF_CASE}'`)).rows.length, 2);
        assert.equal((await db.query(`select 1 from referrals where patient_id = '${PATIENT}'`)).rows.length, 3);

        // Older templates with no patient copy nothing.
        assert.equal((await db.query(`select 1 from referrals where case_id in ('${NURSE_CASE}','${PT_CASE}')`)).rows.length, 0);
    } finally {
        await db.close();
    }
});



test("diagnostic orders and results respect RLS and copy from patient to assigned case", async () => {
    const db = await setup();
    const DIAG_TEMPLATE = "10000000-0000-4000-8000-000000000004";
    const DIAG_CASE = "20000000-0000-4000-8000-000000000005";
    try {
        const [labOrder] = await as(db, TEACHER, `insert into diagnostic_orders(
            patient_id, category, test_code, test_name, coding_system, clinical_code, priority, status, clinical_indication
        ) values ('${PATIENT}', 'lab', 'cbc', 'Complete Blood Count (CBC)', 'LOINC', '58410-2', 'stat', 'completed', 'anemia') returning id`);

        await as(db, TEACHER, `insert into diagnostic_results(
            order_id, structured_values, report_impression, overall_flag
        ) values ('${labOrder.id}', '[{"code":"hgb","name":"Hemoglobin","value":9.8,"unit":"g/dL","flag":"low"}]'::jsonb, 'Mild anemia', 'abnormal')`);
        // The audit log finds a result's patient through its order.
        assert.equal((await db.query(`select patient_id from phi_audit_log where table_name = 'diagnostic_results' and action = 'INSERT'`)).rows[0].patient_id, PATIENT);

        await as(db, TEACHER, `insert into patient_templates(id, instructor_id, first_name, last_name, age, chief_complaint, patient_id)
            values ('${DIAG_TEMPLATE}','${TEACHER}','John','Doe',45,'fatigue','${PATIENT}')`);
        await as(db, TEACHER, `insert into assigned_cases(id, template_id, student_id, assigned_by, course_id, patient_snapshot)
            values ('${DIAG_CASE}','${DIAG_TEMPLATE}','${NURSE_STUDENT}','${TEACHER}','${NURSING_COURSE}','{"chief_complaint":"fatigue"}')`);

        const copiedOrders = await as(db, NURSE_STUDENT, `select id, source, test_code, status from diagnostic_orders where case_id = '${DIAG_CASE}'`);
        assert.equal(copiedOrders.length, 1);
        assert.equal(copiedOrders[0].source, "baseline");
        assert.equal(copiedOrders[0].test_code, "cbc");

        const copiedResults = await as(db, NURSE_STUDENT, `select overall_flag, report_impression from diagnostic_results where order_id = '${copiedOrders[0].id}'`);
        assert.equal(copiedResults.length, 1);
        assert.equal(copiedResults[0].overall_flag, "abnormal");

        assert.equal((await as(db, PT_STUDENT, `select id from diagnostic_orders where case_id = '${DIAG_CASE}'`)).length, 0);
        assert.equal((await as(db, NURSE_STUDENT, `select id from diagnostic_orders where patient_id = '${PATIENT}'`)).length, 0);



        const [studentOrder] = await as(db, NURSE_STUDENT, `insert into diagnostic_orders(
            case_id, category, test_code, test_name, coding_system, clinical_code, clinical_indication
        ) values ('${DIAG_CASE}', 'imaging', 'cxr_pa_lat', 'Chest X-Ray (PA & Lateral)', 'CPT', '71046', 'dyspnea') returning id`);
        assert.ok(studentOrder.id);

        await as(db, NURSE_STUDENT, `insert into audit_logs(case_id, actor_id, action_type, new_value)
            values ('${DIAG_CASE}', '${NURSE_STUDENT}', 'IMAGING_ORDERED', 'Chest X-Ray')`);
    } finally {
        await db.close();
    }
});

test("patient changes are written to the PHI audit log, which only admins read and nobody edits", async () => {
    const db = await setup();
    try {
        await as(db, TEACHER, `update patients set allergies = array['Penicillin'], age = 46 where id = '${PATIENT}'`);
        const [entry] = await as(db, ADMIN, `select * from phi_audit_log where table_name = 'patients' and action = 'UPDATE'`);
        assert.equal(entry.actor_id, TEACHER);
        assert.equal(entry.patient_id, PATIENT);
        assert.deepEqual([...entry.changed_fields].sort(), ["age", "allergies"]);

        // A save that changes nothing is not logged.
        await as(db, TEACHER, `update patients set age = 46, updated_at = now() where id = '${PATIENT}'`);
        assert.equal((await as(db, ADMIN, `select 1 from phi_audit_log where table_name = 'patients' and action = 'UPDATE'`)).length, 1);

        // Opening a chart is logged under the viewer's account.
        await as(db, TEACHER, `select log_record_view('patients', '${PATIENT}')`);
        const [view] = await as(db, ADMIN, `select * from phi_audit_log where action = 'VIEW'`);
        assert.equal(view.actor_id, TEACHER);
        assert.equal(view.patient_id, PATIENT);
        await assert.rejects(as(db, TEACHER, `select log_record_view('profiles', '${PATIENT}')`), /Cannot log/);
        await as(db, TEACHER, `select log_record_view('diagnostic_results', '${PATIENT}')`);

        // Account changes (made through the account edge functions) are logged with the affected account as the record.
        await db.exec(`update profiles set active = false where user_id = '${OTHER_TEACHER}'`);
        const [account] = await as(db, ADMIN, `select * from phi_audit_log where table_name = 'profiles' and record_id = '${OTHER_TEACHER}' and action = 'UPDATE' order by id desc limit 1`);
        assert.deepEqual(account.changed_fields, ["active"]);

        assert.equal((await as(db, TEACHER, `select 1 from phi_audit_log`)).length, 0);
        // The admin screen reads names, filters by person or patient, and refuses non-admins.
        const rows = await as(db, ADMIN, `select * from get_phi_audit_log(p_patient => 'Doe', p_action => 'UPDATE')`);
        assert.ok(rows.length > 0 && rows.every((row) => row.patient === "John Doe" && row.action === "UPDATE"));
        await assert.rejects(as(db, TEACHER, `select * from get_phi_audit_log()`), /Only admins/);
        await assert.rejects(as(db, ADMIN, `delete from phi_audit_log`), /permission denied/);
        await assert.rejects(as(db, ADMIN, `update phi_audit_log set actor_id = null`), /permission denied/);
    } finally {
        await db.close();
    }
});

test("audit entries record where they came from, exports, case-copy patients, templates and enrollments", async () => {
    const db = await setup();
    const LINKED_TEMPLATE = "10000000-0000-4000-8000-000000000007";
    const LINKED_CASE = "20000000-0000-4000-8000-000000000008";
    try {
        // The API passes the caller's IP and browser in request.headers.
        await db.exec(`select set_config('request.headers', '{"x-forwarded-for":"203.0.113.7, 10.0.0.1","user-agent":"TestBrowser/1.0"}', false)`);
        await as(db, TEACHER, `select log_record_view('patients', '${PATIENT}')`);
        await as(db, TEACHER, `update patients set age = 47 where id = '${PATIENT}'`);
        for (const entry of await as(db, ADMIN, `select * from phi_audit_log where table_name = 'patients' and action in ('VIEW', 'UPDATE')`)) {
            assert.equal(entry.ip_address, "203.0.113.7");
            assert.equal(entry.user_agent, "TestBrowser/1.0");
        }
        await db.exec(`select set_config('request.headers', '', false)`);

        // Patient file exports are logged with the format and count; students cannot log or export.
        await as(db, TEACHER, `select log_patient_export('csv', 12)`);
        const [exported] = await as(db, ADMIN, `select * from phi_audit_log where action = 'EXPORT'`);
        assert.equal(exported.actor_id, TEACHER);
        assert.equal(exported.details, "CSV file, 12 patient record(s)");
        await assert.rejects(as(db, NURSE_STUDENT, `select log_patient_export('csv', 1)`), /Only staff/);
        await assert.rejects(as(db, TEACHER, `select log_patient_export('pdf', 1)`), /Cannot log/);

        // Case copies built from a patient are logged against that patient.
        await as(db, TEACHER, `insert into patient_templates(id, instructor_id, first_name, last_name, age, chief_complaint, patient_id)
            values ('${LINKED_TEMPLATE}','${TEACHER}','John','Doe',45,'cough','${PATIENT}')`);
        await as(db, TEACHER, `insert into assigned_cases(id, template_id, student_id, assigned_by, course_id, patient_snapshot)
            values ('${LINKED_CASE}','${LINKED_TEMPLATE}','${NURSE_STUDENT}','${TEACHER}','${NURSING_COURSE}','{"chief_complaint":"cough"}')`);
        await as(db, TEACHER, `select log_record_view('assigned_cases', '${LINKED_CASE}')`);
        const caseEntries = await as(db, ADMIN, `select action, patient_id from phi_audit_log where table_name = 'assigned_cases' and record_id = '${LINKED_CASE}'`);
        assert.deepEqual(caseEntries.map((e) => e.action).sort(), ["INSERT", "VIEW"]);
        assert.ok(caseEntries.every((e) => e.patient_id === PATIENT));

        // Template changes and enrollment changes are audited; enrollments name the student.
        assert.equal((await as(db, ADMIN, `select 1 from phi_audit_log where table_name = 'patient_templates' and record_id = '${LINKED_TEMPLATE}' and patient_id = '${PATIENT}'`)).length, 1);
        await db.exec(`delete from course_enrollments where student_id = '${PT_STUDENT}'`);
        const [unenrolled] = await as(db, ADMIN, `select * from phi_audit_log where table_name = 'course_enrollments' and action = 'DELETE'`);
        assert.equal(unenrolled.record_id, PT_STUDENT);
    } finally {
        await db.close();
    }
});

test("admins search the audit log by person, patient, action, record type and date range, one page at a time", async () => {
    const db = await setup();
    const page = (args) => as(db, ADMIN, `select * from get_phi_audit_log(${args})`);
    try {
        await db.exec(`update profiles set first_name = 'Tina', last_name = 'Teacher' where user_id = '${TEACHER}';
                       update profiles set first_name = 'Ned', last_name = 'Nurse' where user_id = '${NURSE_STUDENT}';
                       insert into patients(id, first_name, last_name, age) values ('40000000-0000-4000-8000-000000000009','Ana','Smith',30);`);
        for (let i = 0; i < 5; i++) await as(db, TEACHER, `select log_record_view('patients', '${PATIENT}')`);
        await as(db, TEACHER, `select log_record_view('patients', '40000000-0000-4000-8000-000000000009')`);
        await as(db, TEACHER, `select log_patient_export('xml', 2)`);
        // An old entry outside the date range.
        await db.exec(`insert into phi_audit_log(occurred_at, actor_id, action, table_name, record_id, patient_id)
            values ('2020-01-01', '${TEACHER}', 'VIEW', 'patients', '${PATIENT}', '${PATIENT}')`);

        const doeViews = await page(`p_who => 'tina', p_patient => 'doe', p_action => 'VIEW'`);
        assert.equal(doeViews.length, 6);
        assert.ok(doeViews.every((r) => r.who === "Tina Teacher" && r.patient === "John Doe" && r.record === "Patient record"));
        assert.equal((await page(`p_patient => 'doe', p_action => 'VIEW', p_from => now() - interval '1 day', p_to => now() + interval '1 minute'`)).length, 5);
        assert.equal((await page(`p_record => 'patients', p_action => 'EXPORT'`))[0].details, "XML file, 2 patient record(s)");
        assert.equal((await page(`p_who => 'nobody by this name'`)).length, 0);

        // Paging: 2 per page over the 6 Doe views gives 3 pages; has_more is false only on the last.
        const pages = [];
        for (let n = 1; n <= 3; n++) pages.push(await page(`p_patient => 'doe', p_action => 'VIEW', p_page => ${n}, p_page_size => 2`));
        assert.deepEqual(pages.map((p) => [p.length, p[0].has_more]), [[2, true], [2, true], [2, false]]);
        assert.equal(new Set(pages.flat().map((r) => r.id)).size, 6);

        await assert.rejects(as(db, TEACHER, `select * from get_phi_audit_log()`), /Only admins/);
    } finally {
        await db.close();
    }
});

test("admins see Supabase sign-in activity without token refreshes", async () => {
    const db = await setup();
    try {
        // Without Supabase Auth's own table (as in these tests) the list is just empty.
        assert.equal((await as(db, ADMIN, `select * from get_auth_audit_log()`)).length, 0);

        await db.exec(`create table auth.audit_log_entries(instance_id uuid, id uuid, payload json, created_at timestamptz, ip_address varchar(64));
            update profiles set first_name = 'Tina', last_name = 'Teacher' where user_id = '${TEACHER}';
            insert into auth.audit_log_entries values
                (null, gen_random_uuid(), '{"action":"login","actor_id":"${TEACHER}","actor_username":"t@x"}', now() - interval '3 minutes', '203.0.113.7'),
                (null, gen_random_uuid(), '{"action":"token_refreshed","actor_id":"${TEACHER}","actor_username":"t@x"}', now() - interval '2 minutes', '203.0.113.7'),
                (null, gen_random_uuid(), '{"action":"logout","actor_id":"${TEACHER}","actor_username":"t@x"}', now() - interval '1 minute', '203.0.113.7'),
                (null, gen_random_uuid(), '{"action":"login","actor_id":"${NURSE_STUDENT}","actor_username":"n@x"}', now(), '198.51.100.2');`);

        const all = await as(db, ADMIN, `select * from get_auth_audit_log()`);
        assert.deepEqual(all.map((r) => r.event), ["login", "logout", "login"]);
        const tina = await as(db, ADMIN, `select * from get_auth_audit_log(p_who => 'tina')`);
        assert.deepEqual(tina.map((r) => [r.who, r.event, r.ip_address]), [["Tina Teacher", "logout", "203.0.113.7"], ["Tina Teacher", "login", "203.0.113.7"]]);
        assert.equal((await as(db, ADMIN, `select * from get_auth_audit_log(p_event => 'token_refreshed')`)).length, 1);
        assert.equal((await as(db, ADMIN, `select * from get_auth_audit_log(p_who => 'n@x')`))[0].email, "n@x");
        await assert.rejects(as(db, TEACHER, `select * from get_auth_audit_log()`), /Only admins/);
    } finally {
        await db.close();
    }
});

test("signed clinical notes are immutable; students can only append addendums for review", async () => {
    const db = await setup();
    try {
        // Cannot add an addendum before first sign-off
        await assert.rejects(
            as(db, NURSE_STUDENT, `update assigned_cases set addendums = '[{"id":"1","content":"early"}]'::jsonb where id = '${NURSE_CASE}'`),
            /Addendums can only be added after a note has been signed off/
        );

        // Student submits initial note, instructor signs off
        await as(db, NURSE_STUDENT, `update assigned_cases set encounter_status = 'pending review', encounter_notes = 'Signed SOAP note' where id = '${NURSE_CASE}'`);
        await as(db, TEACHER, `update assigned_cases set score = 95, encounter_status = 'completed' where id = '${NURSE_CASE}'`);

        // Original encounter_notes cannot be modified once completed
        await assert.rejects(
            as(db, NURSE_STUDENT, `update assigned_cases set encounter_notes = 'tampered note', encounter_status = 'pending review', addendums = '[{"id":"1","content":"a"}]'::jsonb where id = '${NURSE_CASE}'`),
            /Signed clinical notes are immutable/
        );

        // Blank addendum content is rejected
        await assert.rejects(
            as(db, NURSE_STUDENT, `update assigned_cases set addendums = '[{"id":"a0","content":"   "}]'::jsonb, encounter_status = 'pending review' where id = '${NURSE_CASE}'`),
            /Addendum entry must include non-empty clinical content/
        );

        // Appending first addendum routes case to pending review
        await as(
            db,
            NURSE_STUDENT,
            `update assigned_cases set addendums = '[{"id":"a1","reason":"clarification","content":"Clarified left knee ROM"}]'::jsonb, encounter_status = 'pending review' where id = '${NURSE_CASE}'`
        );
        await as(
            db,
            NURSE_STUDENT,
            `insert into audit_logs(case_id, actor_id, action_type, old_value, new_value) values ('${NURSE_CASE}', '${NURSE_STUDENT}', 'ADDENDUM_SUBMITTED', 'completed', 'Addendum (clarification)')`
        );

        // Instructor signs off the addendum
        await as(db, TEACHER, `update assigned_cases set score = 98, encounter_status = 'completed' where id = '${NURSE_CASE}'`);

        // Student cannot alter or overwrite prior addendum a1 when adding a2
        await assert.rejects(
            as(
                db,
                NURSE_STUDENT,
                `update assigned_cases set addendums = '[{"id":"a1","reason":"clarification","content":"TAMPERED"},{"id":"a2","content":"new"}]'::jsonb, encounter_status = 'pending review' where id = '${NURSE_CASE}'`
            ),
            /Existing addendums are immutable/
        );

        // Student can append a second addendum while preserving the first
        const [updated] = await as(
            db,
            NURSE_STUDENT,
            `update assigned_cases set addendums = '[{"id":"a1","reason":"clarification","content":"Clarified left knee ROM"},{"id":"a2","reason":"late_entry","content":"Added afternoon vitals follow-up"}]'::jsonb, encounter_status = 'pending review' where id = '${NURSE_CASE}' returning addendums, encounter_status`
        );
        assert.equal(updated.encounter_status, "pending review");
        assert.equal(updated.addendums.length, 2);
    } finally {
        await db.close();
    }
});

test("vital range warnings are off by default and only the course's instructor or an admin can turn them on", async () => {
    const db = await setup();
    try {
        const read = async (user) => (await as(db, user, `select vital_range_warnings as enabled from courses where id = '${NURSING_COURSE}'`))[0].enabled;
        assert.equal(await read(NURSE_STUDENT), false);

        // A student and another instructor cannot change it.
        assert.equal((await as(db, NURSE_STUDENT, `update courses set vital_range_warnings = true where id = '${NURSING_COURSE}' returning id`)).length, 0);
        assert.equal((await as(db, OTHER_TEACHER, `update courses set vital_range_warnings = true where id = '${NURSING_COURSE}' returning id`)).length, 0);
        assert.equal(await read(ADMIN), false);

        await as(db, TEACHER, `update courses set vital_range_warnings = true where id = '${NURSING_COURSE}'`);
        assert.equal(await read(NURSE_STUDENT), true);   // the student's case chart can read it
        await as(db, ADMIN, `update courses set vital_range_warnings = false where id = '${NURSING_COURSE}'`);
        assert.equal(await read(NURSE_STUDENT), false);
    } finally {
        await db.close();
    }
});
