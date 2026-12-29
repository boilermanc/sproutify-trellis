import { Fragment, useEffect, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, ShieldCheck } from 'lucide-react';
import MetaAdminControls from './MetaAdminControls';
import {
  activeIdentity, confirmMetaIdentity, metaConnectionService, MetaPendingError, MetaTerminalError, validateMetaOptions,
  type MetaClient, type MetaOptions, type MetaTarget,
} from '../services/metaConnectionService';

interface Props {
  branch: { id: string; name: string; slug: string };
  platform: MetaTarget['platform'];
  onBack: () => void;
  onComplete: () => void;
  client?: MetaClient;
  reconnectRejoice?: boolean;
}

const button = 'min-h-11 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-600';

export const rejoicePageId = '887035347819963';

// Rejoice renews an existing identity. Missing or ambiguous options must never
// fall through to the new-Page administrator flow.
export function validateRejoiceOptions(input: unknown): MetaOptions {
  const options = validateMetaOptions(input, 'facebook');
  const [binding] = options.bindings;
  if (options.bindings.length !== 1 || binding.pageId !== rejoicePageId ||
    binding.pageName !== 'Rejoice, the app' || binding.appLabel !== 'Rejoice' || binding.instagramId !== null) {
    throw new Error('Unexpected Rejoice identity.');
  }
  return options;
}

// A change of destination discards the entire form, including consent.
export default function MetaConnectionSetup(props: Props) {
  if ((props.branch.slug === 'rejoice') !== !!props.reconnectRejoice ||
    (props.reconnectRejoice && props.platform !== 'facebook')) {
    return <button type="button" onClick={props.onBack}>Account unavailable. Back to connections</button>;
  }
  return <Fragment key={JSON.stringify([props.branch.id, props.branch.slug, props.platform])}>
    <Setup {...props} />
  </Fragment>;
}

function Setup({ branch, platform, onBack, onComplete, client, reconnectRejoice }: Props) {
  const fixture = !!client;
  const api = client ?? metaConnectionService;
  const target = { branchId: branch.id, platform };
  const instagram = platform === 'instagram';
  const channel = instagram ? 'Instagram' : 'Facebook';
  const [options, setOptions] = useState<MetaOptions>();
  const [selection, setSelection] = useState('');
  const [consent, setConsent] = useState(false);
  const [attemptId, setAttemptId] = useState('');
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const binding = options?.bindings.find(row => row.id === selection);
  const pending = useRef<(() => Promise<void>) | null>(null);
  const mounted = useRef(false);
  const loadOptions = async () => {
    const data = await api.options(target);
    return reconnectRejoice ? validateRejoiceOptions(data) : validateMetaOptions(data, platform);
  };

  useEffect(() => {
    mounted.current = true;
    let ignore = false;
    setBusy(true);
    setError('');
    loadOptions().then(data => {
      if (!ignore) setOptions(data);
    }).catch(() => {
      if (!ignore) setError(reconnectRejoice
        ? 'Could not confirm the exact Rejoice app and Facebook Page. Check the saved account and administrator access.'
        : 'Could not load approved Meta apps. Check your owner or admin access and try again.');
    }).finally(() => { if (!ignore) setBusy(false); });
    return () => {
      ignore = true;
      mounted.current = false;
      void pending.current?.().catch(() => {});
      pending.current = null;
    };
    // The parent keys this form by branch and channel. Re-rendering a preview
    // with an updated fixture client must not cancel an in-progress login.
  }, [reload]);

  async function begin() {
    if (busy || !binding || !consent || attemptId || (instagram && !binding.instagramId)) return;
    setBusy(true);
    setError('');
    try {
      const { attemptId: id } = await api.begin({
        ...target, bindingId: binding.id, pageId: binding.pageId, instagramId: binding.instagramId,
      });
      const cancel = () => api.cancel({ ...target, attemptId: id });
      if (!mounted.current) return await cancel();
      pending.current = cancel;
      setAttemptId(id);
    } catch {
      setConsent(false);
      setError(fixture ? 'The fixture refused this selection.' : 'Could not start login. Check the approved account and allow the Meta login window.');
    } finally {
      setBusy(false);
    }
  }

  function clearAttempt() {
    pending.current = null;
    setAttemptId('');
    setConsent(false);
  }

  async function finish() {
    if (busy || !binding || !attemptId) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.finish({ ...target, attemptId });
      clearAttempt();
      if (reconnectRejoice) setOptions(undefined);
      const fresh = await loadOptions();
      setOptions(fresh);
      if (!confirmMetaIdentity(binding, result, fresh)) {
        setSelection('');
        setError('Unable to confirm an active grant for this exact app and account. Check the approved configuration.');
        return;
      }
      setVerified(true);
    } catch (cause) {
      if (cause instanceof MetaTerminalError && pending.current) {
        clearAttempt();
        setError(cause.guidance);
      } else {
        setError(cause instanceof MetaPendingError
          ? 'Login is still pending. Complete the Meta dialog and verify again.'
          : 'Could not verify this connection. Check the account and try again, or cancel this attempt.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    if (busy || !pending.current) return;
    setBusy(true);
    try {
      await pending.current();
      setError('');
    } catch {
      setError('Cancellation could not be confirmed. Close the login window and check the current connection before retrying.');
    } finally {
      clearAttempt();
      setBusy(false);
    }
  }

  return <section className="mx-auto max-w-2xl space-y-4" aria-label={channel + ' identity setup'}>
    <button type="button" className="min-h-11 text-sm font-bold text-slate-700 disabled:opacity-50"
      disabled={busy || !!attemptId} onClick={onBack}><ArrowLeft size={16} className="mr-2 inline" />Back to connections</button>
    <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 sm:p-7">
      <div>
        <p className="text-xs font-bold uppercase tracking-wide text-emerald-800">
          {fixture ? 'Local rehearsal · Read only' : !instagram && options?.bindings.length === 0 ? 'Meta · Read-only Facebook permissions' : 'Meta · Read only'}
        </p>
        <h2 className="mt-1 break-words text-xl font-black text-slate-900">{branch.name} · {channel}</h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">{reconnectRejoice
          ? 'Renew read-only access to Rejoice, the app. Trellis keeps its saved publishing and Instagram credentials. Stop if Meta asks to remove accounts or expand permissions.'
          : 'Use an approved app to verify this account. Each brand and channel needs its own login. Publishing access stays off.'}</p>
      </div>
      {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-900">{error}</p>}
      {busy && <p role="status" className="text-sm font-semibold">Checking connection…</p>}
      {!busy && !options && <button type="button" className={button} onClick={() => setReload(n => n + 1)}>Try again</button>}
      {options && (options.bindings.length === 0
        ? !fixture && !instagram && !reconnectRejoice
          ? <MetaAdminControls branchId={branch.id} onApproved={() => { setOptions(undefined); setReload(n => n + 1); }} />
          : <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-950">No approved Page for this branch and channel. Ask an administrator to verify the Page ID and configure the app on the server.
          {branch.slug === 'pera-home' && ' Pera hardware and storytelling require a separate branch from Pera Home.'}</p>
        : <>
          <fieldset disabled={busy || !!attemptId || verified} className="min-w-0 space-y-2">
            <legend className="text-sm font-bold">Choose an approved app and managed Page</legend>
            {options.bindings.map(row => <label key={row.id} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <input type="radio" className="mt-1 h-5 w-5 shrink-0 accent-emerald-700" name="meta-binding"
                checked={selection === row.id} onChange={() => { setSelection(row.id); setConsent(false); setError(''); }} />
              <span className="min-w-0 break-words text-sm leading-6">
                <strong className="block">{row.appLabel} · {row.pageName}</strong>
                Page ID {row.pageId}{instagram && row.instagramId && ' · Instagram ID ' + row.instagramId}
                <span className="block text-xs font-semibold text-slate-600">
                  {instagram && !row.instagramId ? 'No approved Instagram link' :
                    activeIdentity(row) ? 'Identity verified until ' + new Date(row.expiresAt!).toLocaleString() : 'Login required'}
                </span>
              </span>
            </label>)}
          </fieldset>
          {binding && (instagram && !binding.instagramId
            ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">Link an eligible professional Instagram account to this Page and verify its numeric ID before login.</p>
            : <>
              <p className="text-sm leading-6 text-slate-700">Review managed Pages and Page details{instagram && ' and confirm the linked Instagram identity'}.
                <span className="mt-1 block break-words font-mono text-xs">{options.scopes.join(' · ')}</span>
              </p>
              {verified ? <div role="status" className="space-y-3 text-sm font-semibold text-emerald-800">
                <p><CheckCircle2 size={16} className="mr-2 inline" />{reconnectRejoice
                  ? 'Read-only login verified. Return to Rejoice and choose Check identity to test the renewed login. Publishing access remains untested.'
                  : fixture ? 'Fixture identity verified. Publishing remains disabled.' : 'Identity verified. Publishing remains disabled.'}</p>
                <button type="button" className={button} onClick={onComplete}>Done</button>
              </div> : attemptId ? <div className="space-y-3">
                <p role="status" className="text-sm">{fixture ? 'Simulated login started. Verify the fixture or cancel.' : 'Finish Meta login in the new window. Select only this Page, then return here to verify.'}</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={button} disabled={busy} onClick={finish}>Verify connection</button>
                  <button type="button" className="min-h-11 px-4 text-sm font-semibold underline" disabled={busy} onClick={cancel}>Cancel attempt</button>
                </div>
              </div> : <>
                <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">
                  <input type="checkbox" className="h-5 w-5 shrink-0 accent-emerald-700" disabled={busy} checked={consent} onChange={e => setConsent(e.target.checked)} />
                  <span className="min-w-0 break-words">Use {binding.appLabel} for {branch.name} and only {binding.pageName} · Page {binding.pageId}{instagram && ' · Instagram ' + binding.instagramId}.</span>
                </label>
                <button type="button" className={button} disabled={!consent || busy} onClick={begin}>
                  <ShieldCheck size={16} className="mr-2 inline" />{fixture ? 'Simulate login' : activeIdentity(binding) ? 'Reconnect with Meta' : 'Continue to Meta'}
                </button>
              </>}
            </>)}
        </>)}
    </div>
  </section>;
}
