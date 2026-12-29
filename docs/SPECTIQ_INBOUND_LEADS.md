# SpectIQ website leads

**Audience → Leads** also opens this inbox for the **SpectIQ** branch. With several branches in scope, choose **SpectIQ · Demo requests & early access**. The founder check runs before any signup read. Phone-only requests remain visible. Follow-up stages and subscription status are separate.

Open [SpectIQ Prospecting → Inbound leads](https://trellis.sproutify.app/?view=prospecting&tab=inbound) to see demo requests and early access signups, including existing submissions. The inbox reads contact information directly from SpectIQ. Trellis stores the signup ID and follow-up stage. Saving a stage does not send a message.

The inbox uses the existing SpectIQ founder access check. The browser sends its Trellis session to the Trellis Edge Function. Only that function reads SpectIQ using the dedicated server-side `TRELLIS_WEBSITE_LEADS_SECRET` shared with SpectIQ. Never put the secret in a browser variable, URL or repository.

After reviewing both changes, provision the matching secret in both approved projects, apply the Trellis follow-up migration, deploy SpectIQ's `trellis-website-leads` and Trellis's `spectiq-inbound-leads`, and release the Trellis frontend. Deploy the Trellis function with normal JWT verification and SpectIQ's feed with its dedicated secret. In SpectIQ, deploy `send-email` before `prelaunch-signup` and set `PRELAUNCH_TEAM_ALERT_TO` to the approved mailbox.

Verify the approved founder can see the historical rows and change a follow-up stage, an unauthorized user cannot read the feed, and an authorized test submission triggers one team alert. Confirm provider delivery separately. Remove the alert recipient configuration to disable future alerts and remove the shared feed secret to revoke the connection. Both changes preserve the stored signup records.
