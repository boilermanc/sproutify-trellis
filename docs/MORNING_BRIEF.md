# 24/7 Morning Brief in Trellis

[24/7 Morning Brief](https://247morningbrief.com) is one internal branch with five editions. The [brand guide](brand-profiles/247-morning-brief.md) covers the audience, voice, colors, calls to action and sourcing. The reporting integration has no spoke connection, customer profiles, marketing lists, webhook ingestion or campaign permissions.

## Reports

Select **24/7 Morning Brief** in the branch picker. The following reports serve different purposes.

- **Confirmations** counts subscriptions still consented and verified whose latest confirmation falls in the selected period. Unsubscribing removes a subscription, and a subsequent confirmation moves it to the newer period. Suppressed mail can still have a confirmed subscription. The application column includes all verified Community Partner applications regardless of review outcome. Counts cover each of the five editions and exclude town requests. Windows use Eastern calendar days, including today.
- **PostHog** shows aggregate activity for the hub and editions. Browser tabs represent anonymous visits. Keep them separate from people and retention totals.
- **Google Analytics** reports GA4 activity and confirmation events for the selected property. The edition breakdown uses the registered event dimension `customEvent:edition`. If the dimension is unavailable, the report can still show totals. When Google applies a privacy threshold, Trellis keeps the counts Google returns and marks missing conversion totals and edition counts as unavailable. A missing value in that report cannot establish that there were zero events. Geographic city describes where the visitor is located.

The last two reports depend on analytics consent in the browser that completes confirmation. Page views use `$pageview` in PostHog and `page_view` in GA4. The conversion names are `newsletter_signup` and `community_partner_application`. A repeat visit to a completion URL cannot confirm a registration. The services can differ due to consent, repeat confirmations, storage restrictions, time windows and processing delays. A missing source is unavailable and must never be counted as a measured zero.

## Setup

1. Verify both repository bindings through Supabase Switchboard. On the Trellis hub, check the `247-morning-brief` internal branch, active identity, associated marketing brand and domain profile. The [brand migration](../supabase/migrations/20261222132000_configure_morning_brief_branch.sql) preserves matching records and rejects conflicting links. Keep the website at `https://247morningbrief.com` and prospect outreach off. No new operator assignment is needed for owners and admins.
2. Follow the source repository's `supabase/functions/trellis-confirmations/README.md`. Use the same dedicated, random 32-byte hex secret named `MORNING_BRIEF_TRELLIS_COUNT_SECRET` in both function secret stores. The source only accepts the fixed windows of 7, 30 and 90 days. Never give the hub a Morning Brief database key.
3. Create a dedicated Google service account with no project-wide role, enable the Analytics Data API and grant Viewer access only on the Morning Brief GA4 property. Store the JSON in Trellis Edge secrets as `MORNING_BRIEF_GA4_SERVICE_ACCOUNT`. The server chooses the property and token scope. Keep keys out of browser variables, logs and Git.
4. After review, deploy the hub functions `morning-brief-counts`, `ga4-analytics` and `posthog-connections` with gateway JWT verification enabled. Preserve the existing internal authentication and gateway configuration of `posthog-analytics` and `posthog-ingest`. Release the Trellis frontend through the usual workflow.
5. In **App Settings → Integrations → PostHog Product Analytics**, choose the Morning Brief branch and its US project. Use a personal API key restricted to that project with Query Read only. Keep the three named events and the edition property. Leave webhook ingestion off.

## Verification and recovery

Run the Morning Brief tests, existing GA4, FrontageIQ and PostHog reporting suites, TypeScript, Deno checks and the production build. The fixture at `/tests/fixtures/morning-brief-analytics.html` uses synthetic results for populated, empty and unavailable windows. Append `?sparse` to check counts affected by privacy thresholds. The in-memory database test runs with `node tests/morning-brief-brand.mjs <absolute-path-to-PGlite-entrypoint>`.

Verify authorization for the active branch and report unavailability for signed-out or unassigned operators. Compare like-for-like provider windows. Check the aggregate-only report against the five reporting rows. Never generate live applications, import contact data or send email as a test.

If reporting fails, disable only the affected connection, preserve the branch and existing records, and roll back the affected function and frontend to the preceding reviewed release. Revoke only dedicated Morning Brief credentials when decommissioning. Avoid re-enabling a connection on a version without its branch-access checks.
