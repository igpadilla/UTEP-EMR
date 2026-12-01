// First initial + last name + "2026!UTEP", e.g. John Doe -> JDoe2026!UTEP
export function temporaryPassword({ firstName = "", lastName = "" }) {
    return firstName.trim().charAt(0).toUpperCase() + lastName.replace(/\s+/g, "") + "2026!UTEP";
}
