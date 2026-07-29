// Admin user management. Runs server-side with the service role; callable only
// by staff whose session has passed MFA (aal2). All actions audited.
import { createClient } from "npm:@supabase/supabase-js@2";

const ORIGIN = "https://portal.jumbitech.com";
const cors = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { error: "POST only" });

  const url = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

  // ---- Authenticate and authorise the caller: staff + aal2, no exceptions.
  const auth = req.headers.get("Authorization") ?? "";
  const jwt = auth.replace(/^Bearer\s+/i, "");
  if (!jwt) return json(401, { error: "Missing token" });

  const { data: userData, error: userErr } = await admin.auth.getUser(jwt);
  if (userErr || !userData?.user) return json(401, { error: "Invalid session" });
  const caller = userData.user;

  let aal = "aal1";
  try { aal = JSON.parse(atob(jwt.split(".")[1])).aal ?? "aal1"; } catch { /* fall through */ }
  if (aal !== "aal2") return json(403, { error: "MFA required" });

  const { data: prof } = await admin.from("profiles").select("role").eq("id", caller.id).single();
  if (prof?.role !== "staff") return json(403, { error: "Staff only" });

  const body = await req.json().catch(() => ({}));
  const action = body.action as string;

  const auditRow = (action: string, entity_id: string, detail: Record<string, unknown>) =>
    admin.from("audit_log").insert({ actor: caller.id, action, entity: "user", entity_id, detail });

  try {
    // -------------------------------------------------- invite a new user
    if (action === "invite") {
      const email = String(body.email ?? "").trim().toLowerCase();
      const fullName = String(body.full_name ?? "").trim();
      const role = ["candidate", "staff", "client"].includes(body.role) ? body.role : "candidate";
      const isTest = Boolean(body.is_test);
      if (!email) return json(400, { error: "Email required" });

      // Two onboarding modes: a temporary password set by staff (preferred,
      // no email dependency), or the emailed invite link.
      const tempPassword = body.password ? String(body.password) : null;
      let emailed = false;
      let userId: string | null = null;

      if (tempPassword) {
        if (tempPassword.length < 10) return json(400, { error: "Temporary password must be at least 10 characters" });
        const { data: created, error: cErr } = await admin.auth.admin.createUser({
          email,
          password: tempPassword,
          email_confirm: true,
          user_metadata: { full_name: fullName, invited: true },
        });
        if (cErr) return json(400, { error: cErr.message });
        userId = created?.user?.id ?? null;
      } else {
        const { data: invited, error: invErr } = await admin.auth.admin.inviteUserByEmail(email, {
          data: { full_name: fullName, invited: true },
        });
        userId = invited?.user?.id ?? null;
        if (!invErr) emailed = true;
        if (invErr && !/already/i.test(invErr.message)) return json(400, { error: invErr.message });
      }

      if (!userId) {
        const { data: found } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
        userId = found?.users?.find((u) => u.email === email)?.id ?? null;
      }
      if (!userId) return json(500, { error: "User creation failed" });

      // Set the intended role on the profile the signup trigger created.
      await admin.from("profiles").update({ full_name: fullName, role, is_test: isTest }).eq("id", userId);

      let setupLink: string | null = null;
      if (!tempPassword) {
        const { data: linkData } = await admin.auth.admin.generateLink({ type: "recovery", email });
        setupLink = linkData?.properties?.action_link ?? null;
      }
      await auditRow("user.invite", userId, { email, role, emailed, mode: tempPassword ? "password" : "link" });
      return json(200, { ok: true, emailed, user_id: userId, setup_link: setupLink });
    }

    // ------------------------------------------ password reset for a user
    if (action === "reset") {
      const userId = String(body.user_id ?? "");
      const { data: u } = await admin.auth.admin.getUserById(userId);
      if (!u?.user?.email) return json(404, { error: "User not found" });
      const { data: linkData, error: lErr } = await admin.auth.admin.generateLink({ type: "recovery", email: u.user.email });
      if (lErr) return json(400, { error: lErr.message });
      await auditRow("user.reset_link", userId, { email: u.user.email });
      return json(200, { ok: true, reset_link: linkData?.properties?.action_link ?? null });
    }

    // --------------------------------------------------- edit user details
    if (action === "update") {
      const userId = String(body.user_id ?? "");

      // Account email (the sign-in identity).
      if (body.email) {
        const email = String(body.email).trim().toLowerCase();
        const { error: upErr } = await admin.auth.admin.updateUserById(userId, { email, email_confirm: true });
        if (upErr) return json(400, { error: upErr.message });
        await admin.from("profiles").update({ email }).eq("id", userId);
      }

      // Core profile: name, role, client organisation.
      const prof: Record<string, unknown> = {};
      if (body.full_name !== undefined) prof.full_name = String(body.full_name);
      if (body.role !== undefined && ["candidate", "staff", "client"].includes(body.role)) prof.role = body.role;
      if (body.client_id !== undefined) prof.client_id = body.client_id || null;
      if (body.mfa_exempt !== undefined) prof.mfa_exempt = Boolean(body.mfa_exempt);
      if (body.is_test !== undefined) {
        // Staff accounts must stay visible: refuse rather than silently ignore.
        const targetRole = (prof.role as string) ?? (await admin.from("profiles").select("role").eq("id", userId).single()).data?.role;
        if (Boolean(body.is_test) && targetRole === "staff") {
          return json(400, { error: "Staff accounts cannot be marked as test accounts" });
        }
        prof.is_test = Boolean(body.is_test);
      }
      if (Object.keys(prof).length) {
        prof.updated_at = new Date().toISOString();
        const { error: pErr } = await admin.from("profiles").update(prof).eq("id", userId);
        if (pErr) return json(400, { error: pErr.message });
      }

      // Extended candidate details.
      const detailKeys = ["headline", "phone", "location", "skills", "bio"] as const;
      const detail: Record<string, unknown> = {};
      for (const k of detailKeys) if (body[k] !== undefined) detail[k] = String(body[k]);
      if (Object.keys(detail).length) {
        const { error: dErr } = await admin.from("candidate_profiles").upsert({
          candidate_id: userId, ...detail, updated_at: new Date().toISOString(),
        });
        if (dErr) return json(400, { error: dErr.message });
      }

      await auditRow("user.update", userId, { fields: Object.keys(body).filter((k) => k !== "action" && k !== "user_id") });
      return json(200, { ok: true });
    }

    // -------------------------------- staff sets a temporary password directly
    if (action === "set_password") {
      const userId = String(body.user_id ?? "");
      const password = String(body.password ?? "");
      if (password.length < 10) return json(400, { error: "Temporary password must be at least 10 characters" });
      const { data: u } = await admin.auth.admin.getUserById(userId);
      if (!u?.user) return json(404, { error: "User not found" });
      const meta = { ...(u.user.user_metadata ?? {}), must_set_password: true };
      const { error: pErr } = await admin.auth.admin.updateUserById(userId, {
        password,
        user_metadata: meta,
      });
      if (pErr) return json(400, { error: pErr.message });
      await auditRow("user.temp_password", userId, {});
      return json(200, { ok: true });
    }

    // ------------------------------- MFA exemption + clearing enrolled factors
    if (action === "set_mfa") {
      const userId = String(body.user_id ?? "");
      const exempt = Boolean(body.exempt);
      const { error: eErr } = await admin.from("profiles").update({ mfa_exempt: exempt }).eq("id", userId);
      if (eErr) return json(400, { error: eErr.message });
      // When exempting, remove any enrolled factor so the user is not prompted.
      if (exempt) {
        const { data: factors } = await admin.auth.admin.mfa.listFactors({ userId });
        for (const f of factors?.factors ?? []) {
          await admin.auth.admin.mfa.deleteFactor({ userId, id: f.id });
        }
      }
      await auditRow(exempt ? "user.mfa_off" : "user.mfa_on", userId, {});
      return json(200, { ok: true });
    }

    // ------------------------------------ clear MFA so a user can re-enrol
    if (action === "reset_mfa") {
      const userId = String(body.user_id ?? "");
      const { data: factors } = await admin.auth.admin.mfa.listFactors({ userId });
      for (const f of factors?.factors ?? []) {
        await admin.auth.admin.mfa.deleteFactor({ userId, id: f.id });
      }
      await auditRow("user.mfa_reset", userId, {});
      return json(200, { ok: true });
    }

    // ------------------------------------------------ disable / re-enable
    if (action === "set_active") {
      const userId = String(body.user_id ?? "");
      const active = Boolean(body.active);
      const { error: bErr } = await admin.auth.admin.updateUserById(userId, {
        ban_duration: active ? "none" : "876000h",
      });
      if (bErr) return json(400, { error: bErr.message });
      await auditRow(active ? "user.enable" : "user.disable", userId, {});
      return json(200, { ok: true });
    }

    return json(400, { error: "Unknown action" });
  } catch (e) {
    return json(500, { error: String(e) });
  }
});
