# Trellis Autopilot

## Signed-in daily review

Sign in to Trellis as an active **owner or administrator**, then open **Content Studio → Autopilot** or `/?view=autopilot`. Daily review and draft preparation never authorize a post. A separate batch approval controls automatic delivery. Manual publishing in other modules remains separate.

The Hub uses the date in `America/New_York` and runs without an open browser. Each eligible brand normally gets one audience question per day.

| Daily run | What happens |
|---|---|
| **10:30 UTC** (5:30 a.m. EST or 6:30 a.m. EDT) | **Discovery** starts inactive. After administrator activation, the worker checks public sources and prepares drafts from each brand's reviewed evidence. |
| **11:00 UTC** (6 a.m. EST or 7 a.m. EDT) | The **library** can fill missing topics on days without a Phase 5 daily run. Once the agency has started it leaves all editorial holds and failures intact. |

Phase 5 uses Gemini 3.1 Flash-Lite for up to six text requests per eligible brand, **42 calls and $0.25 estimated cost per New York day** across Autopilot. The [worker](../supabase/functions/autopilot-discovery/agency-worker.ts) limits each request to 11 KiB and 1,450 output tokens. The Hub reserves $0.0058 per call in advance, at most $0.2436. Each step requires a one-use authorization. Missing receipts keep their full reservation. Provider billing determines actual charges. There are no paid retries. Review and library preparation make no model calls.

| Brands | Drafts per brand | Daily total |
|---|---|---|
| ATL Urban Farms, Rekkrd, Rejoice | One Facebook caption and one Instagram caption with shared artwork | 6 |
| Frontage IQ, 24/7 Morning Brief, Sweetwater Technology, Pera | One Facebook caption with artwork | 4 |

With all seven brands active, a full day normally has **10 channel drafts**. If library drafts already exist when discovery runs, both sets remain reviewable, up to **20 drafts**. Earlier decisions stay attached to their original drafts. The initial library alone covers 21 full days with 147 topics and 210 drafts. Pera uses the `pera` branch for [hellopera.com](https://hellopera.com/). Pera Home is excluded. Check notices when a brand is inactive or usable material runs out.

### Phase 5 editorial review

The [creative team](../supabase/functions/autopilot-discovery/agency.ts) uses separate prompts for five evidence-based pitches, a ballot on audience fit, brand and originality, three executions of the chosen idea, a second ballot on hook, voice and value, art direction, and final editing. Each ballot rates three dimensions in one request. A candidate needs a rounded mean of 85 and at least 65 on every dimension. Unsupported facts, repeats, a mismatched visual or a failed final check can still veto a winner. Scores express editorial preferences, never approval to publish.

Open **Why this post?** for pitches, draft openings, ratings and the editor's reason. Each brand sees only its own evidence, a seven-day list of earlier lessons including today's existing drafts, and older headlines from the last month. Local checks also compare recent copy and the reserved library. The database checks normalized questions, headlines and captions against all saved drafts. Comparison winners enter future topic memory only. An editorial hold explains why a brand has no draft. It cannot be released by marking another draft reviewed.

The art director chooses one [approved image description](../supabase/functions/autopilot-discovery/catalogue.ts) or an intentional type card. The editor checks the description and the browser verifies the asset bytes. Check the finished image visually. Paired Facebook and Instagram drafts share one 1080 × 1350 graphic.

Pera starts with one detail a listener might ask about and gives the storyteller room to pass. Consent to record and permission to share are separate. Sweetwater Technology follows one fictional test job through a concrete check. The editorial votes and final review look for reversed consent, assumed memories, generic advice and promises of results.

On December 31, 2026 **Compare drafts** shows the morning originals and a read-only second pass together. Its five calls per brand combine the creative and art decisions, leaving a separate final edit. The existing seven calls plus up to 35 additional calls fit the same daily limits. These alternatives have no review, upload, scheduling or delivery path. Original decisions stay on the daily screen.

### Would You Buy This Land?

In today's review, select **Frontage IQ** and expand **Would You Buy This Land? · Preview Monday’s walkthrough**. The read-only example stays outside the daily plan. Once prepared, the Monday draft itself shows the walkthrough. A parcel flagged **Hold** is a teaching example. The Trellis editorial status is separate and starts at **Pending**.

The existing 10:30 UTC discovery run reserves the FrontageIQ Facebook slot on 104 New York Mondays from January 11, 2027 through January 1, 2029. The six other brands can use up to 36 Gemini requests on those Mondays. Pauses skip missed editions. A prior draft, failed eligibility, or a missing source does not trigger substitute AI writing for this slot. Ordinary discovery continues on other days and after the calendar ends.

The [calendar](../services/autopilot/frontageIssues.ts) selects one different public parcel key per Monday from the December 16, 2026 Forsyth County demo, frozen at FrontageIQ `landman@d32ad8d`. Selection uses a reviewed mix of preliminary layouts and screening failures with no numbered street addresses. Repeat road names can represent different parcels. The process does not search listings, query owners, or retrieve live estimates. No sale, approval or development rights are implied.

- **12 preliminary layouts** show the property’s site concerns and one hypothetical change. Open both calculator cases and check **How the numbers work**. The [examples](../services/autopilot/landExamples.ts) apply edits to parcel-specific lot estimates, work and carrying costs. The [calculator](../supabase/functions/autopilot-discovery/frontage-model.ts) uses the same arithmetic as FrontageIQ.
- **16 holds and 76 size-only screens** use [parcel-specific questions and next checks](../services/autopilot/landScreening.ts). The post stops at the screening concern without projecting returns. Open **Site details → Why this was flagged**. A size estimate alone has no accepted layout.

The artwork uses first-party Site details captures from the offline app with the selected ID, title and full caution checked before packaging. It omits maps, aerials, and county record panels. Similar flags can share identical caution text. Each final graphic has its own title, edition number and digest. Hold a draft if the public case changes. Before any public use, confirm permissions for underlying third-party information. Keep publishing off pending separate approval.

For development run `npm run dev:autopilot -- --force` and open `/?view=autopilot&agency=daily&walkthrough=1`, then try `walkthrough=hold` and `walkthrough=size`. Before release, `node --experimental-strip-types scripts/autopilot/frontage-pack.ts` embeds the calendar in the new migration. Tests compare every packed row with the corresponding parcel, caption and pin. Keep applied migrations immutable.

Deploy only the new private discovery wrapper between runs after verifying no legacy single-parcel walkthrough exists. Verify the function body, grants, history, disabled delivery and artwork digests. Before the first Monday, rollback restores only `private.autopilot_discover()` and its revocations from the preceding walkthrough migration together with the matching prior UI. After any land issue exists, retain this UI and artwork for history. To stop future editions, restore the Phase 5 request and discovery functions together with their revocations. No change to timers, worker deployment, permissions or publishing is needed.

### Phase 3 artwork

Open **Autopilot → Discovery**, check the image credit and caption together, then enlarge the card to **Save PNG**. A review decision applies only to that channel's draft. No decision can schedule or send a post. Cards are rendered from the saved draft when viewed. The scheduled writer still runs without a browser and makes no image requests or uploads.

The [first collection](../services/autopilot/artwork.ts) applies to the December 30, 2026 discovery batch and subsequent review days. Earlier drafts and the December 30 library retain their original type cards. The same saved question, headline, brand and date select the same image across both channels. The collection may reuse an image. An unmatched subject gets a branded type card. If a matched image fails to load, verify or render, **Mark reviewed** and download stay unavailable. Hold the draft and check the image before proceeding.

- **Brand photo** uses the public ATL Urban Farms gallery. The original files under `email-assets/atlurbanfarms/gallery/` were `1796767245122_kih4kt_ATL-greenhouse-brightened.jpg` and `1785874174479_greenhouse__1_.png`. The WebPs contain no customer data.
- **AI illustration** covers original illustrations created for Trellis and the existing Rejoice opening artwork (`assets/rejoice-dawn.jpg`). December 31, 2026 added one illustration per brand for 23 assets. Illustrations do not establish a real location, event, property condition or product feature. Verify claims separately against the draft evidence.

### January 1 artwork and product demonstrations

The third collection brings the total to **41**. It adds nine original illustrations, two brand photos, six demonstrations and a disclosed design concept. Keep earlier files and rules for historical cards.

- **App demo** artwork uses first-party store previews with sample data. Rekkrd screens come from `crowe_collection@75339e6/docs/app-store/screenshots/v1.2/source/` (spins, wantlist, stakkd). Rejoice screens come from `rejoice@d69abe8/docs/marketing/store-screenshots/final/apple/` (02, 06, 08). Each graphic labels examples, including sample prices. A screenshot alone cannot establish a live fact or offer.
- **AI concept** uses `lantern@1fe7e92/sites/pera-launch/assets/hero-v16-poster.jpg`, with the development disclosure on the image. Only Pera's approved tabletop design reference can select it.
- **Brand photo** additions come from the public ATL Urban Farms About page (`atlurbanfarms@6bbd3f3/components/AboutPage.tsx`, lines 168 and 245). The two crops use `story-image_url-1770243474872.jpg` and `seedlings-image_url-1770243906338.jpg`.

The same six requests cover demonstration days. The strategist can pitch one relevant walkthrough. A product view is optional and unavailable for seven days after any product view from that brand. It requires the matching source title and path, a matching feature in each caption, a selection by the art director and a final editorial check. Library keyword selection cannot assign one. No generated user interfaces or live customer data are needed. Run `npm run dev:autopilot` and check `/?view=autopilot&agency=daily` for synthetic examples.

Release between discovery runs. Apply just the `autopilot_art_library` migration to extend the private validator, confirm the previous grants, then verify the UI and all asset digests before enabling the new choices via the updated discovery worker. Keep delivery off. To stop new selections, roll back the discovery worker first. Retain the backward-compatible validator, frontend and files for existing pins. Only restore the prior validator and UI if no saved drafts use the new edition.

Use only cleared public artwork. Keep the files under `public/autopilot/<brand>/`, check their centered 1080 × 912 crops and pin SHA-256 values in [imageDigests.ts](../services/autopilot/imageDigests.ts). The browser checks same-origin WebP bytes before drawing. It never takes an image URL from a model or source page. Preserve existing assets and rules. Add new collections with a future effective review date and update the date, brand, layout and integrity tests. To recover from a bad release, redeploy the preceding frontend build. No database or worker rollback is required.

The [copy checks](../supabase/functions/autopilot-discovery/writer.ts) compare each execution with 90 days of recent questions, captions and headlines, including reviewed and held drafts. Word overlap and [brand-specific subject cues](../supabase/functions/autopilot-discovery/topics.ts) catch common paraphrases. They cannot recognize every possible rewording.

When changing the library seed, run `node --experimental-strip-types scripts/autopilot/library-questions.ts`, then `npm run test:autopilot`. The parity test verifies that the worker’s questions and word sets match the approved seed. The worker compares each field against the library and other brands’ editorial alternatives locally. Only the current brand’s material goes into the prompt. Include the generated list, topic checks and voice guide when deploying the worker. For a writing-only rollback, restore the previous verified function bundle. Keep the existing database, approvals, daily limit and timer intact.

### Check the evidence

Every topic includes a reference to a specific version of the brand's own material. Discovery also checks [approved public feeds](../supabase/functions/autopilot-discovery/feeds.ts) for context. ATL Urban Farms and 24/7 Morning Brief use local National Weather Service forecasts. Rejoice uses U.S. Naval Observatory daylight times. Frontage IQ uses an aggregate Forsyth County residential permit count. Rekkrd, Sweetwater Technology and Pera use topic cues from Craft Recordings, Google Workspace Updates and the Library of Congress's Folklife Today, respectively.

The **Discovery** filter includes three kinds of draft.

- **Fresh draft** uses public context. Follow the linked source and check the evidence. **Checked** shows when the worker checked that source in Eastern time. Verify publication dates and time-sensitive claims independently, especially for Morning Brief.
- **Brand evidence only** uses reviewed brand material without relying on a public update.
- **Editorial fallback** on earlier runs used a [reviewed alternative](../supabase/functions/autopilot-discovery/backup.ts) when copy failed checks. Phase 5 holds the brand instead.

The last two show a **Brand website** link for reference. Neither claims a new website observation. **Library** identifies a draft from the original topic pack. Hold a draft if the evidence falls short.

### Review a day

1. **All sources** shows discovery drafts first, then library drafts. Filter by brand, **Discovery** or **Library**, and status. Source counts reflect the selected brand. Status counts also reflect the selected source. Each channel counts separately, even when two captions share artwork. Compare the captions, enlarge the graphic and check the evidence.
2. Use **Mark reviewed** or **Hold** on each channel. **Reopen** and **Release hold** return that draft to pending. Each change records the operator, session, item and revision. If another reviewer edited the item or a response is uncertain, select **Refresh** before deciding again.
3. **Run history** shows totals and current decisions for each day across brands. Select a date to review earlier drafts. **Today → Prepare today** fills gaps from the library across all brands, even with filters applied. It preserves existing work and decisions, runs no discovery and cannot backfill earlier dates or prepare future batches.
4. **Pause preparation** stops both runs globally and invalidates unfinished discovery results. Calls already sent can still incur charges. Existing drafts remain reviewable. **Resume preparation** permits the next enabled runs. It leaves an inactive discovery timer inactive. To fill gaps immediately, select **Prepare today** after resuming.

## Release and recovery

### Upgrade an existing discovery deployment to Phase 5

1. Confirm the Hub binding, seven active brands, no unexpired discovery requests, delivery disabled, and zero scheduled Autopilot jobs. Record the day's original review count, revisions and usage. Keep a verified prior worker bundle and UI revision. Release between scheduled runs.
2. Apply only the reviewed `autopilot_agency` migration. It reuses the discovery timer, adds a private ledger and protects the new RPCs. Deploy the complete `autopilot-discovery` directory and its shared trend-radar module with the existing nonce-authenticated gateway configuration. Check the exact worker files, migration grants and UI build. The UI handles a missing editorial snapshot without replacing the daily review. Do not change the delivery timer.
3. For the authorized December 31 comparison only, invoke `SELECT private.autopilot_compare()` once after verifying the earlier run and inactive delivery timer. Inspect status, calls, estimated micros, holds and counts in `private.autopilot_agency_runs` and open **Compare drafts**. Verify that the original rows are unchanged. Never log nonces, model requests, authorization headers or credentials.
4. For subsequent daily runs check `private.autopilot_agency_runs` and **Daily review**. The timer's HTTP acknowledgement does not prove completion. An expired authorization is spent. Never replay a request or clear the ledger. If a release fails, pause preparation before restoring the last compatible UI. Preserve both ledgers and decisions. Correct the worker and migration together in a forward release. Do not reactivate an older scheduler on an already reserved date.

For offline testing, run `npm run dev:autopilot` and use `/?view=autopilot&agency=comparison` or `/?view=autopilot&agency=daily&hold=1`. Both are synthetic.

### Verify offline

Use Node 22.18 or newer. The [review](../tests/daily-autopilot-db.test.mjs) and [discovery](../tests/discovery-autopilot-db.test.mjs) database tests use a disposable in-memory Hub, synthetic sessions, simulated timers and the actual editorial pack. Follow the [PGlite setup](MIGRATION_HISTORY_RECOVERY.md) for `@electric-sql/pglite@0.5.8` and `PGLITE_MODULE` if needed.

```sh
npm run test:autopilot
npm run test:autopilot:db
npm exec -- tsc --noEmit --allowJs false
npm run build
```

Check the signed-in route on desktop and mobile with an isolated test account or mocked RPC. Verify both origins, source links and times, filters, one held and one reviewed caption, stale edit recovery, history and pause/resume. The local simulator below exercises a different workflow.

### Install the review library on a new Hub

1. Confirm the exact reviewed revision, previous working UI build and the Trellis Hub binding in Supabase Switchboard. Before any write, verify the seven active branch identities, owner/admin session access, UTC `pg_cron` configuration and any existing job named `trellis-autopilot-daily-review`. Stop on a conflicting job or unexpected existing data. Use the repository's authorized migration workflow.
2. Apply only the [daily review migration](../supabase/migrations/20261230194540_autopilot_daily_review.sql) for this change. Confirm one active job with schedule `0 11 * * *` and command `SELECT private.autopilot_prepare()`. Check that only authenticated callers can execute `public.autopilot_review`, its session checks deny non-administrators, and browser roles have no table or private function privileges. The timer is inert until a source pack exists.
3. Deploy the compatible UI. When the authorized release includes the first batch, use the same revision's [seedSql()](../scripts/autopilot/seed.ts) on a trusted release machine. Pass the generated SQL privately to the authorized Hub operation. Keep the pack out of logs, the frontend bundle and migration history. The seed installs the verified pack and prepares today's missing drafts in one transaction unless paused. Repeating the same seed is safe. A different pack is rejected.
4. Verify **Daily review** and **Run history** with an authorized session. Expect seven questions, ten pending drafts on a fresh full day, and no new delivery jobs. Check the next timer run independently of the initial seed. If the count falls short, inspect notices, pause state, branch identities and source coverage before retrying.

### Stage and activate Phase 2 discovery

1. Verify the reviewed Hub revision, the existing library and its timer, the prior working UI and a recovery point for the review data. Confirm UTC `pg_cron`, `pg_net`, the seven branch identities and the authorized server-side model configuration. Keep credentials, request headers and raw provider responses out of reports.
2. Apply the [discovery migration](../supabase/migrations/20261230201309_autopilot_discovery.sql) after the review migration. It stages `trellis-autopilot-discovery` **inactive** at `30 10 * * *` with command `SELECT private.autopilot_discover()`. Reapplying preserves the operator's switch. Confirm the timer's owner, database and state. Keep the 11:00 library job unchanged. Preserve the installed source pack and previous decisions.
3. Deploy the matching [Edge worker](../supabase/functions/autopilot-discovery/handler.ts) and UI before activation. Verify the worker accepts the Hub's one-use request format and rejects a missing request code. Confirm only the service role can claim a run, reserve the cost and submit results. Verify the UI still reads the existing library through `public.autopilot_review`.
4. With explicit authorization for billable calls, a database administrator can activate only the verified discovery timer. Check the global pause separately. Activation permits the next scheduled run. Even a manual start requires the timer to be active.
5. Verify completion in `private.autopilot_discovery_runs` for the New York date. A worker HTTP 202 only acknowledges receipt. Check for `finished`, the created count, any missing brands, model call count and estimated cost in millionths of a dollar. Compare with **Daily review** after both runs. Confirm prior decisions remain intact and no delivery jobs were created.

### Add more topics

Before exhaustion, review new questions, evidence, captions and cards against the original [three-brand sources](../services/autopilot/content.ts) and [expansion sources](../services/autopilot/expansion.ts). Validate the combined pack with `validateTopics()`, retaining every existing row and continuing each brand's positions with fresh topic IDs. Test for duplicate copy and correct channel pairing. Obtain separate approval for a transactional append that locks the current pack, checks its expected contents and appends only the reviewed additions. The initial seed has no append mode. Never clear drafts, reset positions or replace prior evidence to refill the plan.

### Pause first if a release fails

1. Select **Today → Pause preparation**, then **Refresh** and confirm the paused state. If the UI is unavailable, use the same authenticated owner/admin session through the Hub review RPC with action `pause` and empty data. Verify `paused: true` with `snapshot`. If that cannot be confirmed, stop the release and obtain authorization for a database operator to suspend just the two named Autopilot timers.
2. A discovery request has five minutes to be claimed. Once claimed, the worker has five minutes to finish. If a run failed or expired, keep its record. Never replay a request, clear the daily limit or assume a missing usage report means no charge. Check the library run for missing brands.
3. For a discovery-only failure, an authorized administrator can disable the discovery timer and confirm it is inactive before resuming library preparation on a future day. **Prepare today** cannot fill gaps on a day claimed by Phase 5. Keep a UI that understands fresh evidence and both draft origins.
4. Preserve the private source pack, run records, drafts, decisions, audit history and access controls. Correct the issue in a reviewed forward change and repeat the offline checks. Verify the Hub, both schedules, pause state and prior decisions before any authorized reactivation.

## Local simulator only

### Local daily plan

Use Node 22.18 or newer with Trellis dependencies installed. Run `npm run dev:autopilot` and open [Autopilot](http://127.0.0.1:4398/?view=autopilot). A loopback development server also offers **Content Studio → Autopilot**. The direct route loads the existing Trellis shell without the authenticated app, profile loaders or live clients. The production build has no simulation endpoint.

1. Under **Plan**, select specific fixture accounts or all six. All routes and the global switch start off. Choose one to three ideas per brand per day. The 15¢ default per-brand cap allows three pairs at 2¢ per Facebook post and 3¢ per Instagram card and caption. No real money is spent.
2. **Enable simulation** saves settings. **Prepare day** fills missing jobs for the date. Inspect questions, captions, 4:5 graphics and **Source evidence**. Use **Hold** for exceptions. Approving a hold repeats all checks.
3. **Simulate all ready** covers every ready job for the day, including those hidden by display filters. The Post Scheduler slot is in the worker machine’s local time. Simulated dispatch is immediate. Try a rejected request or a missing receipt. A rejection may be requeued up to three total attempts. **Reconcile receipt** checks the matching original handoff and confirms a missing fixture receipt without resending.
4. **Run history** shows daily totals and optional job transitions. Select a date to inspect it. **Pause all** blocks preparation and dispatch. Review settings to resume. Disabling routes or reducing caps can hold ready work. Recheck affected jobs before release.

After enabling the desired fixtures, run `npm run autopilot:day -- 2026-12-25` or omit the date for today. This prepares and simulates the ready batch once with Vite stopped and no open tab. Refresh to see worker changes. No timer or cron job is installed.

The ignored `.trellis/autopilot.local` file stores simulation state. Exclusive claims, revisions and atomic replacement protect against concurrent writers and stale edits. After a crash, stop all local writers, preserve the state and lock files, and confirm no writer remains before moving a stale lock aside. Inspect malformed state before recovery.

### Simulation content and evidence

Each brand has 21 questions with distinct Facebook and Instagram treatments. Six outputs per day can run for 21 days, or 18 per day for seven days. Exact repeats remain blocked across the queue. Near matches are checked by brand and channel. After seven full-volume days, day eight holds repeats without cost. Add reviewed source material before increasing volume.

[Source notes](../services/autopilot/content.ts) cite public-facing code snapshots for ATL (`6bbd3f3`), Rekkrd (`75339e6`) and Rejoice (`f811bd6`). These establish feature evidence at those revisions only. The local allowlist rejects altered copy, unsupported claims, invented endorsements and changed art. It does not assess arbitrary new model output or verify current site availability.

The Content Intelligence validator checks project-scoped drafts. Card Studio uses brand styles, creative directions and offline fonts to draw 1080 × 1350 cards. The worker stores concepts and uses synthetic media references. It never uploads files. Simulated confirmations remain drafts without provider metrics or publication fields. They never enter the canonical registry, Post Performance or live queue.

### Simulated Meta accounts

**Accounts** shows a historical Dec 25 inventory. Its pending states do not establish current provider permissions. The four managed Facebook Page names are Frontage IQ, 24/7 Morning Brief, Sweetwater Technology and Pera. The fixture leaves numeric IDs and Instagram linkage unverified. Keep Sweetwater Technology distinct from Sweetwater Urban Farms and the January prospecting pilot.

The simulator models a missing `pera` branch for [Pera storytelling hardware](https://hellopera.com/). Local provenance is `lantern/scripts/pera-launch/README.md`. Never use [Pera Home](https://perahome.app/), the household planner. The simulator creates no live branches. Reserve [The Clint Crowe Project](https://www.youtube.com/@TheClintCroweProject) for founder updates, demos, farm tech and AI lessons. Verify its owner and immutable channel ID independently of the two Rekkrd channels.

**Meta setup** uses the Platform Setup identity component with a simulated owner. Select Frontage IQ, Facebook and Fixture app A. Review permissions, check the exact Page, simulate login and verify. Repeat for Instagram to see a separate grant. Morning Brief Instagram demonstrates missing linkage. Pera demonstrates a missing branch. All numeric IDs, app assignments and links here are synthetic. In-memory grants reset on server restart and cannot enable a route.

## Phase 4 · Automatic delivery of approved batches

The delivery timer installs **disabled**. Accounts, captions and graphics remain visible in preview. No user action in the app can enable the timer. After the owner explicitly approves the first batch, an operator can verify the empty delivery ledger and the exact timer, enable only `trellis-autopilot-delivery`, and refresh the panel. This does not select any posts. The separate batch confirmation is still required. Disabling the timer blocks approval, wakeup, claims, image retrieval and pending provider handoffs. Stop unsent work before reactivation. Existing claims can still record receipts.

1. In **Daily review**, expand **Automatic publishing**. The panel displays today's preferred draft per brand and channel across all filters. Discovery has priority. A library post already queued keeps its place. A held discovery draft cannot be bypassed by choosing a library post.
2. Review the account ID, evidence, caption and graphic. Morning Brief requires a same-day source from the pinned National Weather Service feed. Check any time-sensitive claims again. A locally eligible account can still fail Meta's permission or identity checks.
3. Select individual destinations. The final checkbox confirms only that selection. **Upload and queue** creates public, digest-pinned image files and submits a single atomic approval for those items. Files can remain public if the approval fails. Do not submit again after an uncertain result. Refresh the publishing panel and use **Stop all unsent posts** if needed.
4. Delivery begins about three minutes later. Leave the approving session signed in. The browser can close. Unclaimed approvals expire within 20 minutes, at midnight Eastern, or when the one-time worker request expires, whichever comes first. There is no rollover or standing approval for future drafts. Each brand can use one slot per channel per day, including cancelled slots.
5. **Stop all unsent posts** invalidates open selections and queued approvals across all brands. In-flight calls cannot be recalled. Preparation pause also blocks delivery while paused. Use Stop for a lasting cancellation. **Mark reviewed** remains an editorial decision only.

The [migration](../supabase/migrations/20261230223434_autopilot_batches.sql) isolates approved work from mutable legacy posting queues. The minute timer does no network work without a due confirmed job. A one-use nonce authorizes the [worker](../supabase/functions/autopilot-delivery/index.ts). It checks image bytes, actor session, draft revision, account and grant before a single claim. It rechecks permission before provider writes. Five dedicated Facebook Pages use the Post Scheduler dispatch ledger. Rejoice Facebook requires the Trellis Rejoice app and a separate publishing grant. ATL, Rekkrd and Rejoice Instagram require separate legacy credentials and live proof of app, exact account, expiry and scopes. A read-only login cannot be used to publish. Instagram retrieves a verified JPEG only while that exact approved job is sending. The worker never returns provider credentials to the browser.

Only an exact confirmed receipt creates published history in Post Scheduler. An uncertain send blocks the affected account. Inspect the actual account and compare its post, caption, time and media with the internal job. Never resend or clear a claim to repair a receipt. Escalate for a separately reviewed reconciliation if the outcome cannot be proved. No automatic retry of ambiguous sends is available.

### Release and recovery

Install the worker at `autopilot-delivery` with the sibling `social-oauth/facebook-post.mjs` and `meta-provider.mjs` modules. The gateway accepts the timer's nonce and Meta's temporary photo request without a user JWT. The service RPC checks both against the private job. Apply the migration, then deploy the compatible frontend. Verify the timer, permissions, empty queue, unchanged review rows and public build revision. Exercise real sends only after explicit batch approval. To roll back, stop all unsent posts first, disable the delivery timer, preserve all receipts, drain in-flight responses, then restore the preceding UI. Keep the private audit ledger and existing credentials. A nonempty `TRELLIS_AUTOPILOT_PUBLISHING_PAUSED` or `TRELLIS_FACEBOOK_PUBLISHING_PAUSED` also disables the delivery worker.

## Further rollout

The [Meta identity setup and release checklist](META_CONNECTIONS.md) covers the local repairs, legacy credential review, separate grants and the point where Clint must approve the provider dialog. Keep identity verification separate from publisher credentials and live routing.

### Rollout and verification

- Verify mobile and desktop in Codex, then confirm the existing ATL, Rekkrd and Rejoice identities individually. Connect verified expansion Pages after approval. Require dated evidence and editorial review for Morning Brief. Home and Farm TikTok stay review-assisted. Shared X stays read-only.
- Keep account-bound claims in the delivery ledger. Never send a second copy through the legacy branch-only scheduler.
- Start one separately approved brand and channel, then the six-output cohort. Prove seven days of reliable delivery, attribution, usefulness and costs. Progress through 18, 50 and 100 only as original material supports it. Reuse creative, motion, clip and promo workers for suitable formats. Consider additional platforms later.
- Run `npm run test:autopilot`, `npm run content -- validate`, `npm run test:content`, `npm run test:cards`, `npm run test:social-accounts`, `npm run test:social-oauth`, `npm exec -- tsc --noEmit` and `npm run build`. Tests use temporary queues and server-rendered markup. Verify keyboard flow, card pixels, responsive layout, setup consent and reload in the in-app browser separately.
