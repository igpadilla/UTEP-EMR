# UTEP-EMR

Educational Electronic Medical Record (EMR) for UTEP health-science courses, built with **React**, **Supabase**, and **FastAPI (Python)**. Instructors build patient cases and simulations; students document care on their own copy of each case.

---

## Live Deployment

| Part | Address | Deploys from |
| --- | --- | --- |
| Web app (React, Vercel) | https://utep-emr.vercel.app | `main`, automatically on every push |
| API (FastAPI, Render) | https://utep-emr-api.onrender.com | `main`, automatically, using `render.yaml` |
| Database, auth, edge functions | Production Supabase project | Manually: `supabase db push` and `supabase functions deploy` (edge functions also deploy through the GitHub Action on pushes to `main`) |

The API runs on Render's free plan and sleeps after about 15 minutes idle; the first request after that takes up to a minute. Only test patients are stored (see [docs/HIPAA.md](docs/HIPAA.md)).

---

## Features

- **Patient chart:** Summary, Demographics, Vitals (with optional per-course range warnings), Labs & Imaging, Medications, Allergies & History (including immunizations), Diagnoses (full ICD-10-CM), Visits, and Referrals (SBAR), plus Case & Notes on student case copies.
- **Medication safety:** interaction, allergy, duplicate, and dose alerts from a local rules engine, with FDA label warnings from openFDA. Alerts advise and never block saving.
- **Labs & imaging:** test catalog with reference ranges, automatic abnormal-value flags, and private report/image uploads.
- **Instructors:** courses, patient management (including CSV/XML import and export, and prescription alerts), case templates built from a patient's chart, case assignment, grading and feedback, simulations, and rooms.
- **Students:** assigned cases with clinical notes per discipline (including PT SOAP notes), courses, simulation roles, and appointments (with live-patient access).
- **Admins:** student accounts (create, bulk import, enroll), courses, patient management (including portal access), rooms (with `room.read`), and the audit log.
- **Patient portal:** patients view their own records, released lab results and visit summaries, and prescription alerts.
- **HIPAA readiness:** role-based access enforced by the database, automatic logoff, audit trail of views, changes, and exports, and archiving instead of deleting.

---

## Repository Structure

```text
UTEP-EMR/
├── backend/                 # FastAPI: medication safety and diagnostics catalog
│   ├── app/
│   │   ├── main.py          # App, CORS, health check
│   │   ├── auth.py          # Verifies the Supabase login token
│   │   ├── routers/         # /api/medications, /api/diagnostics
│   │   ├── services/        # Rules engine, openFDA client, lab ranges
│   │   └── data/            # Formulary, interactions, allergies, test catalog (JSON)
│   ├── tests/
│   └── requirements.txt
├── frontend/                # React (Vite)
│   └── src/
│       ├── pages/           # Screens
│       ├── components/      # Patient chart, vitals, diagnostics, simulation, ...
│       ├── services/        # Supabase and API calls
│       └── data/            # Bundled medicine and diagnostics lists
├── supabase/
│   ├── migrations/          # Database schema, RLS policies, RPCs
│   └── functions/           # Edge functions: account creation, student management, enrollment
├── scripts/                 # Dev launchers and the ICD-10 data builder
├── tests/                   # Database, edge function, and browser tests
├── docs/                    # Architecture and HIPAA readiness
├── render.yaml              # Render configuration for the API
└── .env.example             # Environment variable template
```

---

## Quickstart

Install Node.js 22.20 or newer and install the frontend dependencies with `npm --prefix frontend ci`. Copy `.env.shared.example` to `.env.shared.local` and enter the shared project's public URL and publishable/anon key. From the repository root, run:

```bash
npm run dev
```

This starts the frontend against the **shared online Supabase project**. Open the address printed by Vite (usually `http://localhost:5173/`). The frontend runs on your computer, while accounts and records come from the shared project. Docker is not needed. This command does not create accounts or apply shared database migrations.

For an isolated local database, start Docker Desktop and run `npm run dev:local`. That command applies local migrations, serves local Edge Functions, and creates a local admin if needed. Local accounts and records are separate from the shared project. Press Ctrl+C to stop the frontend. Stop local Docker services with `npx supabase@2.113.0 stop` when no longer needed.

### FastAPI backend

Medication safety alerts require the backend; the labs & imaging catalog and range flags also use it when configured and fall back to a bundled catalog otherwise. The frontend calls the backend only when `VITE_API_BASE_URL` is set (without it, medication safety checks are skipped).

The backend reads these settings from the environment or the root `.env`:

| Variable | Purpose |
| --- | --- |
| `SUPABASE_URL` | Supabase project URL, used to verify login tokens |
| `SUPABASE_JWT_SECRET` | JWT secret for HS256-signed tokens (required by backend settings even when asymmetric JWKS tokens are used) |
| `ALLOWED_ORIGINS` | Comma-separated sites allowed to call the API (defaults to `http://localhost:5173,http://127.0.0.1:5173`) |

macOS / Linux:

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Windows (PowerShell):

```powershell
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Then set `VITE_API_BASE_URL=http://127.0.0.1:8000` in `frontend/.env` (or `.env.shared.local` when using `npm run dev`). Interactive API docs are at `http://127.0.0.1:8000/docs`.

---

## Branching Strategy

- **`main`**: Production. Every push deploys the web app (Vercel) and the API (Render).
- **`development`**: Integration branch for active development.
- **`feature/<name>`**: Feature branches cut from `development` and merged into it through Pull Requests.

Database migrations and edge functions are applied to production separately (see Live Deployment).

## Local Test Data

`npm run dev:local` creates an admin on a fresh local database, but does not add patients or reset existing records. The older `frontend/seed.cjs` script is not part of this setup and may not match the current database schema.

## Verification

Use Node.js 22.20 or newer for the tests. From the repository root:

```bash
npm ci
npm --prefix frontend ci
npm test
npm run test:ui
npm --prefix frontend run build
```

The browser checks use Microsoft Edge on Windows. On other platforms, install the Playwright Chromium browser with `npx playwright install chromium`. `PLAYWRIGHT_CHANNEL` can select another installed browser channel. Tests use an in-memory PostgreSQL engine and intercepted test API responses; they do not connect to a live Supabase project. Browser screenshots are written under `.cache/` (such as `.cache/verification/`).

Backend tests (with the backend's virtual environment active):

```bash
cd backend
pytest
```
