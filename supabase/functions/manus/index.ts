// Trellis: Manus integration proxy
//
// Talks to the Manus Agent API (https://api.manus.ai) SERVER-SIDE so the org's
// Manus API key never reaches the browser. The key is read from tenant_secrets
// with the service_role key.
//
// Deploy WITH jwt verification (the default -- do NOT pass --no-verify-jwt).
//
// Ops (POST body):
//   { op: "test", apiKey? }      -> validate a Manus API key (typed or saved)
//   { op: "research", leadId }   -> kick off a deep-dive task for a lead
//
// The result is collected asynchronously by the `manus-poller` function (cron).

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { aiKeyUpdate } from "../_shared/ai-contract.mjs";

const HUB_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const MANUS_BASE = "https://api.manus.ai";
const ORG_ID = "00000000-0000-0000-0000-000000000001";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, apikey, x-client-info, x-supabase-api-version",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

async function getSecrets(db: SupabaseClient) {
  const { data, error } = await db
    .from("tenant_secrets")
    .select("manus_api_key, manus_model")
    .eq("organization_id", ORG_ID)
    .maybeSingle();
  if (error) throw new Error("Manus configuration unavailable");
  return {
    key: (data?.manus_api_key as string) || "",
    model: (data?.manus_model as string) || "manus-1.6",
  };
}

async function taskIsReadable(taskId: string, key: string): Promise<boolean> {
  // Manus task creation is asynchronous, but the task must become readable by
  // the same API key. A short retry window avoids recording jobs that can never
  // be polled and would otherwise sit in Trellis for three hours.
  for (const delay of [250, 750, 1500]) {
    await new Promise((resolve) => setTimeout(resolve, delay));
    const response = await fetch(`${MANUS_BASE}/v2/task.detail?task_id=${encodeURIComponent(taskId)}`, {
      headers: { "x-manus-api-key": key },
      redirect: "error",
    });
    if (response.ok) return true;
    if (response.status === 401 || response.status === 403) return false;
    if (response.status !== 404) return true; // Let the poller retry transient failures.
  }
  return false;
}

interface ResearchLead {
  id: string;
  branch_id: string;
  profile_id: string;
  source: string | null;
  notes: string | null;
  profile: Partial<Record<"first_name" | "last_name" | "email" | "phone", string | null>> | null;
}

// Build the deep-dive research prompt from a lead + its resolved profile.
function buildResearchPrompt(lead: ResearchLead): string {
  const p = lead.profile ?? {};
  const name = [p.first_name, p.last_name].filter(Boolean).join(" ").trim() || p.email || "Unknown contact";
  const lines = [
    `Contact name: ${name}`,
    p.email ? `Email: ${p.email}` : "",
    p.phone ? `Phone: ${p.phone}` : "",
    lead.source ? `Lead source: ${lead.source}` : "",
    lead.notes ? `Intake notes (may contain farm name, location, tower quantity, website and social links): ${lead.notes}` : "",
  ].filter(Boolean).join("\n");

  return [
    "You are a B2B sales research analyst for Sproutify Farm — farm-management software for aeroponic \"tower farm\" operations (tower capacity planning, seed-to-harvest workflows, task coordination). We partner with Tower Farm Corp to help new aeroponic farms get running.",
    "",
    "Produce a thorough but concise DEEP-DIVE DOSSIER on the following lead to prepare our team for outreach. Research the open web, including the contact's business website and social profiles if any are referenced in the notes.",
    "",
    "=== LEAD ===",
    lines,
    "=== END LEAD ===",
    "",
    "Cover, using clear Markdown sections with headings:",
    "1. Who they are — the person and their operation/business.",
    "2. Location & market context relevant to aeroponic/indoor farming.",
    "3. Online presence & signals — website, socials, recent activity, scale indicators.",
    "4. Fit & likely needs for Sproutify Farm; where our software would help most.",
    "5. Recommended outreach angle and specific talking points.",
    "6. Risks, gaps, and open questions to verify on a call.",
    "",
    "Rules: Output ONLY Markdown. Begin with a single H1 title naming the lead/operation. Be specific and cite what you actually found; clearly label anything uncertain or inferred. Do not fabricate details.",
  ].join("\n");
}

type Actor = { role: "owner" | "admin" | "operator"; memberId: string } | { role: "sweetwater" };

const denied = () => json({ ok: false, error: "Access denied." }, 403);
const isUuid = (id: unknown): id is string =>
  typeof id === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id);

// Same two internal membership sources as sweetwater-internal-guard.ts. Keep
// their identities distinct so a portal approval never grants tenant access.
async function authorize(req: Request, db: SupabaseClient, op: unknown): Promise<Actor | Response> {
  const authHeader = req.headers.get("Authorization") || "";
  const unauthenticated = () => json({ error: "Access denied." }, 401);
  if (!/^Bearer \S+$/i.test(authHeader) || authHeader.slice(7) === SERVICE_KEY) return unauthenticated();
  const authed = createClient(HUB_URL, ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  let userId: string;
  try {
    const { data, error } = await authed.auth.getUser();
    const user = data?.user;
    if (error || !user?.id || user.role !== "authenticated" || user.is_anonymous) return unauthenticated();
    userId = user.id;
  } catch {
    return unauthenticated();
  }

  try {
    const { data: member, error } = await db.from("trellis_users").select("id,role,status")
      .eq("auth_user_id", userId).maybeSingle();
    if (error) return denied();
    if (member === null && op === "research") {
      // Check the existing portal membership and MFA policy as the caller.
      // Never fall back on a disabled account, lookup error or missing role.
      const approval = await authed.rpc("sw_signalscout_can_access");
      return !approval.error && approval.data === true ? { role: "sweetwater" } : denied();
    }
    if (!member?.id || member.status !== "active") return denied();
    const role = member.role;
    if (role === "owner" || role === "admin" || (role === "operator" && op === "research")) {
      return { role, memberId: member.id };
    }
  } catch {
    return denied();
  }
  return denied();
}

async function authorizedBranch(db: SupabaseClient, actor: Actor, leadId: string): Promise<string | null> {
  // Resolve the branch from the lead before reading any profile or notes.
  const { data: target, error } = await db.from("leads").select("id,branch_id").eq("id", leadId).maybeSingle();
  if (error || !target || target.id !== leadId || !isUuid(target.branch_id)) return null;
  const branchId = target.branch_id;
  const branch = await db.from("branches").select("id,slug,is_active")
    .eq("id", branchId).eq("is_active", true).maybeSingle();
  if (branch.error || branch.data?.id !== branchId || branch.data.is_active !== true) return null;
  if (actor.role === "sweetwater" && branch.data.slug !== "sweetwater-technology") return null;
  if (actor.role === "operator") {
    const assignment = await db.from("trellis_user_branches").select("branch_role")
      .eq("trellis_user_id", actor.memberId).eq("branch_id", branchId).maybeSingle();
    if (assignment.error || !["lead", "member"].includes(assignment.data?.branch_role)) return null;
  }
  return branchId;
}

async function handle(req: Request) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  let body: { op?: unknown; leadId?: unknown; apiKey?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const op = body?.op;
  const db = createClient(HUB_URL, SERVICE_KEY);
  const actor = await authorize(req, db, op);
  if (actor instanceof Response) return actor;

  if (op === "test") {
    const failure = { ok: false, error: "Unable to verify the Manus connection." };
    try {
      // A supplied replacement is tested once, never persisted. Only omission
      // selects the saved key. Neither path can send a UI status marker.
      const key = aiKeyUpdate(body.apiKey === undefined ? (await getSecrets(db)).key : body.apiKey);
      if (!key) return json(failure);
      const resp = await fetch(`${MANUS_BASE}/v2/task.list?limit=1`, {
        headers: { "x-manus-api-key": key },
        redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) return json(failure);
      const payload = await resp.json();
      // v2 returns { ok: true, data: [...] }. Retain the legacy task list shape.
      return json(payload && !payload.error && payload.ok !== false &&
        ((payload.ok === true && Array.isArray(payload.data)) || Array.isArray(payload.tasks))
        ? { ok: true } : failure);
    } catch {
      return json(failure);
    }
  }

  if (op === "research") {
    if (!isUuid(body.leadId)) return json({ ok: false, error: "A valid lead ID is required." }, 400);
    const leadId = body.leadId.toLowerCase();
    const branchId = await authorizedBranch(db, actor, leadId);
    if (!branchId) return denied();

    // Recheck both IDs in the profile query in case the lead has moved.
    const { data: lead, error: leadErr } = await db
      .from("leads")
      .select("id, profile_id, branch_id, notes, source, profile:profiles(first_name,last_name,email,phone)")
      .eq("id", leadId)
      .eq("branch_id", branchId)
      .maybeSingle<ResearchLead>();
    if (leadErr || !lead || lead.id !== leadId || lead.branch_id !== branchId) return denied();

    const { key, model } = await getSecrets(db);
    if (!aiKeyUpdate(key)) {
      return json({ ok: false, code: "MANUS_NOT_CONFIGURED", error: "No Manus API key saved. Add it in Settings first." });
    }
    const prompt = buildResearchPrompt(lead);

    let taskId = "";
    let taskUrl = "";
    try {
      const resp = await fetch(`${MANUS_BASE}/v2/task.create`, {
        method: "POST",
        redirect: "error",
        headers: { "x-manus-api-key": key, "Content-Type": "application/json" },
        body: JSON.stringify({
          message: { content: [{ type: "text", text: prompt }] },
          agent_profile: model,
          hide_in_task_list: false,
          share_visibility: "private",
          title: "Trellis lead deep dive",
        }),
      });
      const payload = await resp.json().catch(() => ({}));
      if (!resp.ok || payload?.error || payload?.ok === false ||
        typeof payload?.task_id !== "string" || !/^[a-zA-Z0-9_-]{1,200}$/.test(payload.task_id)) {
        return json({ ok: false, error: "Manus could not start the research task." });
      }
      taskId = payload.task_id;
      const expectedUrl = `https://manus.im/app/${taskId}`;
      taskUrl = payload.task_url === expectedUrl ? expectedUrl : "";
      if (!(await taskIsReadable(taskId, key))) {
        return json({
          ok: false,
          error: "Manus created the task but cannot read it with the saved API key. Reconnect the Manus API key in Settings, then retry.",
        });
      }
    } catch {
      return json({ ok: false, error: "Could not confirm the Manus task. Check its status before retrying." });
    }

    const { data: row, error: insErr } = await db
      .from("lead_research")
      .insert({
        lead_id: lead.id,
        profile_id: lead.profile_id,
        branch_id: lead.branch_id,
        manus_task_id: taskId,
        manus_task_url: taskUrl,
        status: "running",
        model,
        prompt,
      })
      .select("id")
      .single();
    if (insErr) {
      return json({ ok: false, error: "Task created but could not be recorded." });
    }

    return json({ ok: true, research_id: row.id });
  }

  return json({ error: "Unknown operation." }, 400);
}

Deno.serve(async (req: Request) => {
  try {
    return await handle(req);
  } catch {
    return json({ ok: false, error: "Manus request failed." }, 500);
  }
});
