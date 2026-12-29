import { useEffect, useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { supabase } from '../../lib/supabase';

const statuses = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved' };
type ParcelReview = {
  id: string;
  name: string;
  email: string;
  message: string;
  created_at: string;
  status: keyof typeof statuses;
};
type ReviewPage = { leads: ParcelReview[]; hasMore: boolean };
const button = 'min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold disabled:opacity-50';

export default function FrontageLeads() {
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [page, setPage] = useState<ReviewPage | null>(null);
  const [error, setError] = useState('');
  const loading = !page && !error;
  useEffect(() => {
    let live = true;
    setPage(null);
    setError('');
    async function load() {
      const { data, error } = await supabase.functions.invoke<ReviewPage>('frontageiq-inbound-leads', { body: { offset } });
      if (!live) return;
      if (error?.context?.status === 403) {
        setError('This inbox requires an active Trellis owner or admin account with the same verified email as a FrontageIQ support admin.');
      } else if (error || !data || !Array.isArray(data.leads) || typeof data.hasMore !== 'boolean') {
        setError('The parcel review feed is unavailable. Check the FrontageIQ support inbox for requests.');
      } else {
        setPage(data);
      }
    }
    void load().catch(() => { if (live) setError('Could not load parcel reviews. Please try again.'); });
    return () => { live = false; };
  }, [offset, refresh]);

  return (
    <section aria-labelledby="parcel-title" className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="parcel-title" className="text-xl font-black">FrontageIQ parcel reviews</h2>
        <button className={button} type="button" disabled={loading} onClick={() => setRefresh(value => value + 1)}>
          <RefreshCw size={15} aria-hidden="true" className="mr-1 inline" /> Refresh
        </button>
      </header>
      <p className="text-sm text-slate-600">Review requests from the parcel form. Update their status in the{' '}
        <a className="font-bold text-emerald-800 underline" href="https://frontageiq.com/admin/" target="_blank" rel="noopener noreferrer">
          FrontageIQ support inbox <ExternalLink size={14} className="inline" aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span>
        </a>.
      </p>
      {loading && <p role="status">Loading parcel reviews…</p>}
      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
      {page && (!page.leads.length ? <p>No parcel review requests on this page.</p> : (
        <ul className="divide-y divide-slate-200">
          {page.leads.map(lead => (
            <li key={lead.id} className="space-y-2 break-words py-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="min-w-0 text-base font-bold">{lead.name}</h3>
                <span className="rounded-full bg-slate-100 px-3 py-1 font-semibold">{statuses[lead.status]}</span>
              </div>
              <p>{lead.email}</p>
              <p className="text-slate-600">{new Date(lead.created_at).toLocaleString()} · Ticket {lead.id}</p>
              <details>
                <summary className="cursor-pointer font-bold text-emerald-800">Review request</summary>
                <p className="mt-2 whitespace-pre-wrap">{lead.message}</p>
              </details>
            </li>
          ))}
        </ul>
      ))}
      {(offset > 0 || page?.hasMore) && <nav aria-label="Parcel review pages" className="flex gap-3">
        <button type="button" className={button} disabled={loading || offset === 0} onClick={() => setOffset(value => value - 25)}>Newer reviews</button>
        <button type="button" className={button} disabled={loading || !page?.hasMore} onClick={() => setOffset(value => value + 25)}>Older reviews</button>
      </nav>}
    </section>
  );
}
