# Sweetwater nightly search

## What runs

The [scheduled workflow](../.github/workflows/sweetwater-nightly.yml) runs on the default branch at 9 p.m. New York time every day, including weekends. The 3:17 a.m. backup covers a missed start. The Hub accepts one claim for the prior evening until 6 a.m. A claimed night is never replayed, even after a partial failure. A late start or an interrupted worker can leave a partial queue. The next morning, check the run date and status in [Local prospects](SWEETWATER_LEADS.md#nightly-website-reviews).

1. The worker queries the latest [Overture Maps Foundation Places release](https://docs.overturemaps.org/guides/places/) for open, unbranded landscaping, painting and home improvement businesses near Forsyth County, Georgia. It excludes records with a Foursquare source. The query groups listings by website domain and returns **at most five businesses total** across all trades. It returns only the homepage and trade. The Eastern date advances the selection by five domains each night, wrapping around the directory as needed.
2. The Hub excludes known domains before a website visit. Skipped, blocked and unqualified businesses use their slot. There are no replacements or additional batches, even when zero drafts qualify. The checked count measures websites attempted after exclusions. The worker reads public HTTPS pages only, respects crawler rules, verifies DNS addresses and redirects, and does not run page scripts or submit forms. Each site has an eight-request limit including redirects and robots checks, with a 20-second deadline. Blocked, incomplete or unavailable sites cannot support a finding.
3. A draft requires first-party evidence of the target service and area, local ownership, a published same-domain business inbox and a specific improvement. The worker checks visible service evidence across the homepage and up to one linked About and one linked Contact page on the same site. Explicit contact restrictions on any of those pages take precedence. No personal or guessed addresses. Observations concern the captured HTML, including indexing directives, headings, metadata and structured business information. The report does not measure actual rankings or recommendations from AI services. No model or paid search API is called.
4. The Hub checks domain, company name, inbox, suppressions and Sweetwater contact history again before accepting each report. It keeps up to five new drafts per evening in a private queue. A completed search may find none. The source changes periodically and the available local market is finite. Failed captures, ineligible businesses and prior contacts never count as new drafts.

## Needs Review

The owner queue uses the latest result for each domain and rechecks exclusions and saved drafts before showing manual checks. An inaccessible website gets first priority. Short or unreadable content, franchise language, an unclear service area, and missing inbox, ownership or business name evidence also qualify for a manual check. Missing trade evidence alone, prior contact, explicit contact restrictions, duplicate results and incomplete searches do not qualify. A manual entry has no recipient, proposed message or approval path. Both dismissal and suppression permanently reserve the domain through the shared exclusion check.

Apply the [review migration](../supabase/migrations/20261231162103_sweetwater_review.sql) after the outcomes migration and before deploying the new frontend. Verify owner-only queue and resolution permissions. The previous frontend ignores the additional queue field. To roll back, revert the worker, frontend and summary template through a reviewed release and preserve manual decisions.

## Morning summary

The [morning workflow](../.github/workflows/sweetwater-morning.yml) runs daily at 7:15 a.m. Eastern. The server uses the prior Eastern calendar date. It reports zero drafts, missing and interrupted searches as well as successful ones. Each selected business has a domain, trade and first observed outcome. The summary counts results for that night and puts possible website issues first. The live queue can include older unresolved checks and reflects later owner decisions and contact restrictions.

Only the signed morning workflow on main can request delivery, between 7 a.m. and noon Eastern. The gateway checks the single configured destination against suppressions and builds the message itself. GitHub receives only a success or failure indicator. Retries for the same evening use the same Resend idempotency key. The owner gets a link to Trellis. The summary contains no prospect email addresses, draft text, raw pages or approval controls.

Manual dispatch of **Sweetwater morning summary** on main is a readiness check. It verifies GitHub identity, private settings, the database read and rendering, then stops before the provider call. A passing check does not establish inbox delivery. To pause summary emails, disable only that workflow and cancel active summary runs. The nightly search and owner review queue continue independently.

## Access and recovery

The GitHub runner uses short-lived OpenID Connect credentials. The gateway checks the GitHub signature, issuer, audience, repository and owner IDs, main ref, workflow and event. A pull request or manual dispatch cannot populate the queue or send a summary. Only the gateway can call the worker RPCs through the Hub service role. A signed-in active owner session is required for the review RPCs. Approval never calls the gateway or a mail provider.

For an approved production release, use Supabase Switchboard for the Trellis repository. Verify the default Hub binding, a current recovery point, the existing Sweetwater tables and a single active Trellis owner. Verify the [nightly migration](../supabase/migrations/20261231132741_sweetwater_nightly.sql) is present before applying the [outcomes migration](../supabase/migrations/20261231152700_sweetwater_morning.sql). Set the approved delivery address privately as `SW_MORNING_RECIPIENT`. Reuse the existing `AI_VISIBILITY_EMAIL_FROM` and `RESEND_API_KEY` configuration. Never commit recipient addresses or keys. Deploy only the [sweetwater-nightly function](../supabase/functions/sweetwater-nightly/index.ts) with platform JWT verification disabled for that function alone because it verifies GitHub's signed tokens itself. Confirm an unauthenticated POST returns 401 and that anonymous users cannot run the queue or digest RPCs.

Merge the reviewed branch into main only after the required review and checks. The existing deployment workflow publishes the frontend. Verify owner and non-owner access, then compare the first scheduled workflow's aggregate counts against the morning queue. Check that the backup reports an existing claim. A blocked website is an individual failure. An inaccessible directory, complete capture failure, interrupted claim or unavailable queue needs investigation. Inspect aggregate counters in the Actions log without printing pages, inboxes or tokens.

To stop collection, disable only **Sweetwater nightly website reviews** in GitHub Actions and cancel any active search. Disable the gateway if needed. Revert the frontend via the normal reviewed release process. Preserve the private runs, drafts and manual decisions, including suppressed identities and review history. This is additive and does not change the inbound inbox or existing campaign senders.

## Isolated verification

Use Node 22.18 or newer, a Python 3.11 virtual environment, and the project's installed dependencies. Point `PGLITE_MODULE` at the directory for an isolated installation of `@electric-sql/pglite@0.5.8` and `PLAYWRIGHT_MODULE` at the Playwright `index.mjs` with its Chromium installed. The browser test serves fixtures on loopback port 4393. No live writes are required.

```sh
python -m pip install --only-binary=:all: -r workers/sweetwater-nightly/requirements.txt
python -B tests/sweetwater_nightly_discover_test.py
npm run test:sweetwater-nightly
npm run test:sweetwater-nightly-browser
deno check --no-config --no-lock --node-modules-dir=none supabase/functions/sweetwater-nightly/index.ts
node node_modules/typescript/bin/tsc --noEmit --allowJs false
node node_modules/typescript/bin/tsc --strict --noEmit --allowImportingTsExtensions --target ES2022 --module ESNext --moduleResolution bundler --skipLibCheck --types node workers/sweetwater-nightly/run.ts
npm run build
```
