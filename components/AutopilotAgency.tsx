import React from 'react';
import { Columns2, ShieldAlert } from 'lucide-react';
import { REVIEW_BRANDS, reviewOrigin, type ReviewSnapshot } from '../services/autopilot/review.ts';
import type { AgencySnapshot, AgencyTrace } from '../services/autopilot/agency.ts';
import AutopilotReviewCard, { groupReviewItems } from './AutopilotReviewCard';

function Rankings({ trace, stage }: { trace: AgencyTrace; stage: 'ideas' | 'drafts' }) {
  const ideas = stage === 'ideas';
  const labels = ideas ? ['Audience', 'Brand', 'Originality'] : ['Hook', 'Voice', 'Value'];
  const selected = ideas ? trace.idea : trace.draft;
  return (
    <section className="min-w-0">
      <h4 className="tr-label mb-2">{ideas ? 'Five ideas' : 'Three approaches'}</h4>
      <ol className="space-y-2">
        {trace[stage].map((row, index) => (
          <li key={index} className={'rounded-lg border p-3 ' + (selected === index
            ? 'border-emerald-200 bg-emerald-50' : 'border-trellis-line bg-white')}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{index + 1}. {row.label}</span>
              {selected === index && <strong className="text-xs text-emerald-800">Selected</strong>}
              {!row.eligible && <strong className="text-xs text-amber-900">Excluded</strong>}
            </div>
            <p className="my-1 text-xs tabular-nums text-slate-600">
              {labels.map((name, i) => name + ' ' + row.scores[i]).join(' · ')}
            </p>
            <p className="text-slate-700">{row.reason}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function WhyThisPost({ trace }: { trace: AgencyTrace }) {
  return (
    <details className="min-w-0 rounded-xl border border-trellis-line bg-white px-4 text-sm [overflow-wrap:anywhere] sm:col-start-2">
      <summary className="cursor-pointer py-3 font-semibold text-trellis-brand">
        Why this post? <span className="ml-1 font-normal text-slate-600">Editorial score {trace.score}/100</span>
      </summary>
      <p className="mb-2 border-l-2 border-emerald-500 pl-3 leading-relaxed">{trace.editor}</p>
      <p className="mb-4 text-xs leading-relaxed text-trellis-muted">
        The score averages hook, voice and value for the chosen draft. Evidence and originality checks can exclude a high-scoring alternative.
      </p>
      <div className="grid gap-4 pb-4 xl:grid-cols-2">
        <Rankings trace={trace} stage="ideas" />
        <Rankings trace={trace} stage="drafts" />
      </div>
    </details>
  );
}

export function AgencySummary({ agency, compare }: {
  agency: AgencySnapshot; compare?: () => void;
}) {
  const { status, usage, traces, mode } = agency;
  const held = Object.entries(traces).flatMap(([brand, value]) =>
    'hold' in value ? [{ brand, reason: value.hold }] : []);
  const count = Object.keys(traces).length - held.length;
  return (
    <section className="tr-card rounded-2xl p-4 text-sm" aria-label="Editorial run">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-bold">{mode === 'daily' ? 'Phase 5 editorial review' : 'Phase 5 comparison'}</h2>
          <p className="mt-1 text-trellis-muted">
            {status === 'finished' ? count + (count === 1 ? ' brand selected' : ' brands selected') +
              ' · ' + held.length + ' held' : status === 'failed'
              ? 'Editorial review did not finish.' : 'Editorial review in progress. Refresh to see results.'}
            {usage && <span className="tabular-nums"> · {status === 'finished' ? '' : 'Reserved up to '}
              {usage.calls} Gemini calls · ${(usage.estimatedMicros / 1_000_000).toFixed(6)} estimated</span>}
          </p>
        </div>
        {mode === 'comparison' && status === 'finished' && compare &&
          <button type="button" onClick={compare} className="tr-btn-primary rounded-lg px-4 py-2">
            <Columns2 size={16} /> Compare drafts
          </button>}
      </div>
      {mode === 'daily' && held.length > 0 && (
        <ul className="mt-3 space-y-1 rounded-lg bg-amber-50 p-3 text-amber-950 [overflow-wrap:anywhere]">
          {held.map(({ brand, reason }) => <li key={brand}><strong>{REVIEW_BRANDS[brand]}</strong> · {reason}</li>)}
        </ul>
      )}
    </section>
  );
}

export function AgencyComparison({ agency, snapshot, brand }: {
  agency: AgencySnapshot; snapshot: ReviewSnapshot; brand: string;
}) {
  if (agency.day !== snapshot.day || agency.mode !== 'comparison' || agency.status !== 'finished') return null;
  const slugs = Object.keys(REVIEW_BRANDS).filter(slug => (!brand || brand === slug) && agency.traces[slug]);
  const originals = snapshot.items.filter(item => reviewOrigin(item) === 'fresh');
  const column = (slug: string, label: 'Morning draft' | 'Phase 5') => {
    const source = label === 'Phase 5' ? agency.items : originals;
    const items = source.filter(row => row.brand === slug).sort((a, b) => a.channel.localeCompare(b.channel));
    if (!items.length) return <p className="tr-empty rounded-xl">No {label.toLowerCase()} available.</p>;
    return groupReviewItems(items).map(group => <AutopilotReviewCard key={group[0].id} comparison={label}
      items={group} day={agency.day} />);
  };

  return (
    <div className="space-y-8">
      {!slugs.length && <p className="tr-empty rounded-xl">No comparison for this brand.</p>}
      {slugs.map(slug => {
        const trace = agency.traces[slug];
        return <section key={slug} aria-label={REVIEW_BRANDS[slug] + ' comparison'} className="space-y-3">
          <h2 className="tr-section-title">{REVIEW_BRANDS[slug]}</h2>
          <div className="grid min-w-0 gap-3 md:grid-cols-2">
            <div className="min-w-0 space-y-3">{column(slug, 'Morning draft')}</div>
            {'hold' in trace ? <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-950 [overflow-wrap:anywhere]">
              <ShieldAlert size={18} className="mt-0.5 shrink-0" />
              <div><h3 className="font-bold">Phase 5 held this idea</h3><p className="mt-2 text-sm">{trace.hold}</p></div>
            </div> : <div className="min-w-0 space-y-3">{column(slug, 'Phase 5')}</div>}
          </div>
          {!('hold' in trace) && <WhyThisPost trace={trace} />}
        </section>;
      })}
    </div>
  );
}
