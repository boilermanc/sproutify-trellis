# Sweetwater Leads

## Nightly website reviews

The active Trellis owner can open [Audience → Sweetwater Leads → Local prospects](https://trellis.sproutify.app/?view=sweetwater-leads&panel=local-prospects) after release. The inbox in the combined Leads view stays focused on inbound inquiries.

Each night Trellis selects up to five businesses total across the three trades. It skips known contacts without replacing them, so the number of websites checked can be lower than five. A night can produce zero drafts.

The latest search shows its Eastern calendar date and counts. **Drafts** includes unfinished drafts from earlier nights. Each has a printable **Customer report**, **Evidence** with the homepage and inbox source, and an **Email draft**. Check the live site and recipient before approving. A public contact address does not establish consent.

**Needs Review** puts possible broken websites first. Open the website to check whether it is actually down or just blocking automated visits. Other cards explain what to verify, including ownership, service area and the business inbox. The search considers evidence from the homepage and accessible linked About and Contact pages. These cards contain no email draft or approval button.

Leave an unresolved card in Needs Review to keep it visible. **Dismiss** and **Suppress business** both close the card and permanently prevent that domain from returning. They record separate reasons for the owner's decision. A later result can also replace an old card. Prior contacts, contact restrictions and existing drafts stay out of this list.

**Approve draft** records the saved recipient and text for manual use. Editing an approved message requires fresh approval. Copying it rechecks the approval and exclusions. **Dismiss** archives a business. **Suppress business** permanently reserves the business identity and hides the draft. Neither action reopens it on a future search.

A private morning summary lists the previous evening’s results, including skipped websites and nights with no new drafts. It links back to this queue. The search and review tools never send prospect email, enroll prospects, schedule follow-ups or create inbound inquiries. See the [nightly workflow and release checks](SWEETWATER_NIGHTLY.md).

Under **Audience → Leads**, select **Sweetwater Technology** to see this same inbox. With several branches selected, choose **Sweetwater Technology · Website inquiries**. The separate Sweetwater Urban Farms branch does not open this inbox. Changing source, branch or page prompts before discarding unsaved notes.

Open **Audience → Sweetwater Leads**, or https://trellis.sproutify.app/?view=sweetwater-leads. Active Trellis owners and administrators can review contacts, source pages, context, transcripts, consent, alert attempts, notes, and follow-up status. Test inquiries are hidden by default. Notes and statuses use optimistic concurrency; unsaved changes prompt before leaving.

## Live capture and alerts

- `sweetwater-inquiry` accepts AI-help, app-idea, greenhouse-interest, and card-chat captures. An acknowledgement is returned after the database save.
- The original website contact URL, `4a7ce38b-f497-424f-9936-f636f5b68514`, now saves the original form body into the same inbox. Full messages are retained in the conversation; the alert summary is limited to 1,000 characters. Identical submissions within a UTC day share a content-derived retry ID. The database compares the full payload before acknowledging a reused ID.
- Card chat saves on `lead_captured`, rather than on every subsequent chat message. It preserves source, segment/interest, submitted conversation, and explicit consent, using the browser session UUID for retry safety.
- The prepared Sweetwater website callback flow submits a separate `legacy-card` inquiry with `contactMethod=callback` and a phone number. Reusing the chat session ID for that changed request would conflict with the first capture. Verify that the site receives the matching callback receipt and that a retry creates only one callback request. The initial chat and callback are two requests from the same person.
- **Sweetwater Lead Email Alerts** checks every minute. The published workflow controls the sender and recipient. Check the active workflow when verifying delivery. A saved inquiry records the provider status, without identifying the destination mailbox.
- One inquiry is claimed per run. Claims have a two-minute lease; failed sends retry after five minutes, up to eight attempts within 23 hours. Resend idempotency keys prevent duplicate sends. The inbox says provider acceptance; delivery is separately verified in Resend.
- Phone-only inquiries have no fabricated email or profile. Existing customer names, phone numbers, and global marketing preferences are preserved. No marketing is triggered by this inbox.

## Workflow references and recovery

- Capture: `P6f-omooyw0uhshOMBp2Q`
- Email alerts: `rPHbi13hY557tAqgb-NsF`
- Original contact replacement: `tXl1IzKp4g5Kzp1aLbVps`
- Existing card chat: `e4a9IZIaUHZ5zpePesfET`
- Original contact notifier `brCYIpq416HUu7Lk` is preserved but unpublished. It sent blank details because it read root fields instead of the webhook body. To roll back the endpoint, unpublish the replacement first and republish the original; doing so restores that known limitation.

Credential-free deployment snapshots are in `n8n-blueprints/sweetwater-*`. On import, explicitly select **Sproutify Trellis** on every database node and **Resend account** on the sending node. n8n may choose an unrelated default credential despite a matching credential name in an import. Never publish before checking these selections. Do not use the generic `Resend ATL Batch Send` header credential for these alerts: it produced `ERR_INVALID_HTTP_TOKEN` during validation.

## Historical audit — October 15, 2026

The existing general CRM contained 28 leads: 21 contacted (17 tower-farm-form, four Agrotonomy), six lost tower-farm-form leads, and one manual lead still new/open. These remain in the general Leads page.

No pre-existing Sweetwater inquiries were found in the Sweetwater category, marketing event history/archive, or failed-import queue. Both original contact and card-chat workflows had no retained executions. This is **not proof that no leads were missed**.

A connected-mailbox search found a September 23, 2026 **New Sweetwater Tech Support Request:** message sent to `team@sproutify.app`, unread and in Trash. Its sender name, email, subject, and message fields were blank; it contained no recoverable visitor details. It may have been a real submission or a test. The original contact workflow now banks submitted fields before acknowledging success, and sends alerts to Clint's requested address.

The old `upsert_profile` function also contains an incompatible array operation for JSONB branches. Card-chat captures now bypass it through the validated inquiry endpoint. Other callers of that shared legacy function were not changed.

## Verification

TypeScript and production build passed. GitHub Actions deployed the inbox successfully. Live tests covered all three new inquiry types, original contact form, and card capture; duplicate retries retain one row per request. Database integration assertions cover identity preservation, phone-only capture, access restrictions, and notification retries and run inside a rollback transaction. The authenticated live inbox was checked for loading, test filtering, detail display, and persisted notes/status. Branded email input escaping and the desktop preview were checked; delivery is checked in Resend separately from API acceptance.
