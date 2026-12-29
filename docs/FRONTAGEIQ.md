# FrontageIQ in Trellis

[FrontageIQ](https://frontageiq.com/) is a free parcel map and land split calculator. Its [brand guide](brand-profiles/frontageiq.md) covers the Forsyth County demo, creative constraints and contact details. Keep campaign subscriptions and profile sync off. A login is not a marketing opt-in.

## Parcel reviews in Leads

**Audience → Leads → FrontageIQ** reads historical and new parcel review requests from the [FrontageIQ support inbox](https://frontageiq.com/admin/). The source identifies the Parcel Data topic and the review form's complete message header. A manually submitted ticket with the same format also matches. General support questions, accounts, demo activity and private staff notes stay out of Leads. Manage status on FrontageIQ and refresh Leads to see updates.

The signed-in user needs an active Trellis owner or admin role and an active FrontageIQ branch. By default their verified email must match a current FrontageIQ support administrator. Only the page offset comes from the browser. Requests return at most 25 records and the frontend distinguishes denial or a failed read from an empty inbox.

One explicitly approved Trellis owner can use a different verified email. Deploy the FrontageIQ function with support for `operatorId` first. In the Trellis server secret store only, set `FRONTAGEIQ_TRELLIS_OWNER_BINDING` to a JSON object with `ownerId` and `ownerEmail` from the approved Trellis Auth account and `operatorId` and `operatorEmail` from the approved FrontageIQ Auth account. Use the Auth UUIDs and verified addresses. Keep the values out of source control and logs. The proxy checks the active owner and the source checks the linked administrator on every page. This grants read access to parcel reviews only. Removing the binding restores the default email check without changing either account.

### Release and verification

1. Confirm both project bindings with Switchboard. Follow **Parcel review requests in Trellis** in the FrontageIQ repository's `database/README.md` for the service-only SQL, source function and dedicated shared credential. Keep that credential separate from signup reporting. Leave the public form and existing tickets intact.
2. Deploy Trellis `frontageiq-inbound-leads` with JWT verification enabled. Release the frontend after validating the two functions with an authorized administrator and checking denial for unmatched identities. Compare the newest and oldest qualifying ticket IDs and statuses against the source. No sync job, profile import or backfill is required.
3. To recover, restore the preceding frontend and disable the lead functions. Continue using the support inbox directly. No ticket data needs to be restored.

Local checks include `npm run test:leads` and `deno check --no-config --no-lock --node-modules-dir=none supabase/functions/frontageiq-inbound-leads/index.ts`. See the [Leads browser checks](../README.md#lead-sources) for the isolated preview.

## Installation

1. Verify the Trellis Hub binding through Switchboard. Check for an existing FrontageIQ site or duplicate slug. Apply only the reviewed `20261222112646_configure_frontageiq_branch.sql` migration to that hub. Check the internal branch, active identity, marketing brand and domain profile. No new operator assignments are required for existing owners and admins.
2. In the separate FrontageIQ project, follow the owning repository's `database/README.md` instructions for `trellis-count.sql` and the `trellis-signups` Edge Function. Set the same dedicated `FRONTAGEIQ_TRELLIS_COUNT_SECRET` in the two function secret stores. Use a random 32-byte value encoded as hex. Never give the hub a FrontageIQ service role key or map its private tables.
3. Use a dedicated Google service account with Viewer access only to the FrontageIQ GA4 property. Enable the Analytics Data API in its project. Store its service account JSON as `FRONTAGEIQ_GA4_SERVICE_ACCOUNT` in Trellis Edge secrets. The function reads the client email and private key only. It signs a short-lived OAuth assertion with the analytics.readonly scope. Do not set a browser variable or commit a credentials file.
4. Deploy the hub's `business-overview-counts`, `ga4-analytics`, `posthog-connections` and `posthog-analytics` functions. Preserve the gateway settings. The first three verify JWTs at the gateway. The live `posthog-analytics` handler authenticates Trellis users or checks the dedicated refresh secret internally, with gateway JWT verification off. FrontageIQ reports, connection details and connection tests require an active owner, admin or operator assigned to the active branch. The signed PostHog scheduler can refresh the active branch independently. Release the frontend after validation.
5. In Settings → Integrations, connect the FrontageIQ branch to US PostHog project `835113` using a project-restricted Query Read key. Follow the [PostHog runbook](POSTHOG_INTEGRATION_RUNBOOK.md). The server fixes the permitted actions to `demo_started`, `demo_completed`, `map_opened`, `parcel_selected`, `assumptions_changed`, `login`, `scenario_saved`, `scenario_link_copied` and `support_submitted`. The only optional save property is `destination`. Leave webhooks disabled for this aggregate report.

## Reading and verifying reports

- Business Overview counts first email confirmations of permanent, undeleted accounts in the selected 7 or 30 New York calendar days. Verified administrators are excluded. Compare with the source at the same cutoff. Zero is valid. Unavailable metrics never contribute a zero to the total.
- Reports → Google Analytics uses the property’s calendar and includes today. It requests active users, sessions, views and five event totals for 7, 30 or 90 days. Compare with the same property and dates in GA4. Data can differ from Realtime while reports process.
- PostHog uses anonymous per-tab identifiers. Keep these counts separate from other branches' people and retention metrics. No event stream, form input, saved assumptions, account IDs or shared URLs are needed.
- Verify an assigned account, an unassigned account and a disabled branch. Check missing credentials, empty results and errors. The local preview at `/tests/fixtures/frontage-analytics.html` uses synthetic responses. Its 7-day period is empty and the 90-day period is unavailable.

Run `node --test tests/business-overview-contract.test.mjs tests/frontage-signups.test.mjs tests/frontage-analytics.test.mjs tests/ga4-analytics.test.mjs tests/posthog-contract.test.mjs`. The migration fixture runs with `node tests/frontageiq-branch-sql.mjs <absolute-path-to-PGlite-entrypoint>` using the owning FrontageIQ repository’s installed PGlite. Also run TypeScript, Deno checks for all four functions and the production build.

For rollback, restore the preceding Trellis frontend and counts function. Disable the affected connection and revoke only its dedicated credentials. The source count function can be disabled independently. Preserve existing brands, branch assignments, customer accounts and other integrations.
