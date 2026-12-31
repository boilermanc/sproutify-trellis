import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, FileText, ListChecks, Mail, Printer, RefreshCw } from 'lucide-react';
import { fetchNightlyQueue, reviewNightlyItem, type NightlyItem, type NightlyQueue, type ReviewAction } from '../services/sweetwaterNightly';
import './SweetwaterNightly.css';

type Props = {
  onDirtyChange: (dirty: boolean) => void;
  addToast?: (message: string, type: 'success' | 'error') => void;
};

const folders = {pending: 'To review', approved: 'Approved', archived: 'Archive'};
type Folder = keyof typeof folders;
const folderOf = ({status}: NightlyItem): Folder => status === 'dismissed' || status === 'suppressed' ? 'archived' : status;
const success = {
  save: 'Changes saved. The draft needs approval.',
  approve: 'Draft approved. No email sent.',
  dismiss: 'Prospect dismissed.',
  suppress: 'Business suppressed. The draft is hidden.',
};
const nightLabel = (night: string) => new Date(night + 'T12:00:00Z').toLocaleDateString('en-US', {
  timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric',
});

function RunSummary({run}: {run: NightlyQueue['run']}) {
  if (!run) return <p role="status">No nightly search recorded yet.</p>;
  // Compare Eastern calendar days, including the 23- and 25-hour DST days.
  const local = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date()).map(({type, value}) => [type, value]));
  const yesterday = new Date(Date.UTC(+local.year, +local.month - 1, +local.day - 1)).toISOString().slice(0, 10);
  const late = Number(local.hour) >= 6 && (run.night < yesterday || (run.night === yesterday && run.status !== 'completed'));
  return <div role="status" className="space-y-1">
    <h2 className="text-lg font-bold">
      {nightLabel(run.night)} · {{running: 'Searching', completed: 'Search complete', failed: 'Search failed'}[run.status]}
    </h2>
    <p className="text-sm text-slate-700">
      {run.checked} checked · {run.added} new {run.added === 1 ? 'draft' : 'drafts'} · {run.failed} failed
    </p>
    {run.error && <p className="text-sm font-semibold text-rose-800">{run.error}</p>}
    {late && <p className="text-sm font-semibold text-amber-900">Last night’s search did not finish. Check the nightly workflow.</p>}
  </div>;
}

function Report({item}: {item: NightlyItem}) {
  return <section className="sw-nightly-report space-y-5" aria-label="Customer report">
    <header className="border-b border-slate-200 pb-4">
      <p className="text-xs font-bold uppercase tracking-wider text-emerald-800">Sweetwater Technology · Website review</p>
      <h3 className="mt-2 text-2xl font-bold">{item.name}</h3>
      <p className="mt-1 text-sm text-slate-600">{item.domain} · {nightLabel(item.night)}</p>
    </header>
    <p className="leading-relaxed">{item.summary}</p>
    {item.findings.map((finding, index) => <section key={index} className="space-y-2">
      <h4 className="text-lg font-bold">{finding.title}</h4>
      <p>{finding.why}</p>
      <p className="border-l-2 border-emerald-600 pl-3"><strong>Recommendation</strong> · {finding.fix}</p>
    </section>)}
    <p className="border-t border-slate-200 pt-3 text-xs text-slate-600">
      This review covers publicly available website content at the time of the visit. Search and AI results can vary.
    </p>
  </section>;
}

function Evidence({item}: {item: NightlyItem}) {
  return <section className="space-y-4" aria-label="Technical evidence">
    <h3 className="text-lg font-bold">Website observations</h3>
    <dl className="space-y-3 text-sm">
      <div><dt className="font-semibold">Captured</dt><dd>{new Date(item.capturedAt).toLocaleString('en-US', {
        timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short',
      })} Eastern</dd></div>
      <div><dt className="font-semibold">Homepage</dt><dd>{item.website}</dd></div>
      {item.contactUrl && <div><dt className="font-semibold">Public inbox source</dt><dd>{item.contactUrl}</dd></div>}
      {item.findings.map((finding, index) => <div key={index}>
        <dt className="font-semibold">{finding.title}</dt>
        <dd className="mt-1 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 font-mono text-xs">{finding.evidence}</dd>
      </div>)}
    </dl>
  </section>;
}

function Review({item, busy, onDirtyChange, act, copy, showDraft, saveError}: {
  key?: string;
  item: NightlyItem;
  busy: boolean;
  onDirtyChange: Props['onDirtyChange'];
  act: (action: ReviewAction, subject: string, body: string) => void;
  copy: () => void;
  showDraft: boolean;
  saveError: string;
}) {
  const [view, setView] = useState<'report'|'evidence'|'draft'>(showDraft ? 'draft' : 'report');
  const [subject, setSubject] = useState(item.subject);
  const [body, setBody] = useState(item.body);
  const dirty = subject !== item.subject || body !== item.body;
  const valid = !!subject.trim() && !!body.trim() && subject.length <= 150 && body.length <= 4000;
  const active = item.status === 'pending' || item.status === 'approved';
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);

  return <article aria-label={item.name} className="min-w-0 rounded-2xl border border-slate-200 bg-white">
    <div className="tr-tabs flex-wrap rounded-t-2xl" role="group" aria-label="Review sections">
      {([['report', 'Customer report', FileText], ['evidence', 'Evidence', ListChecks], ['draft', 'Email draft', Mail]] as const)
        .map(([key, label, Icon]) => (key !== 'draft' || active) && <button key={key} aria-pressed={view === key}
          className={`tr-tab px-3 ${view === key ? 'tr-tab-active' : ''}`} onClick={() => setView(key)}>
          <Icon size={16} aria-hidden="true" />{label}{key === 'draft' && dirty ? ' •' : ''}
        </button>)}
    </div>
    <div className="space-y-5 p-4 sm:p-6">
      {view !== 'report' && <h3 className="text-xl font-bold">{item.name}</h3>}
      <div hidden={view !== 'report'}><Report item={item} /></div>
      {view === 'report' && <button className="tr-btn-ghost rounded-xl" onClick={() => window.print()}>
        <Printer size={16} aria-hidden="true" />Print or save PDF
      </button>}
      {view === 'evidence' && <Evidence item={item} />}
      {view === 'draft' && active && <fieldset disabled={busy} className="min-w-0 space-y-4 text-sm">
        <p><strong>To</strong> · {item.email}</p>
        <p className="text-slate-600">Verify the business, recipient and report before using this draft manually.</p>
        <label className="block font-semibold">Subject
          <input className="tr-input mt-1 rounded-lg font-normal" maxLength={150} value={subject} onChange={event => setSubject(event.target.value)} />
        </label>
        <label className="block font-semibold">Email body
          <textarea rows={12} className="tr-input mt-1 rounded-lg font-normal leading-relaxed" maxLength={4000} value={body} onChange={event => setBody(event.target.value)} />
        </label>
        <p role="status" className="text-slate-600">
          {!valid ? 'Enter a subject and a message.' : dirty ? 'Unsaved changes. Saving requires a new approval.' :
            item.status === 'approved' ? 'Approved for manual use. No email sent.' : 'Approval records this recipient and exact text. Nothing will be sent.'}
        </p>
        {dirty && saveError && <p role="alert" className="rounded-lg bg-amber-50 p-3 font-semibold text-amber-900">{saveError}</p>}
        <div className="flex flex-wrap gap-2">
          {dirty && <>
            <button className="tr-btn-primary rounded-xl" disabled={!valid} onClick={() => act('save', subject, body)}>Save draft</button>
            <button className="tr-btn-ghost rounded-xl" onClick={() => { setSubject(item.subject); setBody(item.body); }}>Discard edits</button>
          </>}
          {!dirty && item.status === 'pending' && <button className="tr-btn-primary rounded-xl" disabled={!valid}
            onClick={() => act('approve', subject, body)}><Check size={16} aria-hidden="true" />Approve draft</button>}
          {!dirty && item.status === 'approved' && <button className="tr-btn-primary rounded-xl" disabled={!valid}
            onClick={copy}><Copy size={16} aria-hidden="true" />Copy approved email</button>}
        </div>
      </fieldset>}
      {item.status !== 'suppressed' && <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-4">
        {active && <button className="tr-btn-ghost rounded-xl" disabled={busy || dirty} onClick={() => {
          if (window.confirm(`Dismiss ${item.name} and archive this draft?`)) act('dismiss', item.subject, item.body);
        }}>Dismiss</button>}
        <button className="tr-btn-ghost rounded-xl text-rose-800" disabled={busy || dirty} onClick={() => {
          if (window.confirm(`Permanently exclude ${item.name} from future prospecting and hide the draft?`)) act('suppress', item.subject, item.body);
        }}>Suppress business</button>
      </div>}
    </div>
  </article>;
}

export function SweetwaterNightly({onDirtyChange, addToast}: Props) {
  const [queue, setQueue] = useState<NightlyQueue | null>(null);
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [folder, setFolder] = useState<Folder>('pending');
  const [selectedId, setSelectedId] = useState('');
  const [draftId, setDraftId] = useState('');
  const [dirty, setDirty] = useState(false);
  const lock = useRef(false);
  const live = useRef(false);
  const markDirty = useCallback((value: boolean) => {
    if (!value) setSaveError('');
    setDirty(value);
    onDirtyChange(value);
  }, [onDirtyChange]);

  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  useEffect(() => {
    let active = true;
    fetchNightlyQueue().then(result => { if (active) setQueue(result); }).catch(reason => {
      if (active) setError(reason instanceof Error ? reason.message : 'Couldn’t load the review queue.');
    });
    return () => { active = false; };
  }, [refresh]);

  const rows = queue?.items.filter(item => folderOf(item) === folder) ?? [];
  const selected = rows.find(row => row.id === selectedId) ?? rows[0];
  function leave() {
    if (busy || (dirty && !window.confirm('Discard unsaved draft changes?'))) return false;
    markDirty(false);
    setDraftId('');
    return true;
  }
  function reload() {
    if (!leave()) return;
    setQueue(null);
    setError('');
    setRefresh(value => value + 1);
  }
  async function review(action: ReviewAction | 'copy', subject = '', body = '') {
    if (!selected || lock.current) return;
    lock.current = true;
    setBusy(true);
    setSaveError('');
    try {
      if (action !== 'copy') await reviewNightlyItem(selected, action, subject, body);
      if (!live.current) return;
      const fresh = await fetchNightlyQueue();
      if (!live.current) return;
      const current = fresh.items.find(item => item.id === selected.id);
      setQueue(fresh);
      markDirty(false);
      if (action === 'copy') {
        // Check once more in case another session revised or suppressed this business.
        if (current?.status !== 'approved' || current.revision !== selected.revision ||
          current.email !== selected.email || current.subject !== selected.subject || current.body !== selected.body) {
          addToast?.('Approval changed. Review the latest draft first.', 'error');
          return;
        }
        try {
          await navigator.clipboard.writeText(`To: ${current.email}\nSubject: ${current.subject}\n\n${current.body}`);
          if (live.current) addToast?.('Approved email copied.', 'success');
        } catch {
          if (live.current) addToast?.('Clipboard unavailable. Select the approved text to copy it.', 'error');
        }
      } else {
        if (current && (action === 'save' || action === 'approve')) {
          setFolder(folderOf(current));
          setSelectedId(current.id);
          setDraftId(current.id);
        }
        addToast?.(success[action], 'success');
      }
    } catch (reason) {
      if (!live.current) return;
      if (action === 'save') {
        // A lost response may mean the edit already took effect. Only preserve
        // unsaved text if a new authorized read confirms the original version.
        const verified = await fetchNightlyQueue().catch(() => null);
        if (!live.current) return;
        const original = verified?.items.find(row => row.id === selected.id);
        if (verified && original && (original.status === 'pending' || original.status === 'approved') &&
            original.status === selected.status && original.revision === selected.revision &&
            original.email === selected.email && original.subject === selected.subject && original.body === selected.body) {
          const warning = 'The draft was not saved. Your edits are still here. Try saving again.';
          setQueue(verified);
          setSelectedId(original.id);
          setSaveError(warning);
          addToast?.(warning, 'error');
          return;
        }
      }
      const message = reason instanceof Error ? reason.message : 'Couldn’t verify the latest review. Refresh to try again.';
      setQueue(null);
      markDirty(false);
      setError(message);
      addToast?.(message, 'error');
    } finally {
      lock.current = false;
      if (live.current) setBusy(false);
    }
  }

  return <section aria-label="Local prospect review" className="space-y-5 [overflow-wrap:anywhere]">
    <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
      <div className="space-y-2">
        <p className="text-xs font-bold uppercase tracking-wider text-emerald-800">Nightly review · Eastern time</p>
        {queue && <RunSummary run={queue.run} />}
        <p className="text-sm text-slate-600">Cumming and Forsyth County, GA · Drafts only. Trellis never sends these emails.</p>
        <p className="text-xs text-slate-500">Business discovery · Overture Maps Foundation</p>
      </div>
      <button disabled={busy || (!queue && !error)} onClick={reload} className="tr-btn-ghost rounded-xl">
        <RefreshCw size={16} aria-hidden="true" />Refresh
      </button>
    </header>
    {error ? <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-900">{error}</p> :
      !queue ? <p role="status">Loading prospect reviews…</p> : <>
        <div role="group" aria-label="Review status" className="flex flex-wrap gap-2">
          {(Object.keys(folders) as Folder[]).map(key => <button key={key} aria-pressed={folder === key} disabled={busy}
            className={`${key === folder ? 'tr-btn-primary' : 'tr-btn-ghost'} rounded-xl px-3`}
            onClick={() => { if (key !== folder && leave()) { setFolder(key); setSelectedId(''); } }}>
            {folders[key]} · {queue.items.filter(item => folderOf(item) === key).length}
          </button>)}
        </div>
        {folder !== 'pending' && <p className="text-sm text-slate-600">Showing the latest 100 reviews across Approved and Archive.</p>}
        {!selected ? <p className="tr-empty rounded-xl">{folder === 'pending' ? 'No drafts waiting for review.' : 'No prospects in this view.'}</p> :
          <div className="grid items-start gap-5 xl:grid-cols-[minmax(240px,1fr)_minmax(0,2.3fr)]">
            <label className="grid min-w-0 gap-1 text-sm font-semibold xl:hidden">Prospect
              <select className="tr-input min-w-0 rounded-xl" value={selected.id} disabled={busy}
                onChange={event => { if (leave()) setSelectedId(event.target.value); }}>
                {rows.map(row => <option key={row.id} value={row.id}>{row.name} · {nightLabel(row.night)} · {row.status}</option>)}
              </select>
            </label>
            <ul className="hidden max-h-[75vh] space-y-2 overflow-y-auto xl:block">
              {rows.map(row => <li key={row.id}>
                <button aria-pressed={row === selected} disabled={busy} onClick={() => { if (row !== selected && leave()) setSelectedId(row.id); }}
                  className={`w-full space-y-1 rounded-xl border p-4 text-left focus-visible:outline-offset-[-3px] ${row === selected ? 'border-emerald-600 bg-emerald-50' : 'border-slate-200 bg-white hover:border-slate-400'}`}>
                  <span className="block text-xs font-semibold text-slate-600">{nightLabel(row.night)} · {row.status}</span>
                  <span className="block font-bold">{row.name}</span>
                  <span className="block text-sm capitalize text-slate-600">{row.category}</span>
                </button>
              </li>)}
            </ul>
            <Review key={selected.id + ':' + selected.revision} item={selected} busy={busy} onDirtyChange={markDirty}
              showDraft={draftId === selected.id && folder !== 'archived'} saveError={saveError} act={review} copy={() => review('copy')} />
          </div>}
      </>}
  </section>;
}
