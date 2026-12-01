// Whole years from a "YYYY-MM-DD" date of birth to today, in local time.
// Returns null when there is no valid date of birth.
export function ageFromDob(dob, today = new Date()) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob ?? "");
    if (!match) return null;
    const [year, month, day] = match.slice(1).map(Number);
    let age = today.getFullYear() - year;
    const thisMonth = today.getMonth() + 1;
    if (thisMonth < month || (thisMonth === month && today.getDate() < day)) age -= 1;
    return age >= 0 ? age : null;
}


// The age to show: from the date of birth when there is one, otherwise the saved age.
export function patientAge(patient) {
    return ageFromDob(patient?.date_of_birth) ?? patient?.age ?? null;
}


// A "YYYY-MM-DD" date of birth as "Mar 14, 1958". Returns the value unchanged when it is not a date.
export function formatDob(dob) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob ?? "");
    if (!match) return dob || null;
    const [year, month, day] = match.slice(1).map(Number);
    return new Date(year, month - 1, day).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}
