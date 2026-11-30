// HIPAA audit trail for account changes made by edge functions.
// They use the service role, so the database can't tell which user asked; record it here.
// req (optional) is the incoming request, used to record the caller's IP address and browser.
export async function logAccountAction(admin, actorId, action, userId, req = null) {
    const header = (name) => req?.headers?.get?.(name) ?? null;
    const ip = (header("cf-connecting-ip") ?? header("x-forwarded-for") ?? header("x-real-ip"))?.split(",")[0].trim() || null;
    const userAgent = header("user-agent")?.slice(0, 300) ?? null;
    const { error } = await admin.from("phi_audit_log")
        .insert({ actor_id: actorId, action, table_name: "profiles", record_id: userId, ip_address: ip, user_agent: userAgent });
    if (error) console.error("Could not write the audit entry for", action);
}
