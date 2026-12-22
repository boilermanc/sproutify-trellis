import React from 'react';
import { createRoot } from 'react-dom/client';
import GoogleAnalyticsPanel from '../../components/GoogleAnalyticsPanel';
import PostHogAnalyticsPanel from '../../components/PostHogAnalyticsPanel';
import type { PostHogConnection, PostHogAnalyticsResult } from '../../types';
import { readGa4Report } from '../../services/frontageAnalytics.mjs';
import '../../index.css';

// Only synthetic, in-memory requests. 7D is empty and 90D is unavailable.
const fetched_at = '2026-12-21T16:00:00Z';
const events = ['demo_started', 'demo_completed', 'map_opened', 'login', 'scenario_saved',
  'parcel_selected', 'assumptions_changed', 'scenario_link_copied', 'support_submitted'];

createRoot(document.getElementById('root')!).render(
  <main className="mx-auto max-w-5xl space-y-4 p-3">
    <h1 className="text-lg font-semibold">Synthetic FrontageIQ analytics preview</h1>
    <GoogleAnalyticsPanel branchId="fixture" loadReport={async (branch_id, window_days) => {
      if (window_days === 90) throw new Error('Private diagnostic');
      const n = window_days === 30 ? 1 : 0;
      return readGa4Report({
        branch_id, window_days, fetched_at, active_users: 28 * n, sessions: 30 * n, page_views: 59 * n,
        events: { demo_started: 6 * n, demo_completed: 4 * n, map_opened: 21 * n, login: 2 * n, scenario_saved: 7 * n },
      }, branch_id, window_days);
    }} />
    <PostHogAnalyticsPanel branches={[]}
      loadConnections={async () => [{ id: 'visit-fixture', branch_id: 'fixture', branch_slug: 'frontageiq', status: 'active' } as PostHogConnection]}
      loadAnalytics={async (connection_id, window_days) => ({
        connection_id, branch_id: 'fixture', fetched_at, stale: false, cached: false,
        data: {
          window_days, users: { total_in_window: 25 },
          feature_adoption: events.map((event, i) => ({ event, users: 9 - i, events: 11 - i })),
        },
      } as PostHogAnalyticsResult)} />
  </main>
);
