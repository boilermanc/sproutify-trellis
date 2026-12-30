import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { activeIdentity, type MetaOptions, type trellisPages } from '../services/metaConnectionService';

interface Props {
  page: typeof trellisPages[number];
  options: MetaOptions;
  busy: boolean;
  consent: boolean;
  setConsent: (checked: boolean) => void;
  onBegin: () => void;
  onDisable: () => void;
  verified: boolean;
  disabled: boolean;
  onDone: () => void;
}

const action = 'min-h-11 rounded-xl px-4 py-2 font-bold disabled:opacity-50';

export default function FacebookPublishingAccess({
  page, options, busy, consent, setConsent, onBegin, onDisable, verified, disabled, onDone,
}: Props) {
  const [confirmDisable, setConfirmDisable] = useState(false);
  const binding = options.bindings[0];
  const active = activeIdentity(binding);

  return <div className="space-y-4 text-sm leading-6 text-slate-700">
    <div className="space-y-1 rounded-2xl bg-slate-50 p-4">
      <p className="break-words font-bold text-slate-900">{page.pageName} · Page ID {page.pageId}</p>
      <p className="break-words">{page.appLabel} · App ID {page.appId}</p>
      <p role="status" className={active ? 'font-bold text-emerald-800' : 'font-bold text-slate-700'}>
        {active ? 'Publishing access active until ' + new Date(binding.expiresAt!).toLocaleString()
          : disabled ? 'Publishing access disabled in Trellis.' : 'Publishing access is off.'}
      </p>
    </div>
    {verified && active && <p role="status" className="rounded-xl bg-emerald-50 p-3 font-bold text-emerald-900">
      Publishing access verified. No post was approved, scheduled or sent.
    </p>}
    {active && confirmDisable ? <div className="space-y-3 rounded-xl bg-amber-50 p-4 text-amber-950">
      <p className="font-bold">Disable publishing for {page.pageName} in Trellis?</p>
      <p>This removes Trellis publishing access for this Page. Read access and existing posts stay unchanged. Manage permissions in Meta separately.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={action + ' bg-rose-700 text-white'} disabled={busy} onClick={onDisable}>Confirm disable</button>
        <button type="button" className={action} disabled={busy} onClick={() => setConfirmDisable(false)}>Cancel</button>
      </div>
    </div> : <>
      {!verified && <>
        <p>Meta’s manage posts permission allows creating, editing and deleting Page posts. Trellis only creates a post after separate review and explicit approval. Connecting this Page never queues or sends a post.</p>
        <p className="break-words font-mono text-xs">{options.scopes.join(' · ')}</p>
        <p className="rounded-xl bg-amber-50 p-3 text-amber-950">
          Choose <strong>Current Pages only</strong> and select only <strong>{page.pageName}</strong>. Stop if another Page is selected, Meta asks for additional permissions or you need to remove existing access.
        </p>
        <label className="flex min-h-11 items-start gap-3 font-semibold">
          <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-emerald-700" disabled={busy} checked={consent}
            onChange={event => setConsent(event.target.checked)} />
          <span className="min-w-0 break-words">I authorize {page.appLabel} to request publishing access only for {page.pageName} ({page.pageId}).</span>
        </label>
      </>}
      <div className="flex flex-wrap items-center gap-2">
        {!verified && <button type="button" className={action + ' bg-emerald-700 text-white'} disabled={!consent || busy}
          onClick={() => { if (consent && !busy) onBegin(); }}>
          <ShieldCheck aria-hidden="true" size={16} className="mr-2 inline" />
          {active ? 'Renew publishing access' : 'Continue to Meta for publishing'}
        </button>}
        {active && <button type="button" className={action + ' text-rose-800'} disabled={busy}
          onClick={() => { setConsent(false); setConfirmDisable(true); }}>Disable publishing access</button>}
        <button type="button" className={action + ' border border-slate-300'} disabled={busy} onClick={onDone}>Done</button>
      </div>
    </>}
  </div>;
}
