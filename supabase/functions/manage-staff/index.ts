import "@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "@supabase/server";
import { logAccountAction } from "../_shared/audit.mjs";
import { isDuplicateEmailError, validateStudentEmail, validateStudentIdentity } from "../_shared/student-validation.mjs";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(error: string, status: number) {
    return Response.json({ error }, { status });
}

export default {
    fetch: withSupabase({ auth: "user" }, async (req, ctx) => {
        const { data: { user }, error: authError } = await ctx.supabase.auth.getUser();
        if (authError || !user) return fail("You must be signed in.", 401);

        const db = ctx.supabaseAdmin;
        const { data: caller, error: callerError } = await db.from("profiles")
            .select("account_type, active, must_change_password").eq("user_id", user.id).maybeSingle();
        if (callerError) return fail("Unable to verify your account.", 500);
        if (!caller?.active || caller.account_type !== "admin" || caller.must_change_password) {
            return fail("Only active admins can manage staff accounts.", 403);
        }

        const params = new URL(req.url).searchParams;
        const accountType = params.get("accountType");
        if (accountType !== "admin" && accountType !== "instructor") return fail("Select admin or instructor accounts.", 400);
        const accountTypes = [accountType, `pending_${accountType}`];

        if (req.method === "GET") {
            const page = Number(params.get("page") ?? "1");
            const search = (params.get("search") ?? "").trim();
            const status = params.get("status") ?? "all";
            if (!Number.isSafeInteger(page) || page < 1 || page > 2147483647) {
                return fail("Page must be a positive whole number.", 400);
            }
            if (search.length > 254 || !["all", "active", "inactive"].includes(status)) {
                return fail("Use a search of at most 254 characters and a valid account status.", 400);
            }
            const { data, error } = await db.rpc("search_staff_accounts", {
                p_account_type: accountType, p_search: search, p_status: status, p_page: page,
            });
            return error ? fail(`Unable to load ${accountType} accounts. Please try again.`, 500) : Response.json(data);
        }

        if (!["POST", "PATCH"].includes(req.method)) return fail("Method not allowed.", 405);

        let body: Record<string, unknown>;
        try {
            const parsed = await req.json();
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
                return fail("The request body must be an object.", 400);
            }
            body = parsed;
        } catch {
            return fail("The request body must be valid JSON.", 400);
        }

        if (req.method === "POST") {
            let names, email;
            try {
                names = validateStudentIdentity(body);
                email = validateStudentEmail(body.email);
            } catch (error) {
                return fail((error as Error).message, 400);
            }
            const { password } = body;
            if (typeof password !== "string" || password.length < 8 || !/[a-z]/i.test(password) || !/\d/.test(password)) {
                return fail("The temporary password must contain at least 8 characters, including a letter and a number.", 400);
            }
            const { error: setupError } = await db.rpc("search_staff_accounts", { p_account_type: accountType, p_search: email });
            if (setupError) return fail("Staff account setup is unavailable until the database migration is applied.", 503);

            const { data, error } = await db.auth.admin.createUser({
                email, password, email_confirm: true,
                app_metadata: {
                    emr_admin_creator: user.id, emr_account_type: accountType,
                    emr_first_name: names.firstName, emr_last_name: names.lastName,
                },
            });
            if (isDuplicateEmailError(error)) return fail("That email is already in use.", 409);
            if (error || !data?.user) return fail(`Unable to create the ${accountType} account.`, 500);
            return Response.json({ account: { id: data.user.id, email, ...names } }, { status: 201 });
        }

        const { userId, firstName, lastName, email, active } = body;
        if (typeof userId !== "string" || !uuid.test(userId)) return fail("A valid account ID is required.", 400);

        const editingNames = firstName !== undefined || lastName !== undefined;
        const editingEmail = email !== undefined;
        const editingStatus = active !== undefined;
        if (Number(editingNames) + Number(editingEmail) + Number(editingStatus) !== 1) {
            return fail("Change names, email, or status in one request.", 400);
        }

        if (editingEmail) {
            let cleanEmail;
            try {
                cleanEmail = validateStudentEmail(email);
            } catch (error) {
                return fail((error as Error).message, 400);
            }
            const { data: target, error: targetError } = await db.from("profiles").select("user_id")
                .eq("user_id", userId).in("account_type", accountTypes).maybeSingle();
            if (targetError) return fail("Unable to verify the account.", 500);
            if (!target) return fail("Account not found.", 404);

            const { data, error } = await db.auth.admin.updateUserById(userId, { email: cleanEmail, email_confirm: true });
            if (isDuplicateEmailError(error)) return fail("That email is already in use.", 409);
            if (error || !data?.user) return fail("Unable to change the email.", 500);

            await logAccountAction(db, user.id, "EMAIL_CHANGED", userId, req);
            return Response.json({ account: { user_id: userId, email: data.user.email } });
        }

        const changes: { first_name?: string; last_name?: string; active?: boolean; updated_at: string } = {
            updated_at: new Date().toISOString(),
        };
        if (editingNames) {
            try {
                const names = validateStudentIdentity({ firstName, lastName });
                changes.first_name = names.firstName;
                changes.last_name = names.lastName;
            } catch (error) {
                return fail((error as Error).message, 400);
            }
        } else {
            if (typeof active !== "boolean") return fail("Active must be true or false.", 400);
            changes.active = active;
        }

        const { data: updated, error } = await db.from("profiles").update(changes)
            .eq("user_id", userId).in("account_type", accountTypes)
            .select("user_id, first_name, last_name, active").maybeSingle();
        if (error?.code === "P0001" && error.message === "Cannot remove the last active admin") {
            return fail("Keep at least one active admin. Ask another admin to finish setting up their account first.", 409);
        }
        if (error) return fail("Unable to update the account.", 500);
        if (!updated) return fail("Account not found.", 404);

        const action = editingNames ? "ACCOUNT_RENAMED" : updated.active ? "ACCOUNT_ACTIVATED" : "ACCOUNT_DEACTIVATED";
        await logAccountAction(db, user.id, action, userId, req);
        return Response.json({ account: updated });
    }),
};
