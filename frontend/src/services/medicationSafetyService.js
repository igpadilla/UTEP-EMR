import { fetchBackend, hasBackend } from "./backendApi.js";
import { buildSafetyPayload } from "./medicationSafetyPayload.js";

export { normalizeMedicationItem, buildSafetyPayload } from "./medicationSafetyPayload.js";

// Medication safety checks need the FastAPI backend; without it the app shows no alerts.
export const medicationSafetyAvailable = hasBackend;

// Checks a medication list (and an optional medication being added) for interactions,
// allergy conflicts, duplicate therapy and dose limits. Advice only; nothing is blocked.
// Sends medication names, doses and allergy names only, never who the patient is.
export async function checkMedicationInteractions({ medications = [], candidate = null, allergies = [] } = {}) {
    const payload = buildSafetyPayload({ medications, candidate, allergies });
    if (!payload) return { has_alerts: false, highest_severity: null, alerts: [] };
    return fetchBackend("/api/medications/check-interactions", { method: "POST", body: JSON.stringify(payload) });
}

export async function getFormulary(query = "") {
    const qs = query?.trim() ? `?q=${encodeURIComponent(query.trim())}` : "";
    return fetchBackend(`/api/medications/formulary${qs}`);
}

export async function getOpenFdaLabel(drugName) {
    return fetchBackend(`/api/medications/openfda/label?drug=${encodeURIComponent(drugName)}`);
}
