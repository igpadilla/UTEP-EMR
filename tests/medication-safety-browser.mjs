// Medication safety alerts in the patient chart, against a mocked FastAPI backend (never a real one).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "../frontend/node_modules/vite/dist/node/index.js";

const root = fileURLToPath(new URL("../frontend", import.meta.url));
const SUPABASE = "http://127.0.0.1:54321";
const BACKEND = "http://127.0.0.1:8765";   // only ever answered by page.route below
const fixture = `<!doctype html><html><head></head><body><div id="root"></div><script type="module" src="/__med-entry.js"></script></body></html>`;
const fixtureScript = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import PatientChart from '/src/pages/PatientChart.jsx';
import '/src/styles.css';
const params = new URLSearchParams(location.search);
const caseId = params.get('case') ? 'case-one' : null;
createRoot(document.getElementById('root')).render(React.createElement(PatientChart, {
 id: caseId ? null : 'patient-one', caseId, canEditPatient: params.get('role') === 'instructor',
 backTo: 'patientManager', onNavigate: () => {}
}));`;

const server = await createServer({ root, configFile: `${root}/vite.config.js`,
    define: {
        "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(SUPABASE),
        "import.meta.env.VITE_SUPABASE_ANON_KEY": JSON.stringify("test-anon-key"),
        "import.meta.env.VITE_API_BASE_URL": JSON.stringify(BACKEND),
    },
    optimizeDeps: { include: ["react", "react-dom/client"] },
    plugins: [{ name: "med-test-page",
        resolveId(id) { if (id === "/__med-entry.js") return "\0med-test-entry"; },
        load(id) { if (id === "\0med-test-entry") return fixtureScript; },
        configureServer(vite) {
            vite.middlewares.use(async (req, res, next) => {
                if (!req.url.startsWith("/__med-check")) return next();
                res.setHeader("Content-Type", "text/html");
                res.end(await vite.transformIndexHtml(req.url, fixture));
            });
        } }],
    server: { host: "127.0.0.1", port: 5196, strictPort: true },
});

let browser;
try {
    await server.listen();
    browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || (process.platform === "win32" ? "msedge" : undefined) });
    const page = await browser.newPage({ viewport: { width: 1280, height: 950 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));

    // A signed-in session the backend call can use.
    const user = { id: "11111111-1111-4111-8111-111111111111", email: "t@example.edu", role: "authenticated", aud: "authenticated", app_metadata: {}, user_metadata: {} };
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const jwt = `${Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url")}.${Buffer.from(JSON.stringify({ sub: user.id, role: "authenticated", exp })).toString("base64url")}.test`;
    await page.addInitScript(([session]) => localStorage.setItem("sb-127-auth-token", session),
        [JSON.stringify({ access_token: jwt, refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: exp, user })]);

    const patient = { id: "patient-one", first_name: "Ana", last_name: "Smith", age: 60, allergies: ["Penicillin"], medical_history: [],
        diagnoses: [], immunizations: [], emergency_contacts: [], updated_at: "2026-10-01T00:00:00.000Z",
        current_medications: [{ medicine: { id: 1, name: "Warfarin", unit: "mg" }, dosage: 5, frequency: 1 }, { name: "Aspirin", dosage: 81, unit: "mg" }] };
    const casePatient = { ...patient, first_name: "Case", allergies: ["Sulfa"] };
    await page.route(`${SUPABASE}/**`, async (route) => {
        const url = new URL(route.request().url());
        const reply = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
        if (url.pathname.endsWith("/patients")) return reply(patient);
        if (url.pathname.endsWith("/assigned_cases")) return reply({ patient_snapshot: casePatient, encounter_status: "in progress" });
        if (url.pathname.includes("/rpc/")) return reply(url.pathname.endsWith("has_permission") || url.pathname.endsWith("can_record_case_vitals"));
        return reply([]);
    });

    const checks = [];
    let backendDown = false;
    await page.route(`${BACKEND}/**`, async (route) => {
        const request = route.request();
        assert.equal(new URL(request.url()).pathname, "/api/medications/check-interactions");
        assert.equal(request.headers().authorization, `Bearer ${jwt}`);
        const body = request.postDataJSON();
        checks.push(body);
        if (backendDown) return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ detail: "down" }) });
        const names = [...body.medications, body.candidate].filter(Boolean).map((m) => m.name);
        const alerts = names.includes("Warfarin") && names.includes("Aspirin") ? [{ id: "alert-1", type: "drug_interaction", severity: "major",
            drugs: ["Warfarin", "Aspirin"], title: "Bleeding risk", description: "Both increase bleeding risk.", recommendation: "Monitor INR." }] : [];
        if (/amoxicillin/i.test(body.candidate?.name ?? "")) alerts.push({ id: "alert-2", type: "allergy", severity: "contraindicated",
            drugs: ["Amoxicillin"], title: "Penicillin allergy", description: "Patient is allergic to penicillin.", recommendation: "Choose another antibiotic." });
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ has_alerts: alerts.length > 0, alerts }) });
    });

    const visit = (query) => page.goto(`http://127.0.0.1:5196/__med-check?${query}`, { waitUntil: "domcontentloaded" });
    const alerts = page.getByRole("list", { name: "Medication safety alerts" });

    // Staff, read-only Medications tab: the saved list is checked with the patient's allergies; no patient id is sent.
    await visit("role=instructor");
    await page.getByRole("tab", { name: "Medications", exact: true }).click();
    await alerts.getByText("Bleeding risk", { exact: true }).waitFor();
    await alerts.getByText("Warfarin + Aspirin", { exact: true }).waitFor();
    assert.deepEqual(checks.at(-1).allergies, ["Penicillin"]);
    assert.ok(checks.every((body) => !("patient_id" in body)), "The check must not send who the patient is");
    console.log("PASS: saved medications are checked on the chart, with allergies and without the patient's identity");

    // Adding a medication: the one being added is checked before it is added, and nothing blocks adding it.
    await page.getByRole("button", { name: "Edit medications", exact: true }).click();
    const medicines = JSON.parse(await readFile(new URL("../frontend/src/data/medicines.json", import.meta.url), "utf8"));
    const amoxicillin = medicines.find((m) => /amoxicillin/i.test(m.name));
    if (amoxicillin) {
        await page.locator("select").filter({ has: page.locator("option", { hasText: amoxicillin.name }) }).first().selectOption(String(amoxicillin.id));
        await alerts.getByText("Penicillin allergy", { exact: true }).waitFor();
        assert.equal(checks.at(-1).candidate.name, amoxicillin.name);
        console.log("PASS: the medication being added is checked against allergies before it is added");
    } else {
        console.log("SKIP: no amoxicillin in the medicine list to test a candidate alert");
    }
    await page.getByRole("button", { name: "Cancel", exact: true }).click();

    // Students see the same advice on their read-only case copy.
    await visit("case=1&role=student");
    await page.getByRole("tab", { name: "Medications", exact: true }).click();
    await alerts.getByText("Bleeding risk", { exact: true }).waitFor();
    assert.deepEqual(checks.at(-1).allergies, ["Sulfa"]);
    assert.equal(await page.getByRole("button", { name: "Edit medications" }).count(), 0);
    console.log("PASS: students see medication safety alerts on their read-only case copy");

    // Backend down: a quiet note, no crash.
    backendDown = true;
    await visit("role=instructor");
    await page.getByRole("tab", { name: "Medications", exact: true }).click();
    await page.getByText("The medication safety check is unavailable right now.").waitFor();
    assert.equal(await alerts.count(), 0);
    console.log("PASS: when the safety service is down the chart says so quietly and keeps working");

    assert.deepEqual(errors, []);
} finally {
    await browser?.close();
    await server.close();
}
