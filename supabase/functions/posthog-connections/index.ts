import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  ORG_ID,
  adminClient,
  cors,
  decryptSecret,
  encryptSecret,
  hashWebhookSecret,
  json,
  newWebhookSecret,
  normalizeHost,
  normalizeNameList,
  requireTrellisUser,
  runPosthogQuery,
} from "../_shared/posthog.ts";
import { getPosthogBranchDefaults } from "../_shared/posthog-contract.mjs";
import { canReadPosthogConnection, hasFixedPosthogProject, matchesPosthogProject, posthogWebhookBranch } from "../_shared/posthog-access.mjs";
import { BRIEF_SLUG } from "../_shared/posthog-morning-brief.mjs";
import { findReportingBranch } from "../_shared/reporting-branch.ts";

function publicConnection(row: Record<string, any>) {
  return {
    id: row.id,
    organization_id: row.organization_id,
    branch_id: row.branch_id,
    branch_name: row.branches?.name || null,
    branch_slug: row.branches?.slug || null,
    host_url: row.host_url,
    project_id: row.project_id,
    api_key_preview: row.api_key_preview,
    allowed_events: row.allowed_events || [],
    allowed_properties: row.allowed_properties || [],
    status: row.status,
    last_successful_query_at: row.last_successful_query_at,
    last_event_at: row.last_event_at,
    last_error: row.last_error,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }

  const isMutation = ["save", "delete", "rotate_webhook_secret"].includes(body?.op);
  const operator = await requireTrellisUser(req, isMutation ? ["owner", "admin"] : undefined);
  if (operator instanceof Response) return operator;

  const db = adminClient();
  const op = body?.op;

  if (op === "list") {
    const { data, error } = await db
      .from("posthog_connections")
      .select("id,organization_id,branch_id,host_url,project_id,api_key_preview,allowed_events,allowed_properties,status,last_successful_query_at,last_event_at,last_error,created_at,updated_at,branches(name,slug,is_active)")
      .eq("organization_id", ORG_ID)
      .order("created_at", { ascending: true });
    if (error) return json({ error: "Could not load PostHog connections" }, 500);
    const connections = [];
    for (const row of data || []) {
      if (await canReadPosthogConnection(row, operator, findReportingBranch)) connections.push(publicConnection(row));
    }
    return json({ connections });
  }

  if (op === "save") {
    const branchId = String(body.branch_id || "");
    const hostUrl = normalizeHost(body.host_url);
    const projectId = String(body.project_id || "").trim();
    if (!/^[0-9]+$/.test(projectId)) return json({ error: "A numeric PostHog project ID is required" }, 400);
    if (!hostUrl) return json({ error: "A valid HTTPS PostHog host is required" }, 400);

    const { data: branch } = await db.from("branches").select("id,slug").eq("id", branchId).eq("is_active", true).maybeSingle();
    if (!branch) return json({ error: "Active branch not found" }, 404);
    if (!matchesPosthogProject(branch.slug, hostUrl, projectId)) {
      return json({ error: "PostHog project does not match this branch" }, 400);
    }

    const { data: existing } = await db
      .from("posthog_connections")
      .select("*")
      .eq("organization_id", ORG_ID)
      .eq("branch_id", branchId)
      .maybeSingle();

    const suppliedKey = String(body.api_key || "").trim();
    if (!suppliedKey && !existing) return json({ error: "A PostHog personal API key is required" }, 400);
    let apiKey: string;
    try {
      apiKey = suppliedKey || await decryptSecret(existing.api_key_ciphertext);
      await runPosthogQuery(hostUrl, projectId, apiKey, "SELECT 1 AS ok", "Trellis connection test");
    } catch (error) {
      return json({ error: !hasFixedPosthogProject(branch.slug) && error instanceof Error ? error.message : "PostHog connection test failed" }, 400);
    }

    const aggregateOnly = branch.slug === BRIEF_SLUG;
    const webhookSecret = existing || aggregateOnly ? null : newWebhookSecret();
    const defaults = getPosthogBranchDefaults(branch.slug);
    const fixed = hasFixedPosthogProject(branch.slug);
    const allowedEvents = fixed ? defaults.allowed_events : normalizeNameList(body.allowed_events, defaults.allowed_events);
    const allowedProperties = fixed ? defaults.allowed_properties : normalizeNameList(body.allowed_properties, defaults.allowed_properties);
    const now = new Date().toISOString();
    const row = {
      organization_id: ORG_ID,
      branch_id: branchId,
      host_url: hostUrl,
      project_id: projectId,
      api_key_ciphertext: suppliedKey ? await encryptSecret(apiKey) : existing.api_key_ciphertext,
      api_key_preview: `${apiKey.slice(0, 7)}…${apiKey.slice(-4)}`,
      // This column is required. Aggregate-only connections have no usable webhook secret.
      webhook_secret_hash: aggregateOnly ? "disabled" : existing?.webhook_secret_hash || await hashWebhookSecret(webhookSecret!),
      allowed_events: allowedEvents,
      allowed_properties: allowedProperties,
      status: "active",
      last_successful_query_at: now,
      last_error: null,
      updated_at: now,
    };

    let saved: any;
    let saveError: any;
    if (existing) {
      const result = await db.from("posthog_connections").update(row).eq("id", existing.id).select("*,branches(name,slug)").single();
      saved = result.data; saveError = result.error;
    } else {
      const result = await db.from("posthog_connections").insert(row).select("*,branches(name,slug)").single();
      saved = result.data; saveError = result.error;
    }
    if (saveError || !saved) return json({ error: "Could not save PostHog connection" }, 500);
    return json({ connection: publicConnection(saved), webhook_secret: webhookSecret });
  }

  if (op === "test") {
    const connectionId = String(body.connection_id || "");
    const { data: connection } = await db.from("posthog_connections").select("*,branches(slug,is_active)").eq("id", connectionId).eq("organization_id", ORG_ID).maybeSingle();
    if (!connection || !await canReadPosthogConnection(connection, operator, findReportingBranch)) {
      return json({ error: "Connection not found" }, 404);
    }
    try {
      const apiKey = await decryptSecret(connection.api_key_ciphertext);
      await runPosthogQuery(connection.host_url, connection.project_id, apiKey, "SELECT 1 AS ok", "Trellis connection test");
      const now = new Date().toISOString();
      await db.from("posthog_connections").update({ status: "active", last_error: null, last_successful_query_at: now, updated_at: now }).eq("id", connectionId);
      return json({ success: true, tested_at: now });
    } catch (error) {
      const message = !hasFixedPosthogProject(connection.branches?.slug) && error instanceof Error ? error.message : "Connection test failed";
      await db.from("posthog_connections").update({ status: "error", last_error: message, updated_at: new Date().toISOString() }).eq("id", connectionId);
      return json({ success: false, error: message }, 400);
    }
  }

  if (op === "rotate_webhook_secret") {
    const connectionId = String(body.connection_id || "");
    const { data: connection } = await db.from("posthog_connections").select("host_url,project_id,branches(slug)")
      .eq("id", connectionId).eq("organization_id", ORG_ID).maybeSingle();
    if (!posthogWebhookBranch(connection)) {
      return json({ error: "Webhook unavailable for this connection" }, 404);
    }
    const secret = newWebhookSecret();
    const { data, error } = await db
      .from("posthog_connections")
      .update({ webhook_secret_hash: await hashWebhookSecret(secret), updated_at: new Date().toISOString() })
      .eq("id", connectionId)
      .eq("organization_id", ORG_ID)
      .select("id")
      .maybeSingle();
    if (error || !data) return json({ error: "Connection not found" }, 404);
    return json({ webhook_secret: secret });
  }

  if (op === "delete") {
    const connectionId = String(body.connection_id || "");
    const { error } = await db.from("posthog_connections").delete().eq("id", connectionId).eq("organization_id", ORG_ID);
    if (error) return json({ error: "Could not delete PostHog connection" }, 500);
    return json({ success: true });
  }

  return json({ error: `Unknown op: ${op}` }, 400);
});
