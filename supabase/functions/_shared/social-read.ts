import { adminClient, json, requireTrellisUser, secureEqual, SERVICE_KEY } from "./posthog.ts";
import { findReportingBranch } from "./reporting-branch.ts";

export { adminClient, cors, json } from "./posthog.ts";

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}

export async function authorizeRead(req: Request, branchId: string, purpose: "insights" | "test") {
  const denied = () => json({ error: "Branch access required." }, 403);
  // The S4 Daily Brand Metrics worker uses the Hub Supabase credential.
  // An API key header alone, a claimed role or a user JWT cannot select this path.
  if (purpose === "insights" && SERVICE_KEY && secureEqual(req.headers.get("authorization") ?? "", "Bearer " + SERVICE_KEY)) {
    const { data, error } = await adminClient().from("branches").select("id")
      .eq("id", branchId).eq("is_active", true).maybeSingle();
    return !error && data?.id === branchId ? null : denied();
  }
  const roles = purpose === "test" ? ["owner", "admin"] : ["owner", "admin", "operator"];
  const actor = await requireTrellisUser(req, roles);
  if (actor instanceof Response) return actor;
  const branch = await findReportingBranch(actor, branchId);
  return branch?.id === branchId ? null : denied();
}

export interface Credential {
  success: boolean;
  status: string;
  branch_id: string;
  platform: string;
  access_token: string;
  branch_social_account_id?: string | null;
  token_expires_at?: string | null;
  platform_user_id?: string;
  expected_external_account_id?: string;
  platform_metadata?: Record<string, unknown>;
}

export function matchesCredential(cred: Credential | null, branch: string, platform: string, account: string | null = null): cred is Credential {
  return cred?.success === true && cred.status === "active" && cred.branch_id === branch && cred.platform === platform
    && (cred.branch_social_account_id ?? null) === account
    && typeof cred.access_token === "string" && !!cred.access_token.trim()
    && (cred.token_expires_at == null || Date.parse(cred.token_expires_at) > Date.now());
}

// Never put credentials in request URLs or expose provider errors or thrown messages.
export async function providerRead(url: string, token: string) {
  try {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` }, redirect: "error", signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) return null;
    const body = await response.json();
    const tiktokSuccess = url.startsWith("https://open.tiktokapis.com/") && body?.error?.code === "ok";
    return body?.errors || (body?.error && !tiktokSuccess) ? null : body;
  } catch {
    return null;
  }
}

export function safeName(value: unknown, token: string) {
  return typeof value === "string" && value.length <= 120 && !value.includes(token)
    && !/https?:|access_token|bearer\s|[a-z\d_-]{40,}/i.test(value) ? value : null;
}

const graph = "https://graph.facebook.com/v21.0";
const numericId = (value: unknown): value is string => typeof value === "string" && /^\d{1,32}$/.test(value);

// This checks the identity of an existing legacy connection only. A successful
// read never creates a new grant or establishes permission to publish.
export async function metaProfile(cred: Credential, insights: boolean) {
  const { platform, platform_user_id: id, platform_metadata: meta, access_token: token } = cred;
  if (!numericId(id) || (cred.expected_external_account_id && cred.expected_external_account_id !== id)) return null;
  if (platform === "facebook") {
    if (meta?.page_id !== id) return null;
    // A Page token must identify this exact Page. Querying an arbitrary
    // public Page by ID would also succeed with some unrelated user tokens.
    const fields = insights ? "id,name,fan_count,followers_count" : "id,name";
    const page = await providerRead(`${graph}/me?fields=${fields}`, token);
    return page?.id === id ? page : null;
  }
  if (platform !== "instagram" || !numericId(meta?.page_id)
    || meta.instagram_business_account_id !== id || (meta.ig_user_id != null && meta.ig_user_id !== id)) return null;
  const page = await providerRead(`${graph}/${meta.page_id}?fields=id,instagram_business_account`, token);
  if (page?.id !== meta.page_id || page.instagram_business_account?.id !== id) return null;
  const fields = insights ? "id,username,followers_count,media_count" : "id,username";
  const profile = await providerRead(`${graph}/${id}?fields=${fields}`, token);
  return profile?.id === id ? profile : null;
}

export async function metaReach(cred: Credential) {
  if (!numericId(cred.platform_user_id)) return null;
  const path = cred.platform === "facebook" ? "insights/page_impressions_unique?" : "insights?metric=reach&";
  const body = await providerRead(`${graph}/${cred.platform_user_id}/${path}period=days_28`, cred.access_token);
  const values = body?.data?.[0]?.values;
  if (!Array.isArray(values) || !values.length || values.some(row => !Number.isSafeInteger(row?.value) || row.value < 0)) return null;
  return cred.platform === "facebook" ? values.at(-1).value : values.reduce((sum, row) => sum + row.value, 0);
}
