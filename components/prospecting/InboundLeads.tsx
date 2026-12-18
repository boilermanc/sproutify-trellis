import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

const stages = {
  new: 'New',
  contacted: 'Contacted',
  demo_booked: 'Demo booked',
  closed: 'Closed',
};
type Stage = keyof typeof stages;
type Lead = {
  id: string;
  consented_at: string;
  name: string;
  company_name: string | null;
  inspector_count: string | null;
  email: string | null;
  phone: string | null;
  board: string | null;
  status: 'subscribed' | 'unsubscribed';
  form: 'demo-request-v1' | 'landing_early_access';
};
type LeadPage = { leads: Lead[]; hasMore: boolean };

export default function InboundLeads() {
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [page, setPage] = useState<LeadPage | null>(null);
  const [followups, setFollowups] = useState<Record<string, Stage>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setSaveError('');
    async function load() {
      const { data, error } = await supabase.functions.invoke<LeadPage>('spectiq-inbound-leads', { body: { offset } });
      if (error || !data) throw new Error('Could not load SpectIQ website leads.');
      const ids = data.leads.map(lead => lead.id);
      const result = ids.length
        ? await supabase.from('spectiq_inbound_lead_followups').select('signup_id,stage').in('signup_id', ids)
        : { data: [], error: null };
      if (result.error) throw new Error('Could not load follow-up statuses.');
      if (!active) return;
      setFollowups(Object.fromEntries((result.data ?? []).map(row => [row.signup_id, row.stage as Stage])));
      setPage(data);
    }
    void load().catch((reason: Error) => {
      if (active) setError(reason.message);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [offset, refresh]);

  async function saveStage(id: string, stage: Stage) {
    setSaving(id);
    setSaveError('');
    try {
      const { error } = await supabase.from('spectiq_inbound_lead_followups')
        .upsert({ signup_id: id, stage, updated_at: new Date().toISOString() });
      if (error) throw error;
      setFollowups(previous => ({ ...previous, [id]: stage }));
    } catch {
      setSaveError('Could not save the follow-up status. Try again.');
    } finally {
      setSaving(null);
    }
  }

  return (
    <section className="mt-5 rounded-sm border border-slate-200 bg-white p-5" aria-labelledby="inbound-leads-title">
      <div className="flex items-center justify-between gap-3">
        <h2 id="inbound-leads-title" className="text-xl font-black text-slate-900">Inbound website leads</h2>
        <button type="button" className="rounded-sm border px-3 py-2" disabled={loading || saving !== null}
          onClick={() => setRefresh(value => value + 1)}>Refresh leads</button>
      </div>
      {loading && <p role="status" className="mt-4">Loading website leads…</p>}
      {error && <p role="alert" className="mt-4 text-rose-700">{error}</p>}
      {saveError && <p role="alert" className="mt-4 text-rose-700">{saveError}</p>}
      {!loading && !error && page && (
        <>
          {page.leads.length === 0 && <p className="mt-4 text-slate-600">No website leads on this page.</p>}
          <ul className="mt-3 divide-y divide-slate-200">
            {page.leads.map(lead => (
              <li key={lead.id} className="flex flex-wrap items-start justify-between gap-3 py-4">
                <div className="min-w-0 break-words">
                  <p className="font-bold text-slate-900">{lead.name}{lead.company_name && ' · ' + lead.company_name}</p>
                  <p className="text-sm text-slate-600">
                    {lead.form === 'demo-request-v1' ? 'Demo request' : 'Early access'}
                    {' · '}{new Date(lead.consented_at).toLocaleString()}
                    {lead.inspector_count && ' · Inspectors: ' + lead.inspector_count}
                    {lead.board && ' · Board: ' + lead.board}
                  </p>
                  <p className="text-sm text-slate-700">{[lead.email, lead.phone].filter(Boolean).join(' · ')}</p>
                  {lead.status === 'unsubscribed' && <p className="text-sm font-semibold text-slate-600">Unsubscribed from updates</p>}
                </div>
                <label className="grid gap-1 text-sm">
                  <span>Follow-up status<span className="sr-only"> for {lead.name}</span></span>
                  <select className="rounded-sm border border-slate-300 px-2 py-1"
                    value={followups[lead.id] ?? 'new'} disabled={saving !== null}
                    onChange={event => void saveStage(lead.id, event.currentTarget.value as Stage)}>
                    {Object.entries(stages).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      {(offset > 0 || page) && (
        <nav aria-label="Lead pages" className="mt-3 flex gap-4">
          <button type="button" disabled={offset === 0 || loading || saving !== null} className="underline disabled:text-slate-400"
            onClick={() => setOffset(value => value - 50)}>Newer leads</button>
          <button type="button" disabled={loading || !!error || !page?.hasMore || saving !== null} className="underline disabled:text-slate-400"
            onClick={() => setOffset(value => value + 50)}>Older leads</button>
        </nav>
      )}
    </section>
  );
}
