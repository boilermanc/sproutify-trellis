# FrontageIQ in Trellis

[FrontageIQ](https://frontageiq.com/) is a free parcel map and land split calculator. Its [brand guide](brand-profiles/frontageiq.md) covers the Forsyth County demo, creative constraints and contact details. Keep campaign subscriptions and profile sync off. A login is not a marketing opt-in.

## Installation

1. Verify the Trellis Hub binding through Switchboard. Check for an existing FrontageIQ site or duplicate slug. Apply only the reviewed `20261222112646_configure_frontageiq_branch.sql` migration to that hub. Check the internal branch, active identity, marketing brand and domain profile. No new operator assignments are required for existing owners and admins.
2. In the separate FrontageIQ project, follow the owning repository's `database/README.md` instructions for `trellis-count.sql` and the `trellis-signups` Edge Function. Set the same dedicated `FRONTAGEIQ_TRELLIS_COUNT_SECRET` in the two function secret stores. Use a random 32-byte value encoded as hex. Never give the hub a FrontageIQ service role key or map its private tables.
3. Use a dedicated Google service account with Viewer access only to the FrontageIQ GA4 property. Enable the Analytics Data API in its project. Store its service account JSON as `FRONTAGEIQ_GA4_SERVICE_ACCOUNT` in Trellis Edge secrets. The function reads the client email and private key only. It signs a short-lived OAuth assertion with the analytics.readonly scope. Do not set a browser variable or commit a credentials file.
4. Deploy the hub's `business-overview-counts` and `ga4-analytics` functions with normal JWT verification. Both authenticate active Trellis operators and enforce the existing owner, admin or branch assignment check. Release the frontend after validation.
5. In Settings → Integrations, connect the FrontageIQ branch to its US PostHog project using a project-restricted Query Read key. Follow the [PostHog runbook](POSTHOG_INTEGRATION_RUNBOOK.md). Allow only `demo_started`, `demo_completed`, `map_opened`, `parcel_selected`, `assumptions_changed`, `login`, `scenario_saved`, `scenario_link_copied` and `support_submitted`. The only optional save property is `destination`. Aggregate reporting needs no webhook.

## Reading and verifying reports

- Business Overview counts first email confirmations of permanent, undeleted accounts in the selected 7 or 30 New York calendar days. Verified administrators are excluded. Compare with the source at the same cutoff. Zero is valid. Unavailable metrics never contribute a zero to the total.
- Reports → Google Analytics uses the property’s calendar and includes today. It requests active users, sessions, views and five event totals for 7, 30 or 90 days. Compare with the same property and dates in GA4. Data can differ from Realtime while reports process.
- PostHog uses anonymous per-tab identifiers. Keep these counts separate from other branches' people and retention metrics. No event stream, form input, saved assumptions, account IDs or shared URLs are needed.
- Verify an assigned account, an unassigned account and a disabled branch. Check missing credentials, empty results and errors. The local preview at `/tests/fixtures/frontage-analytics.html` uses synthetic responses. Its 7-day period is empty and the 90-day period is unavailable.

Run `node --test tests/business-overview-contract.test.mjs tests/frontage-signups.test.mjs tests/frontage-analytics.test.mjs tests/ga4-analytics.test.mjs tests/posthog-contract.test.mjs`. The migration fixture runs with `node tests/frontageiq-branch-sql.mjs <absolute-path-to-PGlite-entrypoint>` using the owning FrontageIQ repository’s installed PGlite. Also run TypeScript, Deno checks for both functions and the production build.

For rollback, restore the preceding Trellis frontend and counts function. Disable the affected connection and revoke only its dedicated credentials. The source count function can be disabled independently. Preserve existing brands, branch assignments, customer accounts and other integrations.
