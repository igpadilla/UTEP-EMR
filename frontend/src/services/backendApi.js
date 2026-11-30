import { supabase } from "../supabase.js";

// The optional FastAPI backend (diagnostics catalog, medication safety), only when configured.
// Without it, callers fall back or skip, so the app never sends the user's session token
// to an address nobody set up (such as their own computer).
export const API_BASE = import.meta.env?.VITE_API_BASE_URL || import.meta.env?.VITE_API_URL || null;
export const hasBackend = Boolean(API_BASE);

export async function fetchBackend(path, options = {}) {
    if (!API_BASE) throw new Error("No backend configured");
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    if (!token) throw new Error("No session token");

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
            const body = await response.json();
            if (body?.detail && typeof body.detail === "string") detail = body.detail;
        } catch {
            // not JSON
        }
        throw new Error(detail);
    }
    return response.json();
}
