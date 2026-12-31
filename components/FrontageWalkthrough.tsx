import React from 'react';
import { ExternalLink } from 'lucide-react';
import type { walkthroughFor } from '../services/autopilot/frontage.ts';
import { dollars, margin } from '../services/autopilot/frontageIssues.ts';

type Scenario = NonNullable<ReturnType<typeof walkthroughFor>>['scenario'];

export default function FrontageWalkthrough({ scenario }: { scenario: Scenario }) {
  const { before, after, beforeUrl, afterUrl } = scenario;
  const rows = [
    [scenario.label, scenario.from, scenario.to],
    ['Pretax profit', dollars(before.profit), dollars(after.profit)],
    ['Margin', margin(before.margin), margin(after.margin)],
  ];
  return (
    <section className="min-w-0 rounded-xl border border-trellis-line px-3 text-sm sm:col-start-2 sm:px-4">
      <h3 className="pt-3 font-bold">FrontageIQ · Hypothetical four-lot purchase</h3>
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
      <div className="flex flex-wrap gap-x-5 border-t border-trellis-line">
        {[[beforeUrl, 'Open starting case'], [afterUrl, 'Open changed case']].map(([url, label]) => (
          <a key={url} href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
            className="inline-flex min-h-11 items-center gap-1 font-semibold text-trellis-brand underline underline-offset-2">
            {label} <ExternalLink size={14} aria-hidden="true" />
            <span className="sr-only"> in FrontageIQ in a new tab</span>
          </a>
        ))}
      </div>
    </section>
  );
}
