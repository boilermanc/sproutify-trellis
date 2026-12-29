import { createClient } from "https://esm.sh/@supabase/supabase-js@2.90.1";
import { ORG_ID, adminClient, cors, decryptSecret, requireTrellisUser, rowObject, runPosthogQuery } from "../_shared/posthog.ts";
import { createBusinessOverviewCountsHandler } from "./handler.mjs";
import { normalizeRekkrdSignupCount, rekkrdSignupQuery } from "./rekkrd-signups.mjs";
import { countFrontageSignups } from "./frontage-signups.mjs";
import { countPeraHomeSignups } from "../_shared/pera-home.mjs";
import { findReportingBranch } from "../_shared/reporting-branch.ts";

type CountBranch = { id: string; slug: string; spoke_connection_id: string | null };

const atlUrl = "https://povudgtvzggnxwgtjexa.supabase.co";
const rejoiceUrl = "https://btjttjjmmebwwouuwvmh.supabase.co";
const onceUponADrawingUrl = "https://cdhymstkzhlxcucbzipr.supabase.co";
const posthogHost = "https://us.posthog.com";
const rekkrdPosthogProject = "605974";
const homePosthogProject = "614240";
const homeUrl = "https://xzckfyipgrgpwnydddev.supabase.co";
const rekkrdUrl = "https://cvqqiuhloefvaaacwxkg.supabase.co";

async function reportingSpoke(branch: CountBranch, spokeUrl: string) {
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

  return createClient(spokeUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function countSpokeSignups(branch: CountBranch, spokeUrl: string, startAt: string, endAt: string) {
  const spoke = await reportingSpoke(branch, spokeUrl);
  if (!spoke) return null;
  const { data, error } = await spoke.rpc("trellis_count_completed_signups", {
    p_start_at: startAt, p_end_at: endAt,
  }).abortSignal(AbortSignal.timeout(10_000));
  if (error) throw error;
  return data;
}

async function countBilling(branch: CountBranch, url: string, start: string, end: string, endingBefore: string) {
  const spoke = await reportingSpoke(branch, url);
  if (!spoke) return null;
  const { data, error } = await spoke.rpc("trellis_business_billing", {
    p_start_at: start, p_end_at: end, p_ending_before: endingBefore,
  }).abortSignal(AbortSignal.timeout(10_000));
  if (error) throw error;
  return data;
}

async function posthogKey(branch: CountBranch, project: string) {
  const { data, error } = await adminClient().from("posthog_connections")
    .select("api_key_ciphertext").eq("organization_id", ORG_ID).eq("branch_id", branch.id)
    .eq("status", "active").eq("host_url", posthogHost).eq("project_id", project).maybeSingle();
  if (error) throw error;
  return data ? decryptSecret(data.api_key_ciphertext) : null;
}

// Home's verified payment ledger can be empty during a provider outage.
// Require the same recent worker readiness signal used by Reports.
async function homePaymentReady(branch: CountBranch, start: string) {
  const key = await posthogKey(branch, homePosthogProject);
  if (!key) return false;
  const coverage = await runPosthogQuery(posthogHost, homePosthogProject, key,
    `SELECT properties.tracking_started_at, properties.payment_tracking_ready FROM events
     WHERE event = 'home analytics synced' AND distinct_id = 'home-analytics-worker'
       AND timestamp >= now() - INTERVAL 24 HOUR AND timestamp <= now()
     ORDER BY timestamp DESC LIMIT 1`, "Trellis Home payment coverage", AbortSignal.timeout(6_000));
  const [since, ready] = coverage.results?.[0] || [];
  return ready === true && typeof since === "string" && Date.parse(since) <= Date.parse(start);
}

Deno.serve(createBusinessOverviewCountsHandler({
  cors,
  authorize: requireTrellisUser,
  findBranch: findReportingBranch,
  billingBySlug: {
    async "sproutify-home"(branch: CountBranch, start: string, end: string, endingBefore: string) {
      const [counts, ready] = await Promise.all([
        countBilling(branch, homeUrl, start, end, endingBefore),
        homePaymentReady(branch, start).catch(() => false),
      ]);
      return counts && { ...counts, paying: ready ? counts.paying : null };
    },
    rekkrd(branch: CountBranch, start: string, end: string, endingBefore: string) {
      return countBilling(branch, rekkrdUrl, start, end, endingBefore);
    },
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
      return countPeraHomeSignups(adminClient(), ORG_ID, branch, startAt, endAt, Deno.env.get("PERA_HOME_TRELLIS_COUNT_SECRET"));
    },
    frontageiq(_branch: CountBranch, startAt: string, endAt: string) {
      return countFrontageSignups(startAt, endAt, Deno.env.get("FRONTAGEIQ_TRELLIS_COUNT_SECRET"));
    },
    async rekkrd(branch: CountBranch, startAt: string, endAt: string) {
      const apiKey = await posthogKey(branch, rekkrdPosthogProject);
      if (!apiKey) return null;
      const result = await runPosthogQuery(
        posthogHost, rekkrdPosthogProject, apiKey,
        rekkrdSignupQuery(startAt, endAt), "Trellis Rekkrd completed signups",
        AbortSignal.timeout(10_000),
      );
      return normalizeRekkrdSignupCount(rowObject(result).signed_up);
    },
  },
}));
