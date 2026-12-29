import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Inbox, MapPinned, MessagesSquare, Target } from 'lucide-react';
import type { BranchInfo, LeadPipeline } from '../../types';
import { fetchPipelines } from '../../leadService';
import SweetwaterLeads from '../../pages/SweetwaterLeads';
import InboundLeads from '../prospecting/InboundLeads';
import FrontageLeads from './FrontageLeads';

const inboxes = {
  'sweetwater-technology': { label: 'Website inquiries', icon: MessagesSquare },
  spectiq: { label: 'Demo requests & early access', icon: Inbox },
  frontageiq: { label: 'Parcel reviews', icon: MapPinned },
};

type Source = { id: string; branch: BranchInfo; label: string; icon: typeof Inbox } & (
  | { kind: 'pipeline'; pipeline: LeadPipeline }
  | { kind: keyof typeof inboxes }
);

export function leadSources(branches: BranchInfo[], pipelines: LeadPipeline[]) {
  const sources: Source[] = [];
  for (const branch of branches) {
    if (Object.hasOwn(inboxes, branch.slug)) {
      const kind = branch.slug as keyof typeof inboxes;
      sources.push({ id: kind, branch, kind, ...inboxes[kind] });
    }
    for (const pipeline of pipelines.filter(item => item.branch_id === branch.id)) {
      sources.push({ id: pipeline.id, branch, kind: 'pipeline', pipeline, label: pipeline.name, icon: Target });
    }
  }
  const uncovered = branches.filter(branch => !sources.some(source => source.branch.id === branch.id));
  return { sources, uncovered };
}

interface Props {
  branches: BranchInfo[];
  onDirtyChange?: (dirty: boolean) => void;
  children: (branch: BranchInfo, pipeline: LeadPipeline) => React.ReactNode;
}

const LeadSources: React.FC<Props> = ({ branches, onDirtyChange, children }) => {
  const [pipelines, setPipelines] = useState<LeadPipeline[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState('');
  const dirty = useRef(false);
  const markDirty = useCallback((value: boolean) => {
    dirty.current = value;
    onDirtyChange?.(value);
  }, [onDirtyChange]);

  useEffect(() => {
    let live = true;
    setState('loading');
    fetchPipelines(branches.map(branch => branch.id)).then(rows => {
      if (!live) return;
      setPipelines(rows);
      setState('ready');
    }).catch(() => { if (live) setState('failed'); });
    return () => { live = false; };
  }, [branches, retry]);

  const { sources, uncovered } = leadSources(branches, pipelines);
  // Keep the existing CRM landing view for combined scopes. Open only one inbox at a time.
  const active = sources.find(source => source.id === selected)
    ?? (branches.length === 1 ? sources[0] : sources.find(source => source.kind === 'pipeline'))
    ?? (state !== 'loading' ? sources[0] : undefined);

  function choose(id: string) {
    if (active?.id === id) return;
    if (dirty.current && !window.confirm('Discard unsaved follow-up changes?')) return;
    setSelected(id);
  }

  return (
    <div className="space-y-5 text-slate-900">
      <div className="space-y-3">
        <h1 className="text-2xl font-black tracking-tight">Leads</h1>
        {!branches.length ? <p>Select a branch to view leads.</p> : <>
          {state === 'loading' && <p role="status" className="text-sm text-slate-600">Checking sales pipelines…</p>}
          {state === 'failed' && <p role="alert" className="text-sm text-rose-800">
            Could not check sales pipelines. <button type="button" className="font-bold underline" onClick={() => {
              setSelected(active?.id ?? '');
              setRetry(value => value + 1);
            }}>Try again</button>
          </p>}
          {sources.length > 1 && (
            <div role="group" aria-label="Lead sources" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {sources.map(({ id, branch, label, icon: Icon }) => (
                <button key={id} type="button" aria-pressed={id === active?.id} onClick={() => choose(id)}
                  className={`flex items-center gap-3 rounded-xl border p-3 text-left focus-visible:outline-2 focus-visible:outline-emerald-700 ${id === active?.id ? 'border-emerald-600 bg-emerald-50 text-emerald-950' : 'border-slate-200 bg-white hover:border-emerald-500'}`}>
                  <Icon size={19} aria-hidden="true" className="shrink-0 text-emerald-700" />
                  <span className="min-w-0 break-words"><span className="block text-sm font-bold">{branch.name}</span>
                    <span className="block text-xs text-slate-600">{label}</span></span>
                  {id === active?.id && <CheckCircle2 aria-hidden="true" size={16} className="ml-auto shrink-0 text-emerald-700" />}
                </button>
              ))}
            </div>
          )}
          {state === 'ready' && uncovered.length > 0 && (sources.length ? (
            <details className="text-sm text-slate-600">
              <summary className="cursor-pointer">{uncovered.length} selected {uncovered.length === 1 ? 'branch has' : 'branches have'} no lead source here</summary>
              <p className="mt-1">{uncovered.map(branch => branch.name).join(', ')}</p>
            </details>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-6">
              <h2 className="font-bold">No lead source connected for {uncovered.map(branch => branch.name).join(', ')}</h2>
              <p className="mt-2 text-sm text-slate-600">Inquiries from these branches may still be arriving elsewhere. Select another branch to review its inbox.</p>
            </div>
          ))}
        </>}
      </div>
      {active?.kind === 'pipeline' && children(active.branch, active.pipeline)}
      {active?.kind === 'sweetwater-technology' && <SweetwaterLeads embedded onDirtyChange={markDirty} />}
      {active?.kind === 'spectiq' && <InboundLeads />}
      {active?.kind === 'frontageiq' && <FrontageLeads />}
    </div>
  );
};

export default LeadSources;
