import { Fragment, useEffect, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, ShieldCheck } from 'lucide-react';
import MetaAdminControls from './MetaAdminControls';
import FacebookPublishingAccess from './FacebookPublishingAccess';
import {
  activeIdentity, confirmMetaIdentity, facebookPublishingAccess, metaConnectionService, MetaPendingError, MetaTerminalError,
  rejoicePageId, trellisPages, validateMetaOptions, validateTrellisOptions,
  watchMetaVerification, type MetaBinding, type MetaClient, type MetaOptions, type MetaTarget,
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

export { rejoicePageId };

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
  const page = props.client ? undefined : trellisPages.find(row => row.slug === props.branch.slug);
  if ((props.branch.slug === 'rejoice') !== !!props.reconnectRejoice ||
    (props.reconnectRejoice && props.platform !== 'facebook') ||
    (!props.client && !props.reconnectRejoice && !page)) {
    return <button type="button" onClick={props.onBack}>Account unavailable. Back to connections</button>;
  }
  return <Fragment key={JSON.stringify([props.branch.id, props.branch.slug, props.platform, !!props.client])}>
    <Connection {...props} page={page} />
  </Fragment>;
}

type ConnectionProps = Props & { page?: typeof trellisPages[number] };

// Remount between purposes so a checked identity box never authorizes publishing.
function Connection(props: ConnectionProps) {
  const [review, setReview] = useState<MetaBinding>();
  return <Fragment key={review ? 'publishing' : 'identity'}>
    <Setup {...props} review={review} setReview={setReview} />
  </Fragment>;
}

function Setup({ branch, platform, onBack, onComplete, client, reconnectRejoice, page, review, setReview }: ConnectionProps & {
  review?: MetaBinding; setReview: (binding?: MetaBinding) => void;
}) {
  const fixture = !!client;
  const publishing = review && facebookPublishingAccess(branch.id, branch.slug, review);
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
  const identity = options?.bindings[0];
  const binding = publishing ? identity : options?.bindings.find(row => row.id === selection);
  const [disabled, setDisabled] = useState(false);
  const saving = useRef(false);
  const pending = useRef<(() => Promise<void>) | null>(null);
  const deadline = useRef(0);
  const verifying = useRef(false);
  const watcher = useRef<ReturnType<typeof watchMetaVerification> | null>(null);
  const [watching, setWatching] = useState(false);
  const mounted = useRef(false);
  const publishingTitle = useRef<HTMLHeadingElement>(null);
  const loadOptions = async () => {
    if (publishing) return publishing.options();
    const data = await api.options(target);
    if (reconnectRejoice) return validateRejoiceOptions(data);
    return fixture ? validateMetaOptions(data, platform) : validateTrellisOptions(data, platform, branch.slug);
  };

  useEffect(() => {
    mounted.current = true;
    publishingTitle.current?.focus();
    let ignore = false;
    setBusy(true);
    setError('');
    loadOptions().then(data => {
      if (!ignore) setOptions(data);
    }).catch(() => {
      if (!ignore) setError(publishing
        ? 'Could not confirm publishing access. Return to identity setup and check the Page and your administrator access.'
        : reconnectRejoice
        ? 'Could not confirm the exact Rejoice app and Facebook Page. Check the saved account and administrator access.'
        : 'Could not confirm the app and Page for this brand. Check your administrator access and approved Page settings.');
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
    if (busy || saving.current || !binding || !consent || attemptId || (instagram && !binding.instagramId)) return;
    saving.current = true;
    setDisabled(false);
    deadline.current = Date.now() + 5 * 60_000;
    setBusy(true);
    setError('');
    try {
      const { attemptId: id } = publishing ? await publishing.begin(consent) : await api.begin({
        ...target, bindingId: binding.id, pageId: binding.pageId, instagramId: binding.instagramId,
      });
      const cancel = () => publishing ? publishing.cancel(id) : api.cancel({ ...target, attemptId: id });
      if (!mounted.current) return await cancel();
      pending.current = cancel;
      setAttemptId(id);
    } catch {
      setConsent(false);
      setError(fixture ? 'The fixture refused this selection.' : 'Could not start login. Check the approved account and allow the Meta login window.');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function stopChecks() {
    watcher.current?.stop();
    watcher.current = null;
    setWatching(false);
  }

  function clearAttempt() {
    stopChecks();
    pending.current = null;
    setAttemptId('');
    setConsent(false);
  }

  // The signed-in tab checks only its own attempt. Meta still requires the
  // operator's consent. Never infer a successful login from a popup closing.
  useEffect(() => {
    if (!attemptId) return;
    setWatching(true);
    const current = watchMetaVerification(deadline.current, finish, () => {
      clearAttempt();
      setError('The five-minute verification window ended. Check the saved connection before starting another login.');
    });
    watcher.current = current;
    return current.stop;
  }, [attemptId]);

  async function finish(automatic = false): Promise<boolean> {
    if (verifying.current) return false;
    if (!mounted.current || !pending.current || !binding || !attemptId) return false;
    verifying.current = true;
    setBusy(true);
    setError('');
    try {
      const result = publishing ? await publishing.finish(attemptId) : await api.finish({ ...target, attemptId });
      clearAttempt();
      setOptions(undefined);
      const fresh = await loadOptions();
      setOptions(fresh);
      if (!confirmMetaIdentity(binding, result, fresh)) {
        setSelection('');
        setError('Unable to confirm an active grant for this exact app and account. Check the approved configuration.');
        return false;
      }
      setVerified(true);
    } catch (cause) {
      if (cause instanceof MetaPendingError && pending.current) {
        if (!automatic) setError('Waiting for Facebook. Finish signing in and return to this tab.');
        return true;
      }
      stopChecks();
      if (cause instanceof MetaTerminalError && pending.current) {
        clearAttempt();
        setError(cause.guidance);
      } else {
        setError('Trellis could not confirm the outcome. Check the saved status before starting another login.');
      }
    } finally {
      verifying.current = false;
      setBusy(false);
    }
    return false;
  }

  async function refreshStatus() {
    if (busy || verifying.current) return;
    clearAttempt();
    setSelection('');
    setOptions(undefined);
    setBusy(true);
    try {
      setOptions(await loadOptions());
      setError('Saved status refreshed. An existing connection does not confirm that the last login succeeded.');
    } catch {
      setError('Could not refresh saved status. Return to connections and check this Page again.');
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    if (busy || verifying.current || !pending.current) return;
    stopChecks();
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

  async function disablePublishing() {
    if (!publishing || !binding || !activeIdentity(binding) || busy || saving.current || attemptId) return;
    saving.current = true;
    setBusy(true);
    setConsent(false);
    setVerified(false);
    setError('');
    try {
      await publishing.disable(true);
      const fresh = await publishing.options();
      if (fresh.bindings[0].connected || fresh.bindings[0].expiresAt !== null) throw new Error();
      setOptions(fresh);
      setDisabled(true);
    } catch {
      setOptions(undefined);
      setError('Could not confirm that publishing access was disabled. Check the saved status before trying again.');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const pendingControls = attemptId && <div className="space-y-3">
    {watching && <p role="status" className="text-sm">{fixture
      ? 'Simulated login started. Trellis will verify this fixture automatically.'
      : page && (publishing || page.singlePage)
      ? `Select only ${page.pageName}. Stop if another Page is selected or Meta asks for extra permissions. Return to this tab within five minutes for automatic verification.`
      : 'Keep existing Pages selected and add only the intended Page. Finish signing in within five minutes, then return to this tab. Trellis checks automatically.'}</p>}
    <div className="flex flex-wrap gap-2">
      {watching
        ? <button type="button" className={button} disabled={busy}
            onClick={() => watcher.current?.verifyNow()}>Verify connection</button>
        : <button type="button" className={button} disabled={busy}
            onClick={refreshStatus}>Check saved status</button>}
      <button type="button" className="min-h-11 px-4 text-sm font-semibold underline" disabled={busy} onClick={cancel}>Cancel attempt</button>
    </div>
  </div>;

  if (publishing && page) return <section className="mx-auto max-w-2xl space-y-4" aria-label="Facebook publishing access">
    <button type="button" className="min-h-11 text-sm font-bold text-slate-700 disabled:opacity-50"
      disabled={busy || !!attemptId} onClick={() => setReview()}><ArrowLeft size={16} className="mr-2 inline" />Back to identity setup</button>
    <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 sm:p-7">
      <h2 ref={publishingTitle} tabIndex={-1} className="break-words text-xl font-black text-slate-900">{branch.name} · Facebook publishing access</h2>
      {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-900">{error}</p>}
      {busy && <p role="status" className="text-sm font-semibold">Checking publishing access…</p>}
      {!busy && !options && <button type="button" className={button} onClick={() => setReload(n => n + 1)}>Check saved status</button>}
      {options && binding && (pendingControls || <FacebookPublishingAccess page={page} options={options} busy={busy}
        consent={consent} setConsent={setConsent} onBegin={begin} onDisable={disablePublishing}
        verified={verified} disabled={disabled} onDone={onBack} />)}
    </div>
  </section>;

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
          : fixture ? 'Simulate a read-only login for this brand and channel. Publishing stays off.'
          : instagram ? 'Instagram requires a separately verified professional account linked to this brand’s Facebook Page.'
          : `The ${page?.appLabel} app requests read-only access to this Facebook Page. Each brand needs separate approval and login. Publishing requires separate consent.`}</p>
      </div>
      {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-900">{error}</p>}
      {busy && <p role="status" className="text-sm font-semibold">Checking connection…</p>}
      {!busy && !options && <button type="button" className={button} onClick={() => setReload(n => n + 1)}>Try again</button>}
      {options && (options.bindings.length === 0
        ? !fixture && !instagram && !reconnectRejoice
          ? <MetaAdminControls branchId={branch.id} branchSlug={branch.slug} onApproved={() => { setOptions(undefined); setReload(n => n + 1); }} />
          : !fixture && instagram
          ? <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-950">Instagram login is paused. Confirm the linked account and its numeric ID in Meta Business Suite before setup.</p>
          : <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-950">No approved Page for this branch and channel. Ask an administrator to verify the Page ID and configure the app on the server.
          {branch.slug === 'pera-home' && ' Pera hardware and storytelling require a separate branch from Pera Home.'}</p>
        : <>
          <fieldset disabled={busy || !!attemptId || verified} className="min-w-0 space-y-2">
            <legend className="text-sm font-bold">Choose an approved app and managed Page</legend>
            {options.bindings.map(row => <label key={row.id} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <input type="radio" className="mt-1 h-5 w-5 shrink-0 accent-emerald-700" name="meta-binding"
                checked={selection === row.id} onChange={() => { setSelection(row.id); setConsent(false); setError(''); }} />
              <span className="min-w-0 break-words text-sm leading-6">
                <strong className="block">Facebook Page · {row.pageName}</strong>
                Page ID {row.pageId}{instagram && row.instagramId && ' · Instagram ID ' + row.instagramId}
                <span className="block">Meta sign-in app · {row.appLabel}{page && ' · App ID ' + page.appId}</span>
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
                  : fixture ? 'Fixture identity verified. Publishing remains disabled.' : 'Read-only identity verified. Publishing access is separate.'}</p>
                <button type="button" className={button} onClick={onComplete}>Done</button>
              </div> : pendingControls || <>
                <p className="text-sm text-slate-600">Facebook shows the app name {binding.appLabel} during login. The Page keeps its existing owner.
                  {page?.singlePage && ` Select only ${page.pageName}. Stop if another Page is selected or Meta asks for extra permissions.`}</p>
                {page && !instagram && activeIdentity(binding) && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
                  Reconnecting this read-only identity turns off any existing publishing access in Trellis. To manage that permission, choose Review publishing access below.
                </p>}
                <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">
                  <input type="checkbox" className="h-5 w-5 shrink-0 accent-emerald-700" disabled={busy} checked={consent} onChange={e => setConsent(e.target.checked)} />
                  <span className="min-w-0 break-words">Verify only {binding.pageName} · Page {binding.pageId}{instagram && ' · Instagram ' + binding.instagramId} for {branch.name} using the {binding.appLabel} app.</span>
                </label>
                <button type="button" className={button} disabled={!consent || busy} onClick={begin}>
                  <ShieldCheck size={16} className="mr-2 inline" />{fixture ? 'Simulate login' : activeIdentity(binding) ? 'Reconnect with Meta' : 'Continue to Meta'}
                </button>
              </>}
            </>)}
        </>)}
      {page && !instagram && !busy && !attemptId && identity && activeIdentity(identity) &&
        <div className="space-y-2 border-t border-slate-200 pt-4">
          <h3 className="font-bold text-slate-900">Facebook publishing</h3>
          <p className="text-sm leading-6 text-slate-600">Check or change publishing permission for {page.pageName}. This will not send or schedule a post.</p>
          <button type="button" className={button} onClick={() => setReview(identity)}>Review publishing access</button>
        </div>}
    </div>
  </section>;
}
