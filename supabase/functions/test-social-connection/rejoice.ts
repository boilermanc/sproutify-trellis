import { adminClient, isUuid, providerRead, type Credential } from "../_shared/social-read.ts";

// Public identifiers. The caller cannot choose a different app, Page or token.
const appId = "2339658906483600";
export const rejoicePage = "887035347819963";
const pageName = "Rejoice, the app";
const graph = "https://graph.facebook.com/v24.0/";
const management = new Set(["MANAGE", "PROFILE_PLUS_MANAGE", "PROFILE_PLUS_FULL_CONTROL"]);
const validTasks = (tasks: unknown): tasks is string[] =>
  Array.isArray(tasks) && tasks.every(task => typeof task === "string" && task.trim());
const canManage = (tasks: unknown) => validTasks(tasks) && tasks.some(task => management.has(task));
const numeric = (v: unknown): v is string => typeof v === "string" && /^[1-9]\d{0,29}$/.test(v);
const opaque = (v: unknown): v is string => typeof v === "string" && /^[\x21-\x7e]{1,8192}$/.test(v);
type Failure = "login_required" | "identity_mismatch" | "check_unavailable" | "source_unavailable"
  | "grant_invalid" | "app_mismatch" | "grant_type" | "expiry_unknown" | "grant_expired"
  | "read_scope" | "page_scope" | "page_target_missing" | "page_missing" | "management_missing" | "user_mismatch";
type Proof = { targetedRead: boolean; multiplePages: boolean; until: number };
const failed = (reason: Failure) => ({ ok: false as const, reason });

// Only the approved private identity can satisfy a renewed check. A failed
// renewal must not produce a green result from an older publishing credential.
export async function checkRenewedRejoice(cred: Credential) {
  if (cred.platform !== "facebook" || cred.platform_user_id !== rejoicePage ||
      cred.platform_metadata?.page_id !== rejoicePage || cred.branch_social_account_id != null ||
      (cred.expected_external_account_id != null && cred.expected_external_account_id !== rejoicePage)) {
    return failed("identity_mismatch");
  }
  const { data, error } = await adminClient().rpc("get_rejoice_identity", { p_branch_id: cred.branch_id });
  if (error) return failed("source_unavailable");
  if (data?.state === "absent") return null;
  if (data?.state === "expired") return failed("grant_expired");
  if (data?.state === "revoked") return failed("login_required");
  if (data?.state !== "active" || data.page_id !== rejoicePage || !opaque(data.access_token)) {
    return failed("source_unavailable");
  }
  const page = await providerRead(graph + "me?fields=id,name", data.access_token);
  if (!page) return failed("check_unavailable");
  return page.id === rejoicePage && page.name === pageName
    ? { ok: true as const, username: pageName } : failed("identity_mismatch");
}

// Only the administrator probe uses this path. Do not promote a user token to
// a Page identity, store the resolved token, or use it to run a worker.
export async function checkRejoice(cred: Credential & { credential_id?: string }) {
  if (!isUuid(cred.credential_id) || cred.platform !== "facebook" || cred.platform_user_id !== rejoicePage ||
      cred.platform_metadata?.page_id !== rejoicePage || cred.branch_social_account_id != null ||
      (cred.expected_external_account_id != null && cred.expected_external_account_id !== rejoicePage) ||
      !opaque(cred.access_token)) return failed("identity_mismatch");

  const db = adminClient();
  const branch = await db.from("branches").select("id").eq("id", cred.branch_id)
    .eq("slug", "rejoice").eq("is_active", true).maybeSingle();
  if (branch.error || branch.data?.id !== cred.branch_id) return failed("identity_mismatch");
  const source = db.from("social_credentials").select("id").eq("id", cred.credential_id)
    .eq("branch_id", cred.branch_id).eq("platform", "facebook").eq("app_id", appId)
    .eq("platform_user_id", rejoicePage).eq("status", "active").eq("is_valid", true)
    .is("shared_credential_id", null).is("branch_social_account_id", null);
  // If the row has a dedicated Page credential, a failed direct check is final.
  const row = await source.is("legacy_page_token_encrypted", null).maybeSingle();
  if (row.error || row.data?.id !== cred.credential_id) return failed("source_unavailable");

  const token = cred.access_token;
  const signal = AbortSignal.timeout(20000);
  async function read(path: string, bearer: string, batch?: URLSearchParams) {
    const response = await fetch(graph + path, {
      method: batch ? "POST" : "GET", headers: { Authorization: "Bearer " + bearer },
      body: batch, redirect: "error", cache: "no-store", signal,
    });
    const result = await response.json();
    // Only rejection of the saved login itself warrants a reconnect message.
    // A transient Page token or an inspection request can fail independently.
    if (path === "me?fields=id" && bearer === token && result?.error?.code === 190) {
      throw new Error("login_required");
    }
    if (!response.ok || !result || result.error || result.errors) throw new Error("unavailable");
    return result;
  }

  // Meta must allow the saved user grant to inspect the pair. Use the same
  // Graph batch technique as social-oauth to keep tokens out of request URLs.
  async function inspect(subject: string, type: "USER" | "PAGE", userId: string): Promise<Failure | Proof> {
    const batch = JSON.stringify([{ method: "GET", relative_url: "debug_token?input_token=" + encodeURIComponent(subject) }]);
    const result = await read("", token, new URLSearchParams({ batch }));
    if (!Array.isArray(result) || result.length !== 1 || result[0]?.code !== 200 ||
        typeof result[0].body !== "string") throw new Error("unavailable");
    const proof = JSON.parse(result[0].body);
    const data = proof?.data;
    if (proof?.error || proof?.errors || data?.error || data?.errors || data?.is_valid !== true) return "grant_invalid";
    if (data.app_id !== appId) return "app_mismatch";
    if (data.type !== type) return "grant_type";
    if (!numeric(data.user_id) || data.user_id !== userId) return "user_mismatch";
    if (type === "PAGE" && data.profile_id !== rejoicePage) return "identity_mismatch";
    const expiry = [data.expires_at, data.data_access_expires_at];
    if (!expiry.every(t => Number.isSafeInteger(t) && t >= 0) || !expiry.some(t => t > 0)) return "expiry_unknown";
    if (expiry.some(t => t > 0 && t <= Date.now() / 1000)) return "grant_expired";
    const needed = type === "USER" ? ["pages_show_list", "pages_read_engagement"] : ["pages_read_engagement"];
    if (!Array.isArray(data.scopes) || !needed.every(s => data.scopes.includes(s))) return "read_scope";
    const granular = data.granular_scopes === undefined ? [] : data.granular_scopes;
    if (!Array.isArray(granular)) return "page_scope";
    let targetedRead = false, multiplePages = false;
    for (const entry of granular) {
      if (typeof entry?.scope !== "string" || !entry.scope || entry.scope !== entry.scope.trim()) return "page_scope";
      if (!entry.scope.startsWith("pages_")) continue;
      const readScope = entry.scope === "pages_show_list" || entry.scope === "pages_read_engagement";
      if (readScope && entry.target_ids === undefined) continue;
      if (!Array.isArray(entry.target_ids)) return "page_scope";
      const ids = entry.target_ids.map((id: unknown) => Number.isSafeInteger(id) ? String(id) : id);
      if (!ids.every(numeric) || !ids.includes(rejoicePage) || (!readScope && ids.length !== 1)) return "page_scope";
      // Meta can aggregate read targets across business Pages. Never select an
      // ID from the set or allow a broader management target on either grant.
      if (ids.some((id: string) => id !== rejoicePage)) multiplePages = true;
      if (entry.scope === "pages_read_engagement") targetedRead = true;
    }
    return { targetedRead, multiplePages, until: Math.min(...expiry.filter(t => t > 0)) };
  }

  try {
    const me = await read("me?fields=id", token);
    if (!numeric(me.id) || me.id === rejoicePage) return failed("identity_mismatch");
    const userProof = await inspect(token, "USER", me.id);
    if (typeof userProof === "string") return failed(userProof);
    // Follow only cursors on the fixed endpoint. Never request tokens for
    // other Pages or use a paging URL supplied by the provider.
    let found = false, after = "";
    const cursors = new Set<string>();
    do {
      const list = await read("me/accounts?fields=id,tasks&limit=100" +
        (after ? "&after=" + encodeURIComponent(after) : ""), token);
      if (!Array.isArray(list.data)) return failed("check_unavailable");
      for (const page of list.data) {
        if (!numeric(page?.id)) return failed("identity_mismatch");
        if (page.id !== rejoicePage) {
          if (!validTasks(page.tasks)) return failed("check_unavailable");
          continue;
        }
        if (found) return failed("identity_mismatch");
        if (!canManage(page.tasks)) return failed("management_missing");
        found = true;
      }
      if (list.paging !== undefined && (!list.paging || typeof list.paging !== "object" ||
          Array.isArray(list.paging))) return failed("check_unavailable");
      const cursor = list.paging?.cursors;
      if (cursor !== undefined && (!cursor || typeof cursor !== "object" || Array.isArray(cursor) ||
          (cursor.after !== undefined && !opaque(cursor.after)) ||
          (cursor.before !== undefined && !opaque(cursor.before)))) return failed("check_unavailable");
      if (list.paging?.next === undefined) break;
      if (!opaque(list.paging.next)) return failed("check_unavailable");
      after = list.paging.cursors?.after;
      if (!opaque(after) || cursors.has(after) || cursors.size >= 19) return failed("check_unavailable");
      cursors.add(after);
    } while (true);
    // A business-owned Page can be omitted from /me/accounts. For this one
    // audited source require explicit read targeting on both proofs. A listed
    // denial above is final. The direct result only establishes read identity.
    if (userProof.multiplePages && !userProof.targetedRead) return failed("page_target_missing");
    if (!found && !userProof.targetedRead) return failed("page_missing");
    if (userProof.until <= Date.now() / 1000) return failed("grant_expired");
    const page = await read(rejoicePage + "?fields=id,name,access_token", token);
    if (page.id !== rejoicePage || page.name !== pageName || !opaque(page.access_token) ||
        page.access_token === token) return failed("identity_mismatch");
    if (page.tasks !== undefined && !canManage(page.tasks)) return failed("management_missing");
    const pageProof = await inspect(page.access_token, "PAGE", me.id);
    if (typeof pageProof === "string") return failed(pageProof);
    if ((!found || userProof.multiplePages || pageProof.multiplePages) &&
        (!userProof.targetedRead || !pageProof.targetedRead)) return failed("page_target_missing");
    const owner = await read("me?fields=id,name", page.access_token);
    if (owner.id !== rejoicePage || owner.name !== pageName) return failed("identity_mismatch");
    if (owner.tasks !== undefined && !canManage(owner.tasks)) return failed("management_missing");
    if (Math.min(userProof.until, pageProof.until) <= Date.now() / 1000) return failed("grant_expired");
    return { ok: true as const, username: pageName, ...(!found && { proof: "direct_page" }) };
  } catch (e) {
    return failed(e instanceof Error && e.message === "login_required" ? "login_required" : "check_unavailable");
  }
}
