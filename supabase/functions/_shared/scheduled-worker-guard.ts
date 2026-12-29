import { requireInternalUser } from "./sweetwater-internal-guard.ts";

// Scheduled workers use an explicitly configured copy of the hub's existing
// service-role key. Keep this binding scoped to workers; never accept JWT claims
// alone or fall back to the public anon/publishable key.
export async function requireScheduledWorkerUser(req: Request): Promise<Response | null> {
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json",
  };
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers });

  const schedulerKey = Deno.env.get("TRELLIS_SCHEDULER_SERVICE_ROLE_KEY") || "";
  const token = req.headers.get("authorization")?.replace(/^Bearer /i, "") || "";
  if (schedulerKey && token === schedulerKey) return null;
  return requireInternalUser(req);
}
