import { createClient } from "https://esm.sh/@supabase/supabase-js@2.90.1";
import { ORG_ID, adminClient, cors, decryptSecret, requireTrellisUser, rowObject, runPosthogQuery } from "../_shared/posthog.ts";
import { createBusinessOverviewCountsHandler } from "./handler.mjs";
import { normalizeRekkrdSignupCount, rekkrdSignupQuery } from "./rekkrd-signups.mjs";

type Actor = Exclude<Awaited<ReturnType<typeof requireTrellisUser>>, Response>;
type CountBranch = { id: string; slug: string; spoke_connection_id: string | null };

const atlUrl = "https://povudgtvzggnxwgtjexa.supabase.co";
const rejoiceUrl = "https://btjttjjmmebwwouuwvmh.supabase.co";
const onceUponADrawingUrl = "https://cdhymstkzhlxcucbzipr.supabase.co";
const peraHomeUrl = "https://rzxrsdgqmaxuozuksrlw.supabase.co";
const rekkrdPosthogHost = "https://us.posthog.com";
const rekkrdPosthogProject = "605974";

async function countSpokeSignups(branch: CountBranch, spokeUrl: string, startAt: string, endAt: string) {
  if (!branch.spoke_connection_id) return null;
  const hub = adminClient();
  const { data: connection, error: connectionError } = await hub.from("spoke_connections")
    .select("id").eq("id", branch.spoke_connection_id).eq("organization_id", ORG_ID)
    .eq("status", "active").in("supabase_url", [spokeUrl, spokeUrl + "/"]).maybeSingle();
  if (connectionError) throw connectionError;
  if (!connection) return null;

  const { data: serviceKey, error: keyError } = await hub.rpc("get_spoke_connection_key", {
    p_connection_id: connection.id,
  });
  if (keyError) throw keyError;
  if (typeof serviceKey !== "string" || !serviceKey) return null;

  const spoke = createClient(spokeUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await spoke.rpc("trellis_count_completed_signups", {
    p_start_at: startAt, p_end_at: endAt,
  }).abortSignal(AbortSignal.timeout(10_000));
  if (error) throw error;
  return data;
}

Deno.serve(createBusinessOverviewCountsHandler({
  cors,
  authorize: requireTrellisUser,
  async findBranch(actor: Actor, branchId: string) {
    const hub = adminClient();
    if (!["owner", "admin"].includes(actor.role)) {
      const { data: assignment, error } = await hub.from("trellis_user_branches")
        .select("id").eq("trellis_user_id", actor.operatorId).eq("branch_id", branchId).maybeSingle();
      if (error) throw error;
      if (!assignment) return null;
    }

    const { data: branch, error } = await hub.from("branches")
      .select("id,slug,spoke_connection_id").eq("id", branchId).eq("is_active", true).maybeSingle();
    if (error) throw error;
    return branch;
  },
  countBySlug: {
    async atlurbanfarms(branch: CountBranch, startAt: string, endAt: string) {
      const serviceKey = Deno.env.get("ATL_SPOKE_SERVICE_KEY");
      if (!serviceKey || !branch.spoke_connection_id) return null;

      // Use the reviewed ATL host for credentials. The saved branch binding must match.
      const { data: connection, error: connectionError } = await adminClient().from("spoke_connections")
        .select("id").eq("id", branch.spoke_connection_id).eq("organization_id", ORG_ID)
        .eq("status", "active").in("supabase_url", [atlUrl, atlUrl + "/"]).maybeSingle();
      if (connectionError) throw connectionError;
      if (!connection) return null;

      const atl = createClient(atlUrl, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data, error } = await atl.rpc("trellis_count_completed_signups", {
        p_start_at: startAt, p_end_at: endAt,
      });
      if (error) throw error;
      return data;
    },
    async "sweetwater-technology"(_branch: CountBranch, startAt: string, endAt: string) {
      const { count, error } = await adminClient().from("sw_client_accounts")
        .select("user_id", { count: "exact", head: true })
        .gte("created_at", startAt).lt("created_at", endAt);
      if (error) throw error;
      return count;
    },
    rejoice(branch: CountBranch, startAt: string, endAt: string) {
      return countSpokeSignups(branch, rejoiceUrl, startAt, endAt);
    },
    "once-upon-a-drawing"(branch: CountBranch, startAt: string, endAt: string) {
      return countSpokeSignups(branch, onceUponADrawingUrl, startAt, endAt);
    },
    "pera-home"(branch: CountBranch, startAt: string, endAt: string) {
      return countSpokeSignups(branch, peraHomeUrl, startAt, endAt);
    },
    async rekkrd(branch: CountBranch, startAt: string, endAt: string) {
      const { data: connection, error } = await adminClient().from("posthog_connections")
        .select("api_key_ciphertext").eq("organization_id", ORG_ID).eq("branch_id", branch.id)
        .eq("status", "active").eq("host_url", rekkrdPosthogHost).eq("project_id", rekkrdPosthogProject)
        .maybeSingle();
      if (error) throw error;
      if (!connection) return null;

      const apiKey = await decryptSecret(connection.api_key_ciphertext);
      const result = await runPosthogQuery(
        rekkrdPosthogHost, rekkrdPosthogProject, apiKey,
        rekkrdSignupQuery(startAt, endAt), "Trellis Rekkrd completed signups",
        AbortSignal.timeout(10_000),
      );
      return normalizeRekkrdSignupCount(rowObject(result).signed_up);
    },
  },
}));
