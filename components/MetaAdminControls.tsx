import { Fragment, useEffect, useRef, useState } from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import { metaAdminService, type MetaAdminClient, type MetaAdminStatus } from '../services/metaAdminService';

interface Props {
  branchId: string;
  client?: MetaAdminClient;
  onApproved: () => void;
}

const action = 'min-h-11 rounded-xl px-4 py-2 font-bold text-white disabled:bg-slate-200 disabled:text-slate-600';

export default function MetaAdminControls(props: Props) {
  return <Fragment key={props.branchId}><Controls {...props} /></Fragment>;
}

function Controls({ branchId, client = metaAdminService, onApproved }: Props) {
  const [status, setStatus] = useState<MetaAdminStatus>();
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [applied, setApplied] = useState(false);
  const mounted = useRef(false);
  const saving = useRef(false);

  useEffect(() => {
    let current = true;
    mounted.current = true;
    setBusy(true);
    setStatus(undefined);
    setError('');
    client.status(branchId).then(result => {
      if (current) setStatus(result);
    }).catch(() => {
      if (current) setError('Could not load the app and Page. Check your administrator access and refresh status.');
    }).finally(() => { if (current) setBusy(false); });
    return () => {
      current = false;
      mounted.current = false;
    };
  }, [branchId, client, refresh]);

  async function save() {
    if (!status || busy || saving.current) return;
    const rotate = status.state === 'staged' && status.canRotate;
    if (!rotate && status.state !== 'ready') return;
    saving.current = true;
    setBusy(true);
    try {
      if (rotate) await client.rotate(branchId, status);
      else await client.approve(branchId, status);
      if (!mounted.current) return;
      setStatus(undefined);
      if (rotate) {
        setApplied(true);
        setRefresh(n => n + 1);
      } else {
        onApproved();
      }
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
    {applied && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-emerald-900">
      Trellis applied the replacement. Verify both existing Rejoice connections before approving a Page.
    </p>}
    {status && <>
      <dl className="grid gap-3 rounded-2xl bg-slate-50 p-4 sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-xs font-semibold text-slate-600">Existing Meta app</dt>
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
        Setup is blocked. Check the Rejoice connections and confirm that this Page belongs to this brand before continuing.
      </p>}
      {status.state === 'needs_rotation' && <p className="rounded-xl bg-amber-50 p-3 text-amber-950">
        Page approval is paused. The owner must coordinate a secret reset with Meta and stage a verified replacement securely on the server.
      </p>}
      {status.state === 'staged' && !status.canRotate && <p className="rounded-xl bg-amber-50 p-3 text-amber-950">
        A replacement is staged. Only a Trellis owner can apply it.
      </p>}
      {status.state === 'approved' && <div className="space-y-2">
        <p>This Page is approved in Trellis. Review the separate Facebook login to continue.</p>
        <button type="button" className={action + ' bg-emerald-700'} disabled={busy} onClick={onApproved}>Review login</button>
      </div>}
      {(status.state === 'ready' || (status.state === 'staged' && status.canRotate)) &&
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
  const rotate = status.state === 'staged';
  const expected = rotate ? 'REJOICE' : status.pageName;
  const confirmed = checked && typed === expected;

  return <fieldset className="min-w-0 space-y-3" disabled={disabled}>
    <legend className="font-bold text-slate-900">{rotate ? 'Apply the staged replacement' : 'Approve this Page in Trellis'}</legend>
    {rotate
      ? <p className="rounded-xl bg-amber-50 p-3 text-amber-950">
        This updates the app secret in Trellis for both existing Rejoice connections and may interrupt Facebook and Instagram access.
        The reset at Meta is a separate step.
      </p>
      : <p>Approval lets this brand request access to this Page. You will still need to select the Page and give consent in Meta.</p>}
    <label className="flex min-h-11 items-start gap-3">
      <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-emerald-700" checked={checked}
        onChange={event => setChecked(event.target.checked)} />
      <span>{rotate
        ? 'I have approval for this change and verified the staged replacement with Meta for the Rejoice app.'
        : `I verified both Rejoice connections. In Meta Business Suite, I confirmed I have full access to this Page and matched its exact name and ID to ${status.pageName} (${status.pageId}).`}</span>
    </label>
    <label className="block break-words font-semibold">Type {expected} to confirm
      <input type="text" className="mt-1 block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base font-normal"
        value={typed} autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={120}
        onChange={event => setTyped(event.target.value)} />
    </label>
    <button type="button" className={action + (rotate ? ' bg-slate-900 hover:bg-slate-800' : ' bg-emerald-700 hover:bg-emerald-800')}
      disabled={!confirmed || disabled} onClick={() => { if (confirmed) onConfirm(); }}>
      {rotate ? 'Apply replacement' : 'Approve Page'}
    </button>
  </fieldset>;
}
