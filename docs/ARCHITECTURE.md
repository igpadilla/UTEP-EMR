# System Architecture Overview

This document outlines the high-level architecture of the UTEP-EMR project.

## High-Level Diagram

```text
                    ┌──────────────────────────────────────────┐
                    │        React Frontend (Vercel)           │
                    │  Student, Instructor, Admin, Patient UI  │
                    └──────┬───────────────┬───────────┬───────┘
                           │               │           │
          Supabase JS client        Edge function   HTTPS + Bearer token
       (auth, tables via RLS, RPCs)     calls       (Supabase login token)
                           │               │           │
                           ▼               ▼           ▼
┌──────────────────────────────────────────────┐   ┌──────────────────────────────┐
│               Supabase (cloud)               │   │   FastAPI Backend (Render)   │
│  - Auth (sign-in, sessions, audit entries)   │   │  - Verifies the login token  │
│  - PostgreSQL: RLS policies, RPCs, triggers, │   │  - Medication safety rules   │
│    PHI audit log                             │   │  - Labs & imaging catalog    │
│  - Private storage for lab/imaging files     │   │    and reference ranges      │
│  - Edge functions (service role):            │   └──────────────┬───────────────┘
│    create-student, manage-students,          │                  │
│    enroll-in-course, create-patient-account  │                  ▼
└──────────────────────────────────────────────┘        ┌───────────────────┐
                                                         │  openFDA (labels, │
                                                         │  boxed warnings)  │
                                                         └───────────────────┘
```

The backend does not connect to the database. Patient data is read and written only through Supabase.

## Core Components

### 1. Database, Auth & Storage (`supabase/`)
- PostgreSQL with Supabase Auth; `auth.users` is linked to `public.profiles`.
- Migrations in `supabase/migrations/` define the schema, Row Level Security policies, RPCs, and triggers.
- **Authorization is enforced here, not in the frontend.** RLS limits what each role can read or change, and `security definer` RPCs check permissions before acting (for example, case grading, simulations, and audit log searches).
- Triggers keep case copies separate from live patients, log every change to patient data in `phi_audit_log`, and block hard deletes (patients are archived).
- Lab and imaging files are kept in a private storage bucket with short-lived download links.

### 2. Edge Functions (`supabase/functions/`)
- Run with the service role for actions a normal user's session cannot do: creating student and patient-portal accounts, managing students, and course enrollment.
- Each function checks that the caller is an active admin first. Account changes are recorded in the audit log (`_shared/audit.mjs`), and course enrollments are audited by a database trigger.

### 3. Backend API (`backend/`)
- Python and FastAPI, hosted on Render (`render.yaml`).
- Verifies the caller's Supabase login token (`app/auth.py`); the allowed sites are set by `ALLOWED_ORIGINS`.
- `/api/medications`: interaction, allergy, duplicate, and dose checks from curated JSON rules (`app/data/`), plus FDA label and boxed-warning lookups from openFDA.
- `/api/diagnostics`: labs & imaging test catalog and abnormal-value flags from reference ranges.

### 4. Frontend Client (`frontend/`)
- React with Vite, hosted on Vercel.
- Uses `@supabase/supabase-js` for sign-in, sessions, table access, RPCs, and edge functions.
- Calls the FastAPI backend with the user's login token when `VITE_API_BASE_URL` is set (labs & imaging falls back to a bundled catalog when unset; medication safety checks are skipped).

## Deployment

| Part | Host | How it deploys |
| --- | --- | --- |
| Frontend | Vercel | Automatically from `main` |
| Backend | Render | Automatically from `main` (`render.yaml`) |
| Database migrations | Supabase | `supabase db push` |
| Edge functions | Supabase | `supabase functions deploy`, or the GitHub Action on pushes to `main` |
