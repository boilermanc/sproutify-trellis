import React from 'react';
import { createRoot } from 'react-dom/client';
import EmailPerformancePanel from '../../components/EmailPerformancePanel';
import type { BranchInfo, EnrichedProfile } from '../../types';
import '../../index.css';

const branches: BranchInfo[] = [
  ['atlurbanfarms', 'ATL Urban Farms'],
  ['rekkrd', 'Rekkrd'],
  ['rekkrd-plus', 'Rekkrd Plus'],
  ['empty', 'No sends'],
].map(([slug, name]) => ({
  id: slug, slug, name, is_active: true, type: 'internal', primary_color: '#059669',
}));

const profiles: EnrichedProfile[] = Array.from({ length: 6 }, (_, i) => ({
  email: 'grower' + i + '@example.test',
  _spoke_id: 'atlurbanfarms',
  _spoke_name: 'ATL Urban Farms',
  order_stats: { ltv: 10, avg_order_value: 10, order_count: 1, last_purchase_at: '2026-12-22T12:00:00Z' },
}));
// A seventh repeat opener ordered from a different branch.
profiles.push({ ...profiles[0], email: 'grower6@example.test', _spoke_id: 'other', _spoke_name: 'Other store' });

createRoot(document.getElementById('root')!).render(
  <EmailPerformancePanel branches={branches} profiles={profiles} />,
);
