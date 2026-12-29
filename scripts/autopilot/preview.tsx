import React from 'react';
import { createRoot } from 'react-dom/client';
import Layout from '../../components/Layout';
import Autopilot from '../../pages/Autopilot';
import '../../index.css';

// Same Content Studio shell, without starting the authenticated App, its
// profile loader, marketing workers or any provider client.
const noop = () => {};
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Layout activeView="autopilot" onViewChange={noop} onOpenHelpArticle={noop} onOpenHelpCenter={noop}
      user={{ id: 'fixture', name: 'Local operator', email: '', role: 'viewer', timezone: 'UTC' }}
      brand={{ id: 'fixture', name: 'Trellis', industry: '', tone: '', primaryColor: '#0b4a6b' }}
      branchContext={{ allBranches: [], activeBranchSlugs: [], setActiveBranchSlugs: noop, isAllSelected: true }}>
      <Autopilot />
    </Layout>
  </React.StrictMode>,
);
