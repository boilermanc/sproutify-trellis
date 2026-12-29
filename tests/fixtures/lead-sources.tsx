import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import Leads from '../../pages/Leads';
import type { BranchInfo } from '../../types';
import '../../index.css';

const branches: BranchInfo[] = [
  ['sweetwater-urban-farms', 'Sweetwater Urban Farms'],
  ['sweetwater-technology', 'Sweetwater Technology'],
  ['spectiq', 'SpectIQ'],
  ['frontageiq', 'FrontageIQ'],
  ['sproutify-farm', 'Sproutify Farm'],
].map(([slug, name], i) => ({ slug, name, id: 'branch-' + i, type: 'internal', is_active: true, primary_color: '#059669' }));

const ignoreToast = () => {};
function Fixture() {
  const [scope, setScope] = useState('all');
  const [dirty, setDirty] = useState(false);
  const activeBranchSlugs = React.useMemo(() => scope === 'all' ? branches.map(branch => branch.slug) : [scope], [scope]);
  return <main className="mx-auto max-w-7xl p-3 md:p-8">
    <label>Branch scope <select value={scope} onChange={e => setScope(e.target.value)}>
      <option value="all">All branches</option>
      {branches.map(branch => <option key={branch.id} value={branch.slug}>{branch.name}</option>)}
    </select></label>
    {dirty && <span>Unsaved notes</span>}
    <div className="mt-6">
      <Leads branchContext={{ allBranches: branches, activeBranchSlugs, isAllSelected: scope === 'all', setActiveBranchSlugs: () => {} }}
        onInquiryDirtyChange={setDirty} addToast={ignoreToast} />
    </div>
  </main>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
