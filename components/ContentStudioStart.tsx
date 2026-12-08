import { GitBranch } from 'lucide-react';
import type { ViewState } from '../types';
import { ContentStudioExample } from './ContentStudioExample';
import { CONTENT_STUDIO_GUIDES } from './contentStudioGuides';

export default function ContentStudioStart({ view, title, nextAction, branchesAvailable }: {
  view: ViewState;
  title: string;
  nextAction: string;
  branchesAvailable: boolean;
}) {
  const guide = CONTENT_STUDIO_GUIDES[view];
  const Icon = guide?.icon || GitBranch;

  return (
    <section className="mx-auto max-w-5xl rounded-2xl border border-slate-200 bg-white p-5 sm:p-7">
      <div className="flex items-center gap-4">
        <div className="inline-flex shrink-0 rounded-2xl bg-emerald-50 p-3 text-emerald-700"><Icon size={28} aria-hidden="true" /></div>
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-emerald-700">Content Studio</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">{title}</h1>
        </div>
      </div>
      <div className="mt-5 grid items-start gap-5 xl:grid-cols-2 xl:grid-rows-[auto_1fr] xl:gap-x-8">
        {guide && <p className="text-base leading-7 text-slate-600 xl:col-start-1 xl:row-start-1">{guide.description}</p>}
        <div className="min-w-0 xl:col-start-2 xl:row-span-2 xl:row-start-1">
          <ContentStudioExample view={view} />
        </div>
        <div className="min-w-0 border-t border-slate-100 pt-4 xl:col-start-1 xl:row-start-2">
          <h2 className="text-lg font-bold text-slate-900">Choose a branch to begin</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">{nextAction}</p>
          {branchesAvailable ? (
            <button type="button" onClick={() => document.getElementById('studio-branch-picker')?.click()} className="mt-4 min-h-11 rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-800">Choose branch</button>
          ) : (
            <p role="status" className="mt-4 text-sm text-slate-600">No active branches are available yet. Add or enable a branch in Branches to get started.</p>
          )}
          {guide && (
            <details className="mt-4 border-t border-slate-100 pt-1">
              <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-semibold text-slate-700">How it works</summary>
              <ol className="mb-2 list-inside list-decimal space-y-1 text-sm leading-6 text-slate-700">
                {guide.steps.map(step => <li key={step}>{step}</li>)}
              </ol>
              <p className="text-sm leading-6 text-slate-600">{guide.example}</p>
            </details>
          )}
        </div>
      </div>
    </section>
  );
}
