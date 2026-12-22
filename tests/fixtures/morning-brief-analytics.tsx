import React from 'react';
import { createRoot } from 'react-dom/client';
import GoogleAnalyticsPanel from '../../components/GoogleAnalyticsPanel';
import MorningBriefCountsPanel from '../../components/MorningBriefCountsPanel';
import { readConfirmationReport } from '../../services/morningBriefCounts.mjs';
import { readMorningBriefReport } from '../../services/ga4Reports.mjs';
import '../../index.css';

// Synthetic responses only. Add ?sparse for withheld counts, including a
// seven-day window where all the available totals are zero.
const sparse = new URLSearchParams(window.location.search).has('sparse');
const fetched_at = '2026-12-22T16:00:00Z';
const editions = [
  { edition: 'hub', page_view: 48, newsletter_signup: 0, community_partner_application: 0 },
  { edition: 'alpharetta', page_view: 26, newsletter_signup: 5, community_partner_application: 1 },
  { edition: 'chattanooga', page_view: 18, newsletter_signup: 3, community_partner_application: 0 },
  { edition: 'cumming', page_view: 36, newsletter_signup: 8, community_partner_application: 2 },
  { edition: 'roswell', page_view: 28, newsletter_signup: 4, community_partner_application: 1 },
  { edition: 'soddy-daisy', page_view: 12, newsletter_signup: 2, community_partner_application: 0 },
];

createRoot(document.getElementById('root')!).render(
  <main className="mx-auto max-w-5xl space-y-4 p-3">
    <h1 className="text-lg font-semibold">Synthetic 24/7 Morning Brief analytics preview</h1>
    <MorningBriefCountsPanel branchId="fixture-brief" loadReport={async (branch_id, window_days) => {
      if (window_days === 90) throw new Error('Simulated outage');
      const n = window_days === 30 ? 1 : 0;
      return readConfirmationReport({
        branch_id, window_days,
        editions: editions.slice(1).map(row => ({
          edition: row.edition, newsletter_signups: n * (row.newsletter_signup + 2),
          community_partner_applications: n * (row.community_partner_application + 1),
        })),
      }, branch_id, window_days);
    }} />
    <GoogleAnalyticsPanel branchId="fixture-brief" branchSlug="247-morning-brief" loadReport={async (branch_id, window_days) => {
      if (window_days === 90) throw new Error('Simulated outage');
      const n = window_days === 30 ? 1 : 0;
      return readMorningBriefReport({
        branch_id, window_days, fetched_at, active_users: 72 * n, sessions: 84 * n, page_views: 168 * n,
        events: { newsletter_signup: 22 * n, community_partner_application: sparse ? null : 4 * n },
        editions: !n ? [] : !sparse ? editions : editions.map(row => ({
          ...row,
          page_view: row.edition === 'soddy-daisy' ? null : row.page_view,
          newsletter_signup: row.edition === 'roswell' ? null : row.newsletter_signup,
          community_partner_application: row.edition === 'hub' ? 0 : null,
        })),
      }, branch_id, window_days);
    }} />
  </main>
);
