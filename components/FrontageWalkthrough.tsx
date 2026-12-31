import React from 'react';
import { ExternalLink } from 'lucide-react';
import type { walkthroughFor } from '../services/autopilot/frontage.ts';
import { dollars, margin } from '../services/autopilot/frontageIssues.ts';

type Walkthrough = NonNullable<ReturnType<typeof walkthroughFor>>;
const screenLabels = { review: 'Review', hold: 'Hold', size: 'Size only' };

export default function FrontageWalkthrough({ walk }: { walk: Walkthrough }) {
  const { parcel } = walk;
  const scenario = parcel.kind === 'review' ? walk.scenario : null;
  const links = scenario
    ? [[scenario.beforeUrl, 'Open starting case'], [scenario.afterUrl, 'Open changed case']]
    : [[parcel.url, 'Open parcel in FrontageIQ']];
  return (
    <section aria-label="FrontageIQ parcel screen" className="min-w-0 rounded-xl border border-trellis-line px-3 text-sm sm:col-start-2 sm:px-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pt-3">
        <h3 className="text-base font-bold">{parcel.title}</h3>
        <span className={'rounded-md px-2 py-1 text-xs font-semibold ' +
          (scenario ? 'bg-sky-50 text-sky-900' : 'bg-amber-50 text-amber-900')}>
          Parcel screen · {screenLabels[parcel.kind]}
        </span>
      </div>
      <dl className="my-3 grid gap-x-4 gap-y-1 leading-relaxed text-slate-700 md:grid-cols-[auto_1fr]">
        <dt className="font-semibold">Site details</dt>
        <dd>{parcel.reason}</dd>
        <dt className="font-semibold">Check next</dt>
        <dd>{parcel.check}</dd>
      </dl>
      {scenario ? <Comparison scenario={scenario} /> : (
        <p className="mb-3 font-semibold text-amber-900">Resolve the site questions before modeling a purchase.</p>
      )}
      <div className="flex flex-wrap gap-x-5 border-t border-trellis-line">
        {links.map(([url, label]) => (
          <a key={url} href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
            className="inline-flex min-h-11 items-center gap-1 font-semibold text-trellis-brand underline underline-offset-2">
            {label} <ExternalLink size={14} aria-hidden="true" />
            <span className="sr-only">{scenario ? ' in FrontageIQ' : ''} in a new tab</span>
          </a>
        ))}
      </div>
    </section>
  );
}

function Comparison({ scenario }: { scenario: NonNullable<Walkthrough['scenario']> }) {
  const { before, after } = scenario;
  const rows = [
    [scenario.label, scenario.from, scenario.to],
    ['Pretax profit', dollars(before.profit), dollars(after.profit)],
    ['Margin', margin(before.margin), margin(after.margin)],
  ];
  return (
    <div className="border-t border-trellis-line pt-3">
      <h4 className="font-bold">Hypothetical purchase · {dollars(scenario.buy)}</h4>
      <p className="mt-1 text-trellis-muted">The model starts with {scenario.lots} proposed lots. Layout and prices are assumptions.</p>
      <table className="mt-2 w-full text-right text-xs tabular-nums sm:text-sm" aria-label="FrontageIQ calculation">
        <thead className="text-trellis-muted">
          <tr>
            <th scope="col" className="py-1 text-left font-medium">Measure</th>
            <th scope="col" className="pl-2 font-medium">Before</th>
            <th scope="col" className="pl-2 font-medium">After</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, start, end]) => (
            <tr key={name} className="border-t border-trellis-line">
              <th scope="row" className="py-1.5 text-left font-medium">{name}</th>
              <td className="pl-2">{start}</td>
              <td className="pl-2 font-bold text-trellis-brand">{end}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <details className="border-t border-trellis-line text-trellis-muted">
        <summary className="cursor-pointer py-3 font-semibold text-trellis-brand">How the numbers work</summary>
        <p>Subtract total costs from gross sales to get pretax profit. Divide profit by gross sales to get the margin.</p>
        <ul className="mt-2 space-y-1 tabular-nums">
          {[before, after].map((result, index) => (
            <li key={index}><strong>{index ? 'After' : 'Before'}</strong> · {dollars(result.gross)} − {dollars(result.cost)} = {dollars(result.profit)}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}
