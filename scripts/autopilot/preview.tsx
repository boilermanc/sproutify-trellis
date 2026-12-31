import React from 'react';
import { createRoot } from 'react-dom/client';
import Layout from '../../components/Layout';
import Autopilot from '../../pages/Autopilot';
import AutopilotReview from '../../pages/AutopilotReview';
import { agencyPreview } from './agency-preview';
import '../../index.css';

// Same Content Studio shell, without starting the authenticated App, its
// profile loader, marketing workers or any provider client.
const noop = () => {};
const query = new URLSearchParams(window.location.search);
const mode = query.get('agency');
const walk = query.get('walkthrough');
const fixture = mode === 'comparison' || mode === 'daily'
  ? agencyPreview(mode, query.has('hold'), walk === 'hold' || walk === 'size' ? walk : walk !== null) : null;
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Layout activeView="autopilot" onViewChange={noop} onOpenHelpArticle={noop} onOpenHelpCenter={noop}
      user={{ id: 'fixture', name: 'Local operator', email: '', role: 'viewer', timezone: 'UTC' }}
      brand={{ id: 'fixture', name: 'Trellis', industry: '', tone: '', primaryColor: '#0b4a6b' }}
      branchContext={{ allBranches: [], activeBranchSlugs: [], setActiveBranchSlugs: noop, isAllSelected: true }}>
      {fixture ? <>
        <p className="mb-3 rounded-lg bg-amber-50 p-2 text-sm text-amber-950">Local preview · Synthetic drafts and scores · Publishing disabled</p>
        <AutopilotReview {...fixture} />
      </> : <Autopilot />}
    </Layout>
  </React.StrictMode>,
);
