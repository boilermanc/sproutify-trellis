# Trellis Autopilot

## Local daily plan

Use Node 22.18 or newer with Trellis dependencies installed. Run `npm run dev:autopilot` and open [Autopilot](http://127.0.0.1:4398/?view=autopilot). A loopback development server also offers **Content Studio → Autopilot**. The direct route loads the existing Trellis shell without the authenticated app, profile loaders or live clients. The production build has no simulation endpoint.

1. Under **Plan**, select specific fixture accounts or all six. All routes and the global switch start off. Choose one to three ideas per brand per day. The 15¢ default per-brand cap allows three pairs at 2¢ per Facebook post and 3¢ per Instagram card and caption. No real money is spent.
2. **Enable simulation** saves settings. **Prepare day** fills missing jobs for the date. Inspect questions, captions, 4:5 graphics and **Source evidence**. Use **Hold** for exceptions. Approving a hold repeats all checks.
3. **Simulate all ready** covers every ready job for the day, including those hidden by display filters. The Post Scheduler slot is in the worker machine’s local time. Simulated dispatch is immediate. Try a rejected request or a missing receipt. A rejection may be requeued up to three total attempts. **Reconcile receipt** checks the matching original handoff and confirms a missing fixture receipt without resending.
4. **Run history** shows daily totals and optional job transitions. Select a date to inspect it. **Pause all** blocks preparation and dispatch. Review settings to resume. Disabling routes or reducing caps can hold ready work. Recheck affected jobs before release.

After enabling the desired fixtures, run `npm run autopilot:day -- 2026-12-25` or omit the date for today. This prepares and simulates the ready batch once with Vite stopped and no open tab. Refresh to see worker changes. No timer or cron job is installed.

The ignored `.trellis/autopilot.local` file stores simulation state. Exclusive claims, revisions and atomic replacement protect against concurrent writers and stale edits. After a crash, stop all local writers, preserve the state and lock files, and confirm no writer remains before moving a stale lock aside. Inspect malformed state before recovery.

## Content and evidence

Each brand has 21 questions with distinct Facebook and Instagram treatments. Six outputs per day can run for 21 days, or 18 per day for seven days. Exact repeats remain blocked across the queue. Near matches are checked by brand and channel. After seven full-volume days, day eight holds repeats without cost. Add reviewed source material before increasing volume.

[Source notes](../services/autopilot/content.ts) cite public-facing code snapshots for ATL (`6bbd3f3`), Rekkrd (`75339e6`) and Rejoice (`f811bd6`). These establish feature evidence at those revisions only. The local allowlist rejects altered copy, unsupported claims, invented endorsements and changed art. It does not assess arbitrary new model output or verify current site availability.

The Content Intelligence validator checks project-scoped drafts. Card Studio uses brand styles, creative directions and offline fonts to draw 1080 × 1350 cards. The worker stores concepts and uses synthetic media references. It never uploads files. Simulated confirmations remain drafts without provider metrics or publication fields. They never enter the canonical registry, Post Performance or live queue.

## Existing Meta accounts

**Accounts** separates the Dec 25 inventory from verified permissions. The four managed Facebook Page names are Frontage IQ, 24/7 Morning Brief, Sweetwater Technology and Pera. Numeric IDs and Instagram linkage remain unknown. Confirm Frontage IQ against /FrontageIQ. Keep Sweetwater Technology distinct from Sweetwater Urban Farms and the January prospecting pilot.

Propose a separate `pera` branch for [Pera storytelling hardware](https://hellopera.com/) with the verified Pera Page ID. Local provenance is `lantern/scripts/pera-launch/README.md`. Never use [Pera Home](https://perahome.app/), the household planner. No branch was created. Reserve [The Clint Crowe Project](https://www.youtube.com/@TheClintCroweProject) for founder updates, demos, farm tech and AI lessons. Verify its owner and immutable channel ID independently of the two Rekkrd channels.

**Meta setup** uses the Platform Setup identity component with a simulated owner. Select Frontage IQ, Facebook and Fixture app A. Review permissions, check the exact Page, simulate login and verify. Repeat for Instagram to see a separate grant. Morning Brief Instagram demonstrates missing linkage. Pera demonstrates a missing branch. All numeric IDs, app assignments and links here are synthetic. In-memory grants reset on server restart and cannot enable a route.

## Before live access

The [Meta identity setup and release checklist](META_CONNECTIONS.md) covers the local repairs, legacy credential review, separate grants and the point where Clint must approve the provider dialog. Keep identity verification separate from publisher credentials and live routing.

## Rollout and verification

- Verify mobile and desktop in Codex, then confirm the existing ATL, Rekkrd and Rejoice identities individually. Connect verified expansion Pages after approval. Require dated evidence and editorial review for Morning Brief. Home and Farm TikTok stay review-assisted. Shared X stays read-only.
- Before live dispatch, extend the existing server worker and scheduler to retain immutable account identity through claims, receipts and attribution. The current scheduled-post payload lacks that field. Recheck rights, freshness, limits, consent and global pause at handoff. Pause and reconcile ambiguous sends.
- Start one separately approved brand and channel, then the six-output cohort. Prove seven days of reliable delivery, attribution, usefulness and costs. Progress through 18, 50 and 100 only as original material supports it. Reuse creative, motion, clip and promo workers for suitable formats. Consider additional platforms later.
- Run `npm run test:autopilot`, `npm run content -- validate`, `npm run test:content`, `npm run test:cards`, `npm run test:social-accounts`, `npm run test:social-oauth`, `node_modules/.bin/tsc.cmd --noEmit` and `npm run build`. Tests use temporary queues and server-rendered markup. Verify keyboard flow, card pixels, responsive layout, setup consent and reload in the in-app browser separately.
