import { supabase } from "../supabase.js";

const API_BASE =
    import.meta.env?.VITE_API_BASE_URL ||
    import.meta.env?.VITE_API_URL ||
    "http://127.0.0.1:8000";

async function fetchBackend(path, options = {}) {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    if (!token) {
        throw new Error("Authentication required for medication safety checks.");
    }

    const response = await fetch(`${API_BASE}${path}`, {
        ...options,
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            ...(options.headers || {}),
        },
    });

    if (!response.ok) {
        let detail = `Backend error (${response.status})`;
        try {
            const errBody = await response.json();
            if (errBody?.detail) detail = String(errBody.detail);
        } catch {
            // ignore JSON parse error
        }
        throw new Error(detail);
    }

    return response.json();
}

export function normalizeMedicationItem(entry) {
    if (!entry) return null;
    if (typeof entry === "string") {
        const name = entry.trim();
        return name ? { name } : null;
    }

    const med = entry.medicine ?? entry;
    const item = {};

    if (med?.id != null && Number.isInteger(Number(med.id)) && Number(med.id) >= 1) {
        item.id = Number(med.id);
    }
    if (med?.name) {
        item.name = String(med.name).trim();
    }
    if (entry.dosage != null && entry.dosage !== "" && Number.isFinite(Number(entry.dosage))) {
        item.dosage = Number(entry.dosage);
    }
    if (med?.unit || entry.unit) {
        item.unit = String(med?.unit || entry.unit).trim();
    }
    if (entry.frequency != null && entry.frequency !== "" && Number.isFinite(Number(entry.frequency))) {
        item.frequency = Number(entry.frequency);
    }

    return item.id || item.name ? item : null;
}

export async function checkMedicationInteractions({
    medications = [],
    candidate = null,
    allergies = [],
    patientId = null,
    includeFdaDetails = false,
} = {}) {
    const normalizedMeds = (Array.isArray(medications) ? medications : [])
        .map(normalizeMedicationItem)
        .filter(Boolean);

    const normalizedCandidate = normalizeMedicationItem(candidate);

    const normalizedAllergies = (Array.isArray(allergies) ? allergies : [])
        .map((a) => (typeof a === "string" ? a.trim() : String(a?.name ?? a ?? "").trim()))
        .filter(Boolean);

    if (normalizedMeds.length === 0 && !normalizedCandidate) {
        return {
            has_alerts: false,
            highest_severity: null,
            alerts: [],
            checked_medications: [],
            unrecognized_medications: [],
            fda_advisories: null,
        };
    }

    const payload = {
        medications: normalizedMeds,
        allergies: normalizedAllergies,
        include_fda_details: Boolean(includeFdaDetails),
    };

    if (normalizedCandidate) payload.candidate = normalizedCandidate;
    if (patientId) payload.patient_id = String(patientId);

    return fetchBackend("/api/medications/check-interactions", {
        method: "POST",
        body: JSON.stringify(payload),
    });
}

export async function getFormulary(query = "") {
    const qs = query?.trim() ? `?q=${encodeURIComponent(query.trim())}` : "";
    return fetchBackend(`/api/medications/formulary${qs}`);
}

export async function getOpenFdaLabel(drugName) {
    return fetchBackend(`/api/medications/openfda/label?drug=${encodeURIComponent(drugName)}`);
}
