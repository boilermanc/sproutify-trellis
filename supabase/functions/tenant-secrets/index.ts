// Deploy with gateway JWT verification enabled. Browsers receive configuration
// status only. Owners/admins can submit explicit write-only replacements
// against the revision they read. Reject legacy full settings round trips.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

import { AI_CONFIGURED, AI_FIELDS, aiKeyUpdate, aiStatus } from "../_shared/ai-contract.mjs";

const HUB_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

// Single-tenant today. The org is fixed server-side rather than taken from the
// request so a caller cannot enumerate other orgs' secrets by changing an id.
const ORG_ID = "00000000-0000-0000-0000-000000000001";

const cors = {
  "Cache-Control": "no-store",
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

const SETTINGS = ["active_llm", "manus_model", "resend_from_address"];
const CREDENTIALS = [
  ...AI_FIELDS, "xai_api_key", "n8n_webhook_chat", "n8n_webhook_workflow",
  "slack_webhook", "resend_token", "twilio_sid", "twilio_token",
  "woo_consumer_key", "woo_consumer_secret", "manus_api_key",
];
const ADMIN_FIELDS = [...SETTINGS, ...CREDENTIALS, "updated_at"];

type Fields = Record<string, unknown>;

function onlyFields(value: unknown, allowed: string[]): value is Fields {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).every((key) => allowed.includes(key));
}

// Postgres may emit microseconds and an explicit UTC offset. Keep that exact
// value for the equality predicate. JS Date would drop fractional precision.
function isRevision(value: unknown): value is string {
  if (typeof value !== "string" ||
    !/^(?!0000)\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.test(value)) {
    return false;
  }
  const date = value.slice(0, 10);
  return Number.isFinite(Date.parse(value)) && new Date(date).toISOString().startsWith(date);
}

function setting(key: string, value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 320) return undefined;
  if (key === "active_llm") return ["gemini", "openai", "anthropic"].includes(value) ? value : undefined;
  if (key === "manus_model") return ["manus-1.6", "manus-1.6-max", "manus-1.6-lite"].includes(value) ? value : undefined;
  if (key !== "resend_from_address" || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)) return undefined;
  const sender = value.trim();
  if (!sender) return "";
  const named = /^[^<>@]{1,100} <([^<>]+)>$/.exec(sender);
  const address = named?.[1] ?? sender;
  if (address.length > 254 || address.includes("..") ||
    !/^[a-z0-9_+%-][a-z0-9_.+%-]{0,63}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(address)) return undefined;
  return sender;
}

function configured(value: unknown): string {
  return typeof value === "string" && value.trim() ? AI_CONFIGURED : "";
}

function toConfig(row: Fields | null) {
  const r = row || {};
  return {
    revision: row?.updated_at ?? null,
    active_llm: setting("active_llm", r.active_llm) ?? "gemini",
    ...aiStatus(r, (name: string) => Deno.env.get(name) || ''),
    xai_api_key: configured(Deno.env.get("XAI_API_KEY")) || configured(r.xai_api_key),
    n8n_webhooks: {
      chat: configured(r.n8n_webhook_chat),
      workflow: configured(r.n8n_webhook_workflow),
    },
    slack_webhook: configured(r.slack_webhook),
    resend_token: configured(r.resend_token),
    resend_from_address: setting("resend_from_address", r.resend_from_address) ?? "",
    twilio_sid: configured(r.twilio_sid),
    twilio_token: configured(r.twilio_token),
    woo_consumer_key: configured(r.woo_consumer_key),
    woo_consumer_secret: configured(r.woo_consumer_secret),
    manus_api_key: configured(r.manus_api_key),
    manus_model: setting("manus_model", r.manus_model) ?? "manus-1.6",
  };
}

function buildPatch(changes: unknown, replacements: unknown): Record<string, string> | null {
  if (!onlyFields(changes, SETTINGS) || !onlyFields(replacements, CREDENTIALS)) return null;
  const patch: Record<string, string> = {};
  for (const [key, value] of Object.entries(changes)) {
    const checked = setting(key, value);
    if (checked === undefined) return null;
    patch[key] = checked;
  }
  for (const [key, value] of Object.entries(replacements)) {
    if (typeof value !== "string" || value.length > 4096) return null;
    if (!value.trim() || value.trim() === AI_CONFIGURED) continue;
    if (/[^\x21-\x7e]/.test(value)) return null;
    if (key === "slack_webhook" || key.startsWith("n8n_webhook_")) {
      try {
        const url = new URL(value);
        if (!/^https:\/\//i.test(value) || url.username || url.password || url.hash) return null;
      } catch { return null; }
    }
    if (AI_FIELDS.includes(key)) {
      try { aiKeyUpdate(value); } catch { return null; }
    }
    patch[key] = value;
  }
  return patch;
}

async function handle(req: Request) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  // verify_jwt=true already rejects anonymous callers at the gateway. This is a
  // second, explicit check so the function is still safe if it is ever
  // redeployed with --no-verify-jwt by mistake.
  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    return json({ error: "Missing Authorization header" }, 401);
  }
  const authed = createClient(HUB_URL, ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userErr } = await authed.auth.getUser();
  if (userErr || !userData?.user) {
    return json({ error: "Not authenticated" }, 401);
  }

  // All active members may read AI configuration status; only owners/admins
  // may manage credentials or read the other integration settings.
  const db = createClient(HUB_URL, SERVICE_KEY);
  const { data: secretManager, error: membershipError } = await db.from("trellis_users").select("role,status")
    .eq("auth_user_id", userData.user.id).eq("status", "active").maybeSingle();
  if (membershipError || secretManager?.status !== "active") {
    return json({ error: "Active Trellis membership required" }, 403);
  }
  const isAdmin = ["owner", "admin"].includes(secretManager.role);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  if (!onlyFields(body, ["op", "expectedRevision", "changes", "replacements"])) {
    return json({ error: "Invalid request" }, 400);
  }
  const op = body.op;

  if (op === "get") {
    if (Object.keys(body).length !== 1) return json({ error: "Invalid request" }, 400);
    const { data, error } = await db
      .from("tenant_secrets")
      .select((isAdmin ? ADMIN_FIELDS : ["active_llm", ...AI_FIELDS]).join(","))
      .eq("organization_id", ORG_ID)
      .maybeSingle<Record<string, unknown>>();

    if (error || (isAdmin && data !== null && !isRevision(data?.updated_at))) {
      return json({ error: "Could not read secrets" }, 500);
    }
    // No row yet is a legitimate first-run state, not an error.
    return json({ secrets: isAdmin ? toConfig(data) : {
      active_llm: setting("active_llm", data?.active_llm) ?? "gemini",
      ...aiStatus(data, (name: string) => Deno.env.get(name) || ''),
    } });
  }

  if (op === "save") {
    if (!isAdmin) return json({ error: 'Owner or admin access required' }, 403);
    const { expectedRevision } = body;
    const payload = buildPatch(body.changes, body.replacements);
    if (!payload || (expectedRevision !== null && !isRevision(expectedRevision))) {
      return json({ error: "Invalid settings update" }, 400);
    }
    if (!Object.keys(payload).length) {
      return json({ success: true, revision: expectedRevision });
    }

    // Advance even when two saves land within one millisecond. A first-time
    // insert must never overwrite a row another tab created in the meantime.
    const now = Date.now();
    payload.updated_at = new Date(expectedRevision === null ? now :
      Math.max(now, Date.parse(expectedRevision) + 1)).toISOString();
    const table = db.from("tenant_secrets");
    const query = expectedRevision === null
      ? table.insert({ organization_id: ORG_ID, ...payload })
      : table.update(payload).eq("organization_id", ORG_ID).eq("updated_at", expectedRevision);
    const { data, error } = await query.select("updated_at").maybeSingle();

    if ((expectedRevision === null && error?.code === "23505") ||
      (expectedRevision !== null && !error && !data)) {
      return json({ error: "Settings changed. Reload before saving." }, 409);
    }
    if (error || !isRevision(data?.updated_at) || data.updated_at === expectedRevision) {
      return json({ error: "Could not save secrets" }, 500);
    }
    return json({ success: true, revision: data.updated_at });
  }

  return json({ error: "Unknown operation" }, 400);
}

Deno.serve(async (req: Request) => {
  try {
    return await handle(req);
  } catch {
    // SDK and transport exceptions may contain sensitive request details.
    return json({ error: "Settings request failed" }, 500);
  }
});
