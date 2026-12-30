import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, RefreshCw, ShieldCheck, Square } from 'lucide-react';
import {
  approveSelection, autopilotBatch, checkedBatch, type BatchClient, type BatchEntry,
  type BatchRow, type BatchSelection, type BatchState, type VerifiedBatch,
} from '../services/autopilot/batch.ts';
import { artworkFor, loadArtwork } from '../services/autopilot/artwork.ts';
import { REVIEW_BRANDS, reviewOrigin, type ReviewSnapshot } from '../services/autopilot/review.ts';
import { drawAutopilotArtwork } from '../utils/autopilotArtwork';
import { CARD_SIZE, drawCard } from '../utils/cardRenderer';

const states: Record<BatchRow['state'], string> = {
  ready: 'Available', blocked: 'On hold', queued: 'Queued', sending: 'Sending',
  uncertain: 'Unconfirmed · Check the account before taking further action',
  sent: 'Published', cancelled: 'Cancelled', expired: 'Expired',
};
const clock = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York', timeZoneName: 'short',
});
const destination = ({ item, row, expectedAccountId }: BatchEntry) => [
  REVIEW_BRANDS[item.brand], item.channel === 'facebook' ? 'Facebook' : 'Instagram',
  row.account ?? 'Unverified target', row.accountId ?? expectedAccountId,
].filter(Boolean).join(' · ');

function BatchPost({ entry, day, disabled, selected, choose }: {
  key?: string; entry: BatchEntry; day: string; disabled: boolean; selected: boolean;
  choose: (canvas: HTMLCanvasElement | null) => void;
}) {
  const { item, row } = entry;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [render, setRender] = useState<'waiting' | 'ready' | 'failed'>('waiting');
  const visual = artworkFor(item, day);
  const priorJob = row.state !== 'ready' && row.state !== 'blocked';
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    async function draw() {
      try {
        const ctx = canvas.current?.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable');
        const art = artworkFor(item, day);
        if (art) {
          const image = await loadArtwork(art, controller.signal);
          controller.signal.throwIfAborted();
          drawAutopilotArtwork(ctx, item.card, image);
        } else drawCard(ctx, item.card, CARD_SIZE.width, CARD_SIZE.height);
        if (active) setRender('ready');
      } catch {
        if (active) setRender('failed');
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void draw();
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); };
  }, [item, day]);

  return (
    <article aria-label={destination(entry)}
      className="grid min-w-0 grid-cols-1 gap-4 border-t border-trellis-line py-5 [overflow-wrap:anywhere] sm:grid-cols-[minmax(160px,23%)_minmax(0,1fr)]">
      <div className="mx-auto w-full max-w-[300px]">
        {priorJob && <p className="mb-2 text-xs text-trellis-muted">
          <strong>Draft preview</strong> · The uploaded graphic may differ.
        </p>}
        <canvas ref={canvas} {...CARD_SIZE} role="img"
          aria-label={[item.card.logoText, item.card.eyebrow, item.card.statement, visual?.description].join(' · ')}
          className={render === 'ready' ? 'block w-full rounded-lg' : 'hidden'} />
        {render !== 'ready' && <p role="status" className="rounded-lg bg-slate-100 p-4 text-sm">
          {render === 'waiting' ? 'Preparing graphic…' : 'Graphic unavailable. Refresh before approving.'}
        </p>}
        {visual && <p className="mt-2 text-xs text-trellis-muted">{visual.kind} · {visual.credit}</p>}
      </div>
      <div className="min-w-0 space-y-3">
        <p className="tr-label">{reviewOrigin(item) === 'fresh' ? 'Discovery' : 'Library'} · {states[row.state]}</p>
        <h3 className="font-bold">{destination(entry)}</h3>
        {row.reason && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">{row.reason}</p>}
        {row.state === 'queued' && row.scheduledFor && <p className="text-sm font-semibold">
          Scheduled for <time dateTime={row.scheduledFor}>{clock.format(new Date(row.scheduledFor))}</time>
        </p>}
        {row.postId && <p className="text-sm font-semibold text-emerald-800">Post ID · {row.postId}</p>}
        <p className="whitespace-pre-wrap leading-relaxed">{item.caption}</p>
        <div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
          <strong>{item.source.title}</strong> · {item.source.evidence}
          <code className="mt-1 block break-all text-xs">{item.source.path}</code>
          {item.source.url && <a className="mt-1 block text-trellis-brand underline" href={item.source.url}
            target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{item.source.url}</a>}
        </div>
        {row.state === 'ready' && <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">
          <input type="checkbox" className="size-5 shrink-0 accent-emerald-700" checked={selected}
            disabled={disabled || render !== 'ready'} aria-label={'Select ' + destination(entry)}
            onChange={event => choose(event.target.checked ? canvas.current : null)} />
          Include this post
        </label>}
      </div>
    </article>
  );
}

export function BatchSheet({ batch, disabled, onApprove }: {
  key?: number; batch: VerifiedBatch; disabled: boolean;
  onApprove: (state: BatchState, selection: BatchSelection[], confirmed: boolean) => void;
}) {
  const [selection, setSelection] = useState<BatchSelection[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const { state, entries } = batch;
  return (
    <div className="mt-4">
      <p className="mb-3 text-sm text-trellis-muted">
        All brands · {state.day} Eastern. Discovery takes priority over the library. Daily review filters do not limit this list.
        {' '}ATL Urban Farms, Rekkrd and Rejoice may have older permissions. Trellis checks the saved connection now
        and asks Meta to verify access at delivery. An available account does not guarantee posting.
      </p>
      {!entries.length && <p className="tr-empty rounded-xl">No drafts available today.</p>}
      {entries.map(entry => (
        <BatchPost key={entry.item.id} entry={entry} day={state.day} disabled={disabled}
          selected={selection.some(row => row.id === entry.item.id)} choose={canvas => {
            if (disabled) return;
            setConfirmed(false);
            setSelection(previous => {
              const rest = previous.filter(row => row.id !== entry.item.id);
              return canvas ? [...rest, { id: entry.item.id, canvas }] : rest;
            });
          }} />
      ))}
      {selection.length > 0 && <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
        <h3 className="font-bold">Confirm public posting · {selection.length} selected</h3>
        <ul className="list-disc space-y-1 pl-5 [overflow-wrap:anywhere]">
          {entries.filter(entry => selection.some(value => value.id === entry.item.id)).map(entry =>
            <li key={entry.item.id}>{destination(entry)} · {entry.item.card.statement}</li>)}
        </ul>
        <p>Approval uploads the selected graphics to public Trellis storage. Automatic posting starts in about
          three minutes. Unsent approvals expire after 20 minutes or at midnight Eastern, whichever comes first.
          No future drafts are approved.</p>
        <label className="flex min-h-11 items-center gap-3 font-semibold">
          <input type="checkbox" className="size-5 shrink-0 accent-emerald-700" disabled={disabled}
            checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
          I approve these exact captions, graphics and accounts for public posting today.
        </label>
        <button type="button" className="tr-btn-primary rounded-lg" disabled={!confirmed || disabled}
          onClick={() => { if (confirmed && !disabled) onApprove(state, selection, confirmed); }}>
          <ShieldCheck size={17} /> Upload and queue {selection.length} {selection.length === 1 ? 'post' : 'posts'}
        </button>
      </div>}
    </div>
  );
}

type Operation = 'snapshot' | 'stop' | 'approve';
type Props = { snapshot: ReviewSnapshot; busy: boolean; client?: BatchClient };

export default function AutopilotBatch({ snapshot, busy, client = autopilotBatch }: Props) {
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState<{ snapshot: ReviewSnapshot; batch: VerifiedBatch; version: number } | null>(null);
  const [pending, setPending] = useState<Operation | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const request = useRef<{ action: Operation; controller: AbortController } | null>(null);
  const panel = useRef<HTMLElement>(null);
  const version = useRef(0);
  const batch = sheet?.snapshot === snapshot ? sheet.batch : null;

  const run = useCallback(async (action: Operation, approval?: {
    state: BatchState; selection: BatchSelection[]; confirmed: boolean;
  }) => {
    if (request.current && (action !== 'stop' || request.current.action === 'stop')) return;
    request.current?.controller.abort();
    const controller = new AbortController();
    request.current = { action, controller };
    setPending(action);
    setMessage('');
    setError('');
    try {
      let response: unknown;
      if (action === 'stop') response = await client.stop(snapshot.today);
      else if (action === 'snapshot') response = await client.snapshot(snapshot.today);
      else if (approval) {
        panel.current?.focus();
        panel.current?.scrollIntoView({ block: 'start' });
        response = await approveSelection(client, snapshot, approval.state, approval.selection, approval.confirmed, controller.signal);
      }
      if (controller.signal.aborted) return;
      const next = checkedBatch(snapshot, response);
      if (action === 'stop' && next.state.active) throw new Error('Stop unconfirmed');
      setSheet({ snapshot, batch: next, version: ++version.current });
      if (action === 'stop') setMessage('Stopped all unsent posts. Check any posts already sending before taking further action.');
      if (action === 'approve') setMessage('Selected posts queued. Refresh publishing to check delivery receipts.');
    } catch {
      if (controller.signal.aborted) return;
      setSheet(null);
      setError(action === 'approve'
        ? 'Approval could not be confirmed. Images may be public and posts may be queued. Stop or refresh publishing before continuing.'
        : action === 'stop' ? 'Stop could not be confirmed. Posts may still send. Refresh publishing and check each account.'
          : 'Publishing status unavailable. Refresh daily review and verify administrator access.');
    } finally {
      if (!controller.signal.aborted) { request.current = null; setPending(null); }
    }
  }, [client, snapshot]);

  useEffect(() => {
    setOpen(false);
    setSheet(null);
    if (snapshot.day === snapshot.today) void run('snapshot');
    return () => { request.current?.controller.abort(); request.current = null; };
  }, [run, snapshot]);

  if (snapshot.day !== snapshot.today) return null;
  const queue = batch?.entries.filter(entry => entry.row.state === 'queued' || entry.row.state === 'sending') ?? [];
  const sent = batch?.entries.filter(entry => entry.row.state === 'sent').length ?? 0;
  return (
    <section ref={panel} tabIndex={-1} className="tr-card min-w-0 scroll-mt-4 rounded-2xl p-4" aria-label="Automatic publishing">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className="flex min-h-11 flex-wrap items-center gap-2 text-left font-bold"
          disabled={!batch || !!pending} aria-expanded={open && !!batch} onClick={() => setOpen(!open)}>
          <ChevronDown className={open ? 'rotate-180' : ''} size={18} /> Automatic publishing
          <span className="rounded-md bg-slate-100 px-2 py-1 text-xs">
            {snapshot.paused ? 'Paused' : !batch ? pending ? 'Checking…' : 'Unavailable'
              : !batch.state.enabled ? 'Publishing disabled'
              : queue.length ? queue.length + ' queued or sending' : batch.state.active ? 'Active'
              : sent ? sent + ' published' : 'No queued posts'}
          </span>
        </button>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="tr-btn-ghost rounded-lg px-3 py-2" disabled={!!pending}
            onClick={() => void run('snapshot')}><RefreshCw size={15} /> Refresh publishing</button>
          <button type="button" className="tr-btn-ghost rounded-lg border-rose-300 px-3 py-2 text-rose-800"
            disabled={pending === 'stop'} onClick={() => void run('stop')}>
            <Square size={14} /> Stop all unsent posts
          </button>
        </div>
      </div>
      {error && <p className="mt-2 text-sm text-rose-800" role="alert">{error}</p>}
      <p role="status" className="text-sm text-trellis-muted">
        {pending === 'approve' ? 'Uploading approved images and requesting the queue…'
          : pending === 'stop' ? 'Stopping unsent posts across all brands…' : message}
      </p>
      {batch?.entries.some(entry => entry.row.state === 'uncertain') &&
        <p className="text-sm text-amber-900" role="alert">Delivery unconfirmed. Check the affected accounts before posting again.</p>}
      {open && sheet && batch && <BatchSheet key={sheet.version} batch={batch}
        disabled={busy || !!pending || snapshot.paused || !batch.state.enabled}
        onApprove={(state, selection, confirmed) => void run('approve', { state, selection, confirmed })} />}
    </section>
  );
}
