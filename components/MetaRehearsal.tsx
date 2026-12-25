import { useEffect, useState } from 'react';
import type { MetaView } from '../scripts/autopilot/meta';
import type { MetaClient, MetaTarget } from '../services/metaConnectionService';
import MetaConnectionSetup from './MetaConnectionSetup';

type Target = MetaView['targets'][number];

async function request(body?: object): Promise<MetaView> {
  const res = await fetch('/__autopilot/meta', body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {});
  if (!res.ok) throw new Error('Local rehearsal request failed.');
  return res.json();
}

function grantFor(view: MetaView, target: Target, platform: MetaTarget['platform']) {
  return view.grants.find(g => g.brand === target.brand && g.channel === platform &&
    g.accountId === (platform === 'instagram' ? target.igId : target.pageId));
}

// Exercise the same component as Platform Setup. Keep all provider actions
// inside the loopback fixture, including the final account and expiry check.
function fixtureClient(target: Target): MetaClient {
  const { brand, pageId, igId, app } = target;
  const consent = (state: string, instagram: boolean, approved: boolean) =>
    request({ type: 'consent', state, pageId, accountId: instagram ? igId : pageId, approved });
  return {
    async options({ branchId, platform }) {
      const view = await request();
      const grant = grantFor(view, target, platform);
      return { scopes: view.scopes[platform], bindings: branchId === brand && target.branchReady ? [{
        id: app, appLabel: app, pageName: target.name, pageId, instagramId: platform === 'instagram' ? igId : null,
        connected: !!grant, expiresAt: grant?.expiresAt ?? null,
      }] : [] };
    },
    async begin(input) {
      const { pending } = await request({ type: 'begin', brand: input.branchId, channel: input.platform, app: input.bindingId });
      if (!pending || pending.brand !== brand || pending.pageId !== input.pageId ||
        (input.platform === 'instagram' ? pending.igId : null) !== input.instagramId) throw new Error('Mismatched fixture');
      return { attemptId: pending.state };
    },
    async finish({ platform, attemptId }) {
      const view = await consent(attemptId, platform === 'instagram', true);
      if (!grantFor(view, target, platform)) throw new Error('Unverified fixture');
      return { pageId, instagramId: platform === 'instagram' ? igId : null };
    },
    async cancel({ attemptId, platform }) {
      await consent(attemptId, platform === 'instagram', false);
    },
  };
}

export default function MetaRehearsal() {
  const [view, setView] = useState<MetaView>();
  const [error, setError] = useState(false);
  const [selection, setSelection] = useState<MetaTarget>();
  const refresh = () => {
    setError(false);
    request().then(setView).catch(() => setError(true));
  };
  useEffect(refresh, []);
  const close = () => { setSelection(undefined); refresh(); };
  const target = view?.targets.find(t => t.brand === selection?.branchId);
  if (selection && target) return <MetaConnectionSetup
    branch={{ id: target.brand, slug: target.brand, name: target.name }} platform={selection.platform}
    client={fixtureClient(target)} onBack={close} onComplete={close} />;

  return <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 sm:p-7">
    <h2 className="text-xl font-bold">Rehearse an existing Meta connection</h2>
    <p className="text-sm text-slate-600">Local simulation only. Page names come from the managed list. IDs, apps, grants and Instagram links are examples. Nothing opens Meta or enables publishing.</p>
    {error ? <p role="alert">Could not load fixtures. <button onClick={refresh} className="underline">Retry</button></p>
      : !view && <p role="status">Loading accounts…</p>}
    {view?.targets.map(t => <div key={t.brand} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
      <div><h3 className="font-bold">{t.name}</h3>
        <p className="text-sm text-slate-600">{t.branchReady ? t.app : 'Create a separate branch for hellopera.com. Pera Home is a different brand.'}</p></div>
      <div className="flex flex-wrap gap-2">{(['facebook', 'instagram'] as const).map(platform =>
        <button key={platform} disabled={!t.branchReady} onClick={() => setSelection({ branchId: t.brand, platform })}
          aria-label={t.name + ' ' + platform} className="min-h-11 rounded-xl bg-emerald-50 px-4 py-2 text-left text-sm font-bold capitalize text-emerald-900 disabled:bg-slate-100 disabled:text-slate-600">
          {platform}<span className="block text-xs font-medium normal-case">{!t.branchReady ? 'Branch missing'
            : platform === 'instagram' && !t.igId ? 'Needs linkage' : grantFor(view, t, platform) ? 'Fixture verified' : 'Needs login'}</span>
        </button>)}</div>
    </div>)}
    {!!view?.audit.length && <details className="text-sm text-slate-600"><summary className="cursor-pointer font-bold">Rehearsal history</summary>
      <ol>{view.audit.map((entry, i) => <li key={i} className="break-words py-1">{entry}</li>)}</ol>
    </details>}
  </section>;
}
