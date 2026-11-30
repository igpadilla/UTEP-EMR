// Builds the request for the backend's medication safety check. No app imports, so it can be unit tested.

// One medication as the backend expects it: { id?, name?, dosage?, unit?, frequency? }, or null if unusable.
// Accepts selector entries ({ medicine, dosage, frequency }), flat records ({ name, dosage, unit }) and plain text.
export function normalizeMedicationItem(entry) {
    if (!entry) return null;
    if (typeof entry === "string") {
        const name = entry.trim().slice(0, 150);
        return name ? { name } : null;
    }
    if (typeof entry !== "object") return null;

    const med = entry.medicine && typeof entry.medicine === "object" ? entry.medicine : entry;
    const item = {};
    const id = Number(med.id);
    if (Number.isInteger(id) && id >= 1) item.id = id;
    if (typeof med.name === "string" && med.name.trim()) item.name = med.name.trim().slice(0, 150);

    const dosage = Number(entry.dosage);
    if (entry.dosage !== null && entry.dosage !== "" && Number.isFinite(dosage) && dosage >= 0) item.dosage = dosage;
    const unit = med.unit ?? entry.unit;
    if (typeof unit === "string" && unit.trim()) item.unit = unit.trim().slice(0, 30);
    const frequency = Number(entry.frequency);
    if (entry.frequency !== null && entry.frequency !== "" && Number.isFinite(frequency) && frequency >= 0) item.frequency = frequency;

    return item.id || item.name ? item : null;
}

function allergyName(allergy) {
    if (typeof allergy === "string") return allergy.trim();
    if (allergy && typeof allergy === "object") return String(allergy.name ?? "").trim();
    return "";
}

// The request body, or null when there is nothing to check. The backend accepts at most 50 of each list.
export function buildSafetyPayload({ medications = [], candidate = null, allergies = [] } = {}) {
    const meds = (Array.isArray(medications) ? medications : []).map(normalizeMedicationItem).filter(Boolean).slice(0, 50);
    const next = normalizeMedicationItem(candidate);
    if (!meds.length && !next) return null;
    // A single medication is still checked: it can be over its dose limit.
    const payload = {
        medications: meds,
        allergies: [...new Set((Array.isArray(allergies) ? allergies : []).map(allergyName).filter(Boolean))].slice(0, 50),
        include_fda_details: false,
    };
    if (next) payload.candidate = next;
    return payload;
}
