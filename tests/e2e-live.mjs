// Live end-to-end check against the LOCAL stack (npm run dev:local).
// Signs in as each test account, opens every page in the navigation, every chart tab of a patient
// and a case, and records console errors, failed API calls and on-screen errors, with screenshots.
//
//   E2E_PASSWORD=... npm run test:live          (optional: E2E_BASE_URL, E2E_ADMIN, E2E_INSTRUCTOR, E2E_STUDENT, HEADED=1)
//
// Output: .cache/e2e-live/report.md (+ report.json and one screenshot per page). Refuses to run against
// anything but a local Supabase, and never stores the password.
import { chromium } from "playwright";
import { openAccountGroup, openAccountPage } from "./account-navigation.mjs";
import { mkdir, writeFile, rm } from "node:fs/promises";

const BASE = process.env.E2E_BASE_URL || "http://localhost:5173";
const PASSWORD = process.env.E2E_PASSWORD;
const ACCOUNTS = [
    ["admin", process.env.E2E_ADMIN || "admin@test.com"],
    ["instructor", process.env.E2E_INSTRUCTOR || "instructor@test.com"],
    ["student", process.env.E2E_STUDENT || "student@test.com"],
];
const OUT = new URL("../.cache/e2e-live/", import.meta.url);
const CHART_TABS_WAIT = 1200;

if (!PASSWORD) {
    console.error("Set E2E_PASSWORD to the local test accounts' password.");
    process.exit(1);
}

// Safety: only a local Supabase.
const supabaseSrc = await fetch(`${BASE}/src/supabase.js`).then((r) => r.text()).catch(() => "");
const supabaseUrl = supabaseSrc.match(/"VITE_SUPABASE_URL":\s*"([^"]+)"/)?.[1];
if (!supabaseUrl || !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(supabaseUrl)) {
    console.error(`Refusing to run: the app at ${BASE} uses Supabase at ${supabaseUrl ?? "(unknown)"}. Start it with npm run dev:local.`);
    process.exit(1);
}

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

const results = [];
const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const browser = await chromium.launch({ headless: !process.env.HEADED, channel: process.env.PLAYWRIGHT_CHANNEL });

for (const [role, email] of ACCOUNTS) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    let log = { console: [], failed: [] };
    page.on("console", (msg) => { if (msg.type() === "error") log.console.push(msg.text().slice(0, 300)); });
    page.on("pageerror", (err) => log.console.push(`Uncaught: ${err.message.slice(0, 300)}`));
    page.on("response", (res) => {
        const url = res.url();
        if (url.startsWith(supabaseUrl) && res.status() >= 400) log.failed.push(`${res.status()} ${res.request().method()} ${url.replace(supabaseUrl, "").split("?")[0]}`);
    });
    page.on("requestfailed", (req) => { if (req.url().startsWith(supabaseUrl)) log.failed.push(`FAILED ${req.method()} ${req.url().replace(supabaseUrl, "").split("?")[0]} (${req.failure()?.errorText})`); });

    // Record one check: what happened on screen and in the console/API since the last check.
    async function check(name, action) {
        log = { console: [], failed: [] };
        let error = null;
        try { await action(); } catch (e) { error = e.message.split("\n")[0].slice(0, 300); }
        await page.waitForTimeout(CHART_TABS_WAIT);
        const alerts = await page.locator('[role="alert"]').allInnerTexts().catch(() => []);
        const shot = `${role}-${slug(name)}.png`;
        await page.screenshot({ path: new URL(shot, OUT).pathname, fullPage: true }).catch(() => {});
        const entry = { role, name, error, alerts: alerts.map((t) => t.trim()).filter(Boolean), console: [...log.console], failed: [...new Set(log.failed)], screenshot: shot };
        entry.ok = !entry.error && !entry.alerts.length && !entry.console.length && !entry.failed.length;
        results.push(entry);
        console.log(`${entry.ok ? "PASS" : "FAIL"} ${role}: ${name}${entry.ok ? "" : ` — ${[entry.error, ...entry.alerts, ...entry.failed, ...entry.console].filter(Boolean)[0]}`}`);
        return entry;
    }

    const nav = page.getByRole("complementary", { name: "Primary navigation" });
    const signedIn = await check("sign in", async () => {
        await page.goto(BASE);
        await page.getByPlaceholder("name@utep.edu").fill(email);
        await page.locator('input[type="password"]').fill(PASSWORD);
        await page.getByRole("button", { name: "Sign In" }).click();
        await nav.waitFor({ timeout: 15000 });
    });
    if (signedIn.error) { await context.close(); continue; }

    // Every page in the navigation.
    const labels = (await nav.getByRole("button").allInnerTexts()).map((t) => t.trim()).filter((t) => t && !/^(UTEP Clinical|EMR)/.test(t));
    for (const label of [...new Set(labels)]) {
        if (label === "Management" || label === "Create") {
            const group = await openAccountGroup(page, label);
            for (const account of await group.getByRole("button").allInnerTexts()) {
                await check(`page: ${label} / ${account}`, () => openAccountPage(page, label, account));
            }
            continue;
        }
        await check(`page: ${label}`, async () => {
            await nav.getByRole("button", { name: label, exact: true }).first().click();
        });
    }

    // Every chart tab: a patient's chart (staff) or the first case's chart (student).
    async function chartTabs(prefix) {
        const tabs = page.getByRole("tablist", { name: "Chart sections" }).getByRole("tab");
        const names = await tabs.allInnerTexts();
        for (const tab of names) await check(`${prefix} tab: ${tab}`, () => page.getByRole("tab", { name: tab, exact: true }).click());
    }
    if (role !== "student") {
        await check("open first patient chart", async () => {
            await openAccountPage(page, "Management", "Patient");
            await page.locator("table tbody tr.instructor-table-row").first().click({ timeout: 8000 });
            await page.getByRole("tablist", { name: "Chart sections" }).waitFor({ timeout: 10000 });
        });
        if (await page.getByRole("tablist", { name: "Chart sections" }).count()) await chartTabs("patient chart");
    } else {
        await check("open first case from Dashboard", async () => {
            await nav.getByRole("button", { name: "Dashboard", exact: true }).click();
            await page.getByRole("button", { name: /^(Start Case|Continue|Revise|View Note|Note \/ Addendum)$/ }).first().click({ timeout: 8000 });
            await page.getByRole("tablist", { name: "Chart sections" }).waitFor({ timeout: 10000 });
        });
        if (await page.getByRole("tablist", { name: "Chart sections" }).count()) await chartTabs("case chart");
    }

    // Admin: the audit log views and a search.
    if (role === "admin") {
        await check("audit log: search by action VIEW", async () => {
            await nav.getByRole("button", { name: "Audit Log", exact: true }).click();
            await page.getByLabel("Action").selectOption("VIEW");
            await page.getByRole("button", { name: "Search", exact: true }).click();
        });
        await check("audit log: sign-ins", () => page.getByRole("tab", { name: "Sign-ins" }).click());
    }

    await context.close();
}

await browser.close();

const failed = results.filter((r) => !r.ok);
const md = [`# Live E2E report`, ``, `App: ${BASE} · Supabase: ${supabaseUrl} · ${new Date().toLocaleString()}`, ``,
    `**${results.length - failed.length} passed, ${failed.length} with problems.**`, ``,
    `| Result | Role | Check | Problem | Screenshot |`, `|---|---|---|---|---|`,
    ...results.map((r) => `| ${r.ok ? "PASS" : "FAIL"} | ${r.role} | ${r.name} | ${[r.error, ...r.alerts, ...r.failed, ...r.console].filter(Boolean).join("<br>").replace(/\|/g, "\\|") || ""} | ${r.screenshot} |`)].join("\n");
await writeFile(new URL("report.md", OUT), md + "\n");
await writeFile(new URL("report.json", OUT), JSON.stringify(results, null, 2));
console.log(`\n${results.length - failed.length} passed, ${failed.length} with problems. Report: .cache/e2e-live/report.md`);
process.exit(0);
