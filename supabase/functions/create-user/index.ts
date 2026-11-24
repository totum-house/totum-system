import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";

// ============================================================
// create-user — admin cria um usuário de login + profile.
// Corrige: botão "Novo Usuário" em /usuarios não gravava nada.
// - Só admin (user_roles) ou master chama.
// - organization_id vem SEMPRE do profile do chamador (master pode informar outro).
// - is_master nunca é aceito do cliente.
// - Não depende de SMTP: devolve o link de definição de senha para o admin repassar.
// ============================================================

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STATUSES = new Set(["ativo", "inativo", "bloqueado", "pendente"]);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "Método não permitido" });

  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: { user: caller }, error: uErr } = await userClient.auth.getUser();
    if (uErr || !caller) return json(401, { error: "Não autenticado" });

    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { autoRefreshToken: false, persistSession: false },
      db: { schema: "totum_system" },
    });

    const { data: callerProfile } = await admin
      .from("profiles").select("organization_id, is_master").eq("user_id", caller.id).maybeSingle();
    const { data: isAdmin } = await admin.rpc("is_admin", { _user_id: caller.id });
    const isMaster = !!callerProfile?.is_master;
    if (!isAdmin && !isMaster) return json(403, { error: "Sem permissão" });

    const body = await req.json();
    const fullName = String(body.full_name ?? "").trim();
    const email = String(body.email ?? "").trim().toLowerCase();
    const phone = body.phone ? String(body.phone).trim() : null;
    const roleId = body.role_id ? String(body.role_id) : null;
    const status = STATUSES.has(body.status) ? body.status : "ativo";
    const departmentName = body.department ? String(body.department).trim() : "";

    if (!fullName) return json(400, { error: "Nome é obrigatório" });
    if (!EMAIL_RE.test(email)) return json(400, { error: "E-mail inválido" });
    if (!roleId) return json(400, { error: "Perfil de acesso é obrigatório" });

    // Tenant: sempre o do chamador; só master pode escolher outro.
    const orgId: string | null =
      isMaster && body.organization_id ? String(body.organization_id) : callerProfile?.organization_id ?? null;
    if (!orgId) return json(400, { error: "Organização do usuário não definida" });

    // Perfil de acesso precisa existir.
    const { data: role } = await admin.from("roles").select("id").eq("id", roleId).maybeSingle();
    if (!role) return json(400, { error: "Perfil de acesso inexistente" });

    // E-mail já em uso?
    const { data: existing } = await admin.from("profiles").select("id").ilike("email", email).maybeSingle();
    if (existing) return json(409, { error: "Já existe um usuário com este e-mail" });

    // Departamento (por nome, na organização).
    let departmentId: string | null = null;
    if (departmentName) {
      const { data: dept } = await admin
        .from("departments").select("id").eq("organization_id", orgId).ilike("name", departmentName).maybeSingle();
      departmentId = dept?.id ?? null;
    }

    // Cria o login com senha aleatória (o usuário define a própria pelo link).
    const randomPassword = crypto.randomUUID() + crypto.randomUUID();
    const { data: created, error: cErr } = await admin.auth.admin.createUser({
      email,
      password: randomPassword,
      email_confirm: true,
      user_metadata: { full_name: fullName, organization_id: orgId },
    });
    if (cErr || !created?.user) {
      return json(400, { error: cErr?.message ?? "Falha ao criar o login" });
    }
    const newUserId = created.user.id;

    // Profile: o trigger handle_new_user pode ou não existir no banco real; upsert cobre os dois casos.
    const { data: profile, error: pErr } = await admin
      .from("profiles")
      .upsert(
        {
          user_id: newUserId,
          email,
          full_name: fullName,
          phone,
          role_id: roleId,
          department_id: departmentId,
          status,
          organization_id: orgId,
          client_id: "totum",
          is_master: false,
        },
        { onConflict: "user_id" },
      )
      .select("id")
      .single();
    if (pErr || !profile) {
      // Desfaz o login órfão: evita e-mail "preso" sem profile.
      await admin.auth.admin.deleteUser(newUserId);
      return json(400, { error: pErr?.message ?? "Falha ao criar o perfil do usuário" });
    }

    // Link para o usuário definir a senha (sem depender de SMTP).
    let setPasswordLink: string | undefined;
    const { data: link } = await admin.auth.admin.generateLink({ type: "recovery", email });
    setPasswordLink = link?.properties?.action_link;

    try {
      await admin.rpc("log_audit", {
        _user_id: caller.id,
        _action: "Usuário criado",
        _entity_type: "usuario",
        _detail: `Usuário ${fullName} (${email}) criado por admin`,
      });
    } catch (_) { /* auditoria é best-effort */ }

    return json(200, { success: true, profile_id: profile.id, user_id: newUserId, setPasswordLink });
  } catch (e) {
    return json(500, { error: String(e) });
  }
});
