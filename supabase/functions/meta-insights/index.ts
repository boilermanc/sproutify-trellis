// Legacy audience snapshots only. Accept branch-authorized staff and the
// existing S4 reporting worker, with an active branch check in either case.
import {
  adminClient, authorizeRead, cors, isUuid, json,
  matchesCredential, metaProfile, metaReach, safeName,
} from "../_shared/social-read.ts";

const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ connected: false, error: "POST required." }, 405);

  try {
    const body = await req.json().catch(() => null);
    const branch = body?.branch_id;
    if (!isUuid(branch)) return json({ connected: false, error: "Choose a valid branch." }, 400);
    const denied = await authorizeRead(req, branch, "insights");
    if (denied) return denied;

    const { data, error } = await adminClient().rpc("get_meta_insight_credentials", { p_branch_id: branch });
    if (error) return json({ connected: false, error: "Unable to verify the saved accounts." });
    const result: Record<string, unknown> = { connected: false, branch_id: branch, fetched_at: new Date().toISOString() };
    for (const platform of ["facebook", "instagram"]) {
      const cred = data?.[platform];
      if (!cred) continue;
      const profile = matchesCredential(cred, branch, platform) ? await metaProfile(cred, true) : null;
      if (!profile) {
        result[platform] = { error: "Unable to verify the expected account." };
        continue;
      }
      const reach = await metaReach(cred);
      result[platform] = {
        ...(platform === "facebook" ? {
          name: safeName(profile.name, cred.access_token), fans: count(profile.fan_count),
        } : {
          username: safeName(profile.username, cred.access_token), posts: count(profile.media_count),
        }),
        followers: count(profile.followers_count),
        ...(reach !== null && { reach_28d: reach }),
      };
      result.connected = true;
    }
    return json(result);
  } catch {
    return json({ connected: false, error: "Insights unavailable." }, 500);
  }
});
