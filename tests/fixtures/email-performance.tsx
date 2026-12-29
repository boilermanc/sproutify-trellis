import React from 'react';
import { createRoot } from 'react-dom/client';
import EmailPerformancePanel from '../../components/EmailPerformancePanel';
import type { BranchInfo } from '../../types';
import '../../index.css';

const branches: BranchInfo[] = [
  ['atlurbanfarms', 'ATL Urban Farms'],
  ['rekkrd', 'Rekkrd'],
  ['rekkrd-plus', 'Rekkrd Plus'],
  ['empty', 'No sends'],
].map(([slug, name]) => ({
  id: slug, slug, name, is_active: true, type: 'internal', primary_color: '#059669',
}));

createRoot(document.getElementById('root')!).render(
  <EmailPerformancePanel branches={branches} profiles={[]} />,
);
