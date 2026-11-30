/**
 * Safely normalizes a name part, treating null/undefined/whitespace/"null" as empty.
 */
function cleanNamePart(value) {
    if (value == null) return "";
    const trimmed = String(value).trim();
    if (!trimmed || trimmed.toLowerCase() === "null" || trimmed.toLowerCase() === "undefined") {
        return "";
    }
    return trimmed;
}

/**
 * Formats "First Last" from a profile/patient object without rendering "null null".
 */
export function formatFullName(person, fallback = "—") {
    if (!person || typeof person !== "object") return fallback;

    const first = cleanNamePart(person.first_name ?? person.firstName);
    const last = cleanNamePart(person.last_name ?? person.lastName);
    const combined = [first, last].filter(Boolean).join(" ");
    if (combined) return combined;

    const full = cleanNamePart(person.full_name ?? person.name);
    if (full) return full;

    const email = cleanNamePart(person.email);
    if (email) return email;

    return fallback;
}

/**
 * Formats "Last, First" safely when either or both name fields are missing.
 */
export function formatLastFirst(person, fallback = "—") {
    if (!person || typeof person !== "object") return fallback;

    const first = cleanNamePart(person.first_name ?? person.firstName);
    const last = cleanNamePart(person.last_name ?? person.lastName);

    if (last && first) return `${last}, ${first}`;
    if (last || first) return last || first;

    return formatFullName(person, fallback);
}

/**
 * Extracts uppercase initials safely without "NN" from null values.
 */
export function formatInitials(person, fallback = "?") {
    if (!person || typeof person !== "object") return fallback;

    const first = cleanNamePart(person.first_name ?? person.firstName);
    const last = cleanNamePart(person.last_name ?? person.lastName);
    if (first || last) {
        return `${first[0] ?? ""}${last[0] ?? ""}`.toUpperCase() || fallback;
    }

    const full = cleanNamePart(person.full_name ?? person.name);
    if (full) {
        const parts = full.split(/\s+/).filter(Boolean);
        return parts.slice(0, 2).map((p) => p[0]).join("").toUpperCase() || fallback;
    }

    return fallback;
}
