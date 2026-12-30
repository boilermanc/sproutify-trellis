import { Fragment, useEffect, useRef, useState } from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import { metaAdminService, validateAdminStatusForBranch, type MetaAdminClient, type MetaAdminStatus } from '../services/metaAdminService';

interface Props {
  branchId: string;
  branchSlug: string;
  client?: MetaAdminClient;
  onApproved: () => void;
}

const action = 'min-h-11 rounded-xl px-4 py-2 font-bold text-white disabled:bg-slate-200 disabled:text-slate-600';

export default function MetaAdminControls(props: Props) {
  return <Fragment key={JSON.stringify([props.branchId, props.branchSlug])}><Controls {...props} /></Fragment>;
}

function Controls({ branchId, branchSlug, client = metaAdminService, onApproved }: Props) {
  const [status, setStatus] = useState<MetaAdminStatus>();
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const mounted = useRef(false);
  const saving = useRef(false);

  useEffect(() => {
    let current = true;
    mounted.current = true;
    setBusy(true);
    setStatus(undefined);
    setError('');
    client.status(branchId).then(result => {
      if (current) setStatus(validateAdminStatusForBranch(result, branchSlug));
    }).catch(() => {
      if (current) setError('Could not load the app and Page. Check your administrator access and refresh status.');
    }).finally(() => { if (current) setBusy(false); });
    return () => {
      current = false;
      mounted.current = false;
    };
  }, [branchId, branchSlug, client, refresh]);

  async function save() {
    if (status?.state !== 'ready' || busy || saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      await client.approve(branchId, status);
      if (!mounted.current) return;
      setStatus(undefined);
      onApproved();
    } catch {
      if (!mounted.current) return;
      setStatus(undefined);
      setError('The change could not be confirmed. Refresh status and review the current setup before trying again.');
    } finally {
      saving.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return <section aria-label="Administrator setup" className="space-y-4 border-t border-slate-200 pt-4 text-sm leading-6 text-slate-700">
    <div className="flex flex-wrap items-center justify-between gap-x-2">
      <h3 className="flex items-center gap-2 font-bold text-slate-900">
        <ShieldCheck aria-hidden="true" size={18} className="text-emerald-700" />Administrator setup
      </h3>
      <button type="button" className="flex min-h-11 items-center gap-2 font-semibold text-emerald-800 disabled:opacity-50"
        disabled={busy} onClick={() => setRefresh(n => n + 1)}>
        <RefreshCw aria-hidden="true" size={15} />Refresh status
      </button>
    </div>
    {busy && <p role="status">{saving.current ? 'Saving changes…' : 'Checking app and Page…'}</p>}
    {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-rose-900">{error}</p>}
    {status && <>
      <dl className="grid gap-3 rounded-2xl bg-slate-50 p-4 sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-xs font-semibold text-slate-600">Dedicated Meta app</dt>
          <dd className="break-words font-bold text-slate-900">{status.appLabel}</dd>
          <dd className="break-all text-xs tabular-nums">App ID {status.appId}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs font-semibold text-slate-600">Facebook Page</dt>
          <dd className="break-words font-bold text-slate-900">{status.pageName}</dd>
          <dd className="break-all text-xs tabular-nums">Page ID {status.pageId}</dd>
        </div>
      </dl>
      {status.state === 'blocked' && <p className="rounded-xl bg-amber-50 p-3 text-amber-950">
        Setup is blocked. Ask an administrator to check the {status.appLabel} app configuration and confirm that this Page belongs to this brand.
      </p>}
      {status.state === 'missing_secret' && <p role="status" className="rounded-xl bg-amber-50 p-3 text-amber-950">
        Page approval is paused. Ask an administrator to securely configure the {status.appLabel} app secret on the server, then refresh status. Never enter a secret here.
      </p>}
      {status.state === 'approved' && <div className="space-y-2">
        <p>This Page is approved in Trellis. Review the separate Facebook login to continue.</p>
        <button type="button" className={action + ' bg-emerald-700'} disabled={busy} onClick={onApproved}>Review login</button>
      </div>}
      {status.state === 'ready' &&
        <Fragment key={refresh}>
          <MetaAdminConfirmation status={status} disabled={busy} onConfirm={save} />
        </Fragment>}
      <p className="text-xs leading-5 text-slate-600">
        Facebook login requests read access to the Page list and engagement only. Instagram requires a separately verified, linked professional account.
      </p>
    </>}
  </section>;
}

export function MetaAdminConfirmation({ status, disabled, onConfirm }: { status: MetaAdminStatus; disabled: boolean; onConfirm: () => void }) {
  const [typed, setTyped] = useState('');
  const [checked, setChecked] = useState(false);
  if (status.state !== 'ready') return null;
  const confirmed = checked && typed === status.pageName;

  return <fieldset className="min-w-0 space-y-3" disabled={disabled}>
    <legend className="font-bold text-slate-900">Approve this Page in Trellis</legend>
    <p>Approval lets this brand request read access to this Page. You will still need to select the Page and give consent in Meta.</p>
    <label className="flex min-h-11 items-start gap-3">
      <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-emerald-700" checked={checked}
        onChange={event => setChecked(event.target.checked)} />
      <span className="min-w-0 break-words">In Meta Business Suite, I confirmed I have full access to this Page and matched its exact name and ID to {status.pageName} ({status.pageId}).</span>
    </label>
    <label className="block break-words font-semibold">Type {status.pageName} to confirm
      <input type="text" className="mt-1 block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base font-normal"
        value={typed} autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={120}
        onChange={event => setTyped(event.target.value)} />
    </label>
    <button type="button" className={action + ' bg-emerald-700 hover:bg-emerald-800'}
      disabled={!confirmed || disabled} onClick={() => { if (confirmed) onConfirm(); }}>
      Approve Page
    </button>
  </fieldset>;
}
