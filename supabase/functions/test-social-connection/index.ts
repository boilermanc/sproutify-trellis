// Admin-only, read-only probe for legacy connections. New Meta grants have
// a separate identity verification flow in social-oauth.
import {
  adminClient, authorizeRead, cors, isUuid, json, matchesCredential,
  metaProfile, providerRead, safeName, type Credential,
} from "../_shared/social-read.ts";
import { checkRejoice, checkRenewedRejoice, rejoicePage } from "./rejoice.ts";

const platforms = ["instagram", "facebook", "x", "linkedin", "tiktok", "youtube"];

async function probe(cred: Credential) {
  const { platform, access_token: token, platform_metadata: meta } = cred;
  if (platform === "facebook" || platform === "instagram") {
    const profile = await metaProfile(cred, false);
    return safeName(platform === "facebook" ? profile?.name : profile?.username, token);
  }

  let id, expected, name;
  if (platform === "youtube") {
    const data = await providerRead("https://www.googleapis.com/youtube/v3/channels?part=id,snippet&mine=true", token);
    const channel = data?.items?.[0];
    id = channel?.id;
    expected = cred.expected_external_account_id;
    name = channel?.snippet?.customUrl ?? channel?.snippet?.title ?? id;
  } else if (platform === "x") {
    const body = await providerRead("https://api.twitter.com/2/users/me", token);
    id = body?.data?.id;
    expected = meta?.x_user_id ?? cred.platform_user_id;
    name = body?.data?.username;
  } else if (platform === "linkedin") {
    const body = await providerRead("https://api.linkedin.com/v2/userinfo", token);
    id = body?.sub;
    expected = meta?.li_sub ?? cred.platform_user_id;
    name = body?.name;
  } else if (platform === "tiktok") {
    // The username field requires user.info.profile. Login Kit grants user.info.basic.
    const body = await providerRead("https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name", token);
    id = body?.data?.user?.open_id;
    expected = meta?.open_id ?? cred.platform_user_id;
    name = body?.data?.user?.display_name;
  }
  if (!id || id !== expected || (cred.platform_user_id && cred.platform_user_id !== id)) return null;
  return safeName(name, token);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "POST required." }, 405);

  try {
    const body = await req.json().catch(() => null);
    const branch = body?.branch_id;
    const platform = body?.platform;
    const account = body?.branch_social_account_id ?? null;
    if (!isUuid(branch) || !platforms.includes(platform) || (platform === "youtube" ? !isUuid(account) : account !== null)) {
      return json({ ok: false, error: "Choose a valid branch, platform and account." }, 400);
    }
    const denied = await authorizeRead(req, branch, "test");
    if (denied) return denied;

    const { data, error } = await adminClient().rpc(account ? "get_social_account_credential" : "get_social_credential", {
      p_branch_id: branch, p_platform: platform, ...(account && { p_branch_social_account_id: account }),
    });
    if (error || !matchesCredential(data, branch, platform, account)) {
      return json({ ok: false, error: "No active credential for this account. Check Platform Setup." });
    }
    const rejoice = platform === "facebook" && data.platform_user_id === rejoicePage;
    if (rejoice) {
      const renewed = await checkRenewedRejoice(data);
      if (renewed) return json(renewed);
    }
    const username = await probe(data);
    if (!username && rejoice) {
      return json(await checkRejoice(data));
    }
    return username ? json({ ok: true, username })
      : json({ ok: false, error: "Could not verify the expected account. Check Platform Setup." });
  } catch {
    return json({ ok: false, error: "Connection check unavailable." }, 500);
  }
});
