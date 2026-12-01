import { supabase } from "../supabase.js";

function staffAccounts(accountType) {
    async function request(options, filters) {
        const params = new URLSearchParams({ ...filters, accountType });
        const { data, error } = await supabase.functions.invoke(`manage-staff?${params}`, options);
        if (!error) return data;

        const details = error.context instanceof Response ? await error.context.json().catch(() => null) : null;
        throw new Error(details?.error || error.message || "The account request failed.");
    }

    return {
        async create({ firstName, lastName, email, password }) {
            const data = await request({ method: "POST", body: { firstName, lastName, email, password } });
            if (!data?.account?.id) throw new Error("The new account response was invalid.");
            return data.account;
        },
        async list(page, { search, status }) {
            const data = await request({ method: "GET" }, { page: String(page), search, status });
            if (!Array.isArray(data?.accounts) || !Number.isInteger(data.page) || data.page < 1
                || !Number.isInteger(data.pageSize) || data.pageSize < 1
                || !Number.isInteger(data.total) || data.total < 0) {
                throw new Error("The account list response was invalid.");
            }
            return data;
        },
        async update(userId, changes) {
            const data = await request({ method: "PATCH", body: { ...changes, userId } });
            if (!data?.account) throw new Error("The account update response was invalid.");
            return data.account;
        },
    };
}

export const adminAccounts = staffAccounts("admin");
export const instructorAccounts = staffAccounts("instructor");
