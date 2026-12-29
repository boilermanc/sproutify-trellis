import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import Profiles from '../../pages/Profiles';
import { attachProfileSubscriptions } from '../../services/profileSubscriptions.mjs';
import '../../index.css';

const connection = { id: 'connection-rekkrd', name: 'Rekkrd', status: 'active', tables: [] };
const atlConnection = { id: 'atl', name: 'ATL Urban Farms', status: 'active', tables: [] };
const hub = { id: 'hub:spectiq', name: 'Spectiq', slug: 'spectiq' };
const branches = [
  { id: 'branch-rekkrd', name: connection.name, slug: 'rekkrd', spoke_connection_id: connection.id },
  { id: 'branch-atl', name: atlConnection.name, slug: 'atl', spoke_connection_id: atlConnection.id },
  { id: 'branch-spectiq', name: hub.name, slug: hub.slug, spoke_connection_id: null },
].map(branch => ({ ...branch, primary_color: '#059669', is_active: true }));

const profiles = Array.from({ length: 14 }, (_, i) => ({
  id: `user-${i}`, email: `collector${i}@example.test`,
  first_name: i === 0 ? 'null' : i === 1 ? '   ' : `Collector ${i}`,
  last_name: i === 0 ? 'null' : undefined, phone: i === 13 ? '(404) 555-0113' : undefined,
  created_at: `2026-10-${String(i + 1).padStart(2, '0')}T12:00:00Z`,
  last_login_at: i === 13 ? '2026-11-18T15:30:00Z' : undefined,
  _spoke_id: connection.id, _spoke_name: connection.name,
  subscribed: i === 11 ? undefined : i % 2 === 0,
  collection_record_count: i === 13 ? undefined : i * 10,
}));
// The same addresses have independent preferences on the Hub-native branch.
const hubProfiles = [13, 12, 9].map(i => ({
  id: `hub-user-${i}`, email: profiles[i].email, first_name: `Reader ${i}`,
  _spoke_id: hub.id, _spoke_name: hub.name, subscribed: true, metadata: { hub_native: true },
}));
const atlProfiles = [{ id: 'atl-customer', email: 'customer@example.test', first_name: 'Customer', created_at: '2026-04-29T12:00:00Z', _spoke_id: atlConnection.id, _spoke_name: atlConnection.name, subscribed: true, order_stats: { ltv: 1360.71, order_count: 25, avg_order_value: 54.43, last_purchase_at: '2026-05-14T12:00:00Z' } }];
const subscriptions = profiles.slice(0, 12).map((p, i) => ({
  id: `sub-${i}`, customer_id: p.id, _spoke_id: connection.id, _spoke_name: connection.name,
  plan: i % 2 ? 'Collector' : 'Studio', status: i % 3 ? 'active' : 'expired',
  created_at: p.created_at, expires_at: i % 3 ? '2099-12-01' : '2026-01-01',
}));
const enrichedProfiles = attachProfileSubscriptions([...profiles, ...atlProfiles, ...hubProfiles], subscriptions);

function ProfilesFixture() {
  const [refreshId, setRefreshId] = useState(0);
  return (
    <main className="p-4">
      <Profiles
        events={[]}
        spokeConnections={[connection, atlConnection] as any}
        branchStats={{
          enrichedProfiles, errors: [], isLoading: false, hubSources: [hub],
          lastFetchedAt: String(refreshId), refresh: async () => setRefreshId(id => id + 1),
        } as any}
        branchContext={{ allBranches: branches, isAllSelected: true, activeBranchSlugs: branches.map(b => b.slug) } as any}
      />
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<ProfilesFixture />);
