# Facebook and TikTok publishing

The repository contains workflow exports. Importing, enabling or publishing from a live workflow requires separate authorization. Check the installed workflow and preserve a rollback copy before replacing it.

| Platform | Current repository behavior |
|---|---|
| Instagram | The existing publisher and scheduling path are unchanged. |
| Facebook | B4 reads both n8n Page token response formats. See the offline checks below. |
| TikTok | Publishing is disabled. Keep B5 inactive. Account verification, token refresh and metrics are separate. |

---

## A. Facebook — do this first (~5 minutes)

You already imported `B4-facebook-publisher-v1.json`. **Re-import it** — I found a bug in my
own builder afterwards: the page-token node was missing the Graph API base and would have
requested a bare page id as a URL. Fixed in commit `2453eed`.

1. n8n → **Trellis: Facebook Page Publisher (Text, Photo & Multi-Photo)** → delete or overwrite.
2. Import the current `n8n-blueprints/B4-facebook-publisher-v1.json` from the repo.
3. **Re-attach credentials — this is the step that bit us twice tonight:**
   - `Fetch Facebook Credentials` → Header Auth credential (`apikey` = Hub service_role key).
     n8n links credentials *by name*, so every import arrives dangling. The symptom is n8n's
     own generic **`Credentials not found`**, thrown before any node logic runs — indistinguishable
     from a real missing credential.
   - `Log Marketing Event` → the `Sproutify Trellis` Supabase credential.
4. **Activate** the workflow.

### Then test it
Creative Studio → any approved Rejoice or ATL job → **Publish** → tick **Facebook** → Confirm.

Verify it actually landed:

```sql
select platform, status, post_id, published_at, last_error
from scheduled_social_posts
where created_at > now() - interval '1 hour'
order by created_at desc;
```

A Facebook `post_id` looks like `<page_id>_<post_id>`. The permalink is
`https://www.facebook.com/<post_id>` (`buildPostPermalink` in `lib/supabaseService.ts`
already handles this).

### Also import (optional, do it when convenient)
`S3-facebook-insights-sync.json` — the Facebook half of the performance loop. Runs every 6h.
Confirm the Supabase credential on its three HTTP nodes and activate. Without it, Facebook
posts publish fine but never collect stats.

> Note: `S2-instagram-insights-sync.json` changed too (it had no platform filter and was
> sweeping Facebook rows into Instagram's endpoint). Re-import it when you do S3.

### One loose end I couldn't close
Probing `trellis-facebook-publish` with a **nonexistent** brand id returns an empty
`HTTP 200` instead of the error JSON the workflow is wired to produce. It should not affect
real publishes — every node has an error output routed to the responder — but it's the same
silent-reply class we fixed in the Instagram publisher tonight. After you re-import, if it
still does this, open n8n → Executions → that run and send me which node went red.

---

## B. TikTok publishing is disabled

Do not activate B5, reconnect its old webhook, or send a test post. The export has only a manual trigger. It stops before reading credentials or contacting TikTok. Private visibility and bounded polling on the dormant path are safeguards for future review. An accepted request with an uncertain result requires manual review to avoid duplicate posts.

The scheduler accepts only Instagram and Facebook. Existing TikTok rows should remain untouched. Check pending rows before considering a future rollout. An old queue must never be released automatically.

### Account setup for reporting

1. Map each active Trellis branch to the TikTok profile it actually uses. Obtain confirmation from the profile owner. Leave branches without a profile disconnected.
2. Use a single owner grant per profile. Sproutify Home owns the shared connection for Sproutify Farm. Verify the owner account and preserve the Farm alias. Assign individual videos to only one branch for reporting.
3. For a reporting-only rollout, review the OAuth request **before** reconnecting accounts. Login Kit supplies `user.info.basic`. Display API supplies `video.list`. The current default OAuth request also includes `video.publish` and `video.upload`. Prepare a read-only authorization path before expanding access. Never infer consent from a stored status alone.
4. Validate a matching account ID, a known public video and a subsequent metrics sync for each participating profile. See [TikTok metrics](TIKTOK_METRICS.md). Confirm that the separate T1 refresh and T2 metrics schedules are healthy.

Both B5 and T1 disable saved manual, successful and failed execution payloads and progress snapshots. Verify those settings separately on any approved n8n import. Neither the repository merge nor frontend deployment installs workflows.

### Future publishing decision

[TikTok's Content Sharing Guidelines](https://developers.tiktok.com/docs/en/content-sharing-guidelines) exclude internal utilities limited to uploading to accounts managed by the developer or their team from Direct Post eligibility. An audit alone would not resolve that restriction. Keep publishing in TikTok's native tools while assessing an eligible integration. Do not expand OAuth scopes or use private posts as an approval workaround.

For an eligible use case, review the provider's creator consent, visibility selection and media transfer requirements before designing the release. Verify the actual intended profile and creator approval for each post. Keep the lock until a separate release is approved.

### Offline checks

Run `node --test tests/tiktok-publishing.test.mjs tests/tiktok-scheduler-lock.test.mjs tests/tiktok-publish-lock.test.mjs` with the project's dependencies installed. Tests use synthetic data only.

---

## C. What else changed that you should know about

**SocialHub's scheduling was theater.** `scheduleDrafts` only ever set React state — every
draft you approved there was silently never published, on any platform. It now writes to
`scheduled_social_posts`. Anything you "scheduled" there historically never went out.

**A silent write bug.** `upsert_social_credential` rejected unknown platforms by *returning*
`{success:false}` without raising, and `saveCredential`/`saveAppCredentials` only checked for
a thrown error — so they reported success while writing nothing. Both fixed.

**Deleted `B3-social-publisher.json` (v1).** It registered the *same* webhook path as v2, so
importing it would have hijacked working Instagram publishing. It's in git history.

**`social_post_insights` gained a `platform` column.** Facebook has no `saves` metric, and its
reach is `post_impressions_unique`; the Post Scheduler history now renders per-platform metrics
instead of showing empty Instagram slots on Facebook rows.

---

## D. Quick reference — is it actually working?

```sql
-- Everything published in the last day, by platform
select platform, status, count(*), max(published_at) as latest
from scheduled_social_posts
where created_at > now() - interval '1 day'
group by platform, status
order by platform;

-- Which brands are connected to what
select b.slug, sc.platform, sc.status, sc.token_expires_at
from social_credentials sc
join branches b on b.id::text = sc.branch_id
order by b.slug, sc.platform;

-- Are insights accruing?
select platform, count(*), max(fetched_at)
from social_post_insights
group by platform;
```
