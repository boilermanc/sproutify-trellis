import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen, Check, Copy, Download, ExternalLink, Facebook, Instagram, Maximize2, Pause, Undo2, X,
} from 'lucide-react';
import { REVIEW_BRANDS, reviewOrigin, type ReviewItem } from '../services/autopilot/review.ts';
import { BRAND_SITES, isDiscoveryUrl } from '../services/autopilot/discoverySources.ts';
import { CARD_SIZE, drawCard } from '../utils/cardRenderer';
import { artworkFor, loadArtwork } from '../services/autopilot/artwork.ts';
import { walkthroughFor } from '../services/autopilot/frontage.ts';
import { SERIES_TITLE } from '../services/autopilot/frontageIssues.ts';
import { drawAutopilotArtwork } from '../utils/autopilotArtwork';
import FrontageWalkthrough from './FrontageWalkthrough';

type Actions = {
  busy: boolean;
  onDecide: (item: ReviewItem, status: ReviewItem['status']) => void;
};

export const REVIEW_STATUS = { pending: 'Pending', held: 'On hold', reviewed: 'Reviewed' };
const observedTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: 'short', day: 'numeric',
  hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});
const statusColor = {
  pending: 'bg-slate-100 text-slate-600',
  held: 'bg-amber-100 text-amber-900',
  reviewed: 'bg-emerald-100 text-emerald-900',
};

// Only share a preview if the source, question and every visual field match.
export function groupReviewItems(items: ReviewItem[]) {
  const groups = new Map<string, ReviewItem[]>();
  for (const item of items) {
    const { id, caption, ...artwork } = item.card;
    const key = JSON.stringify([item.brand, item.topicId, item.question, item.source, artwork]);
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
  }
  return Array.from(groups.values()).sort((a, b) =>
    Number(reviewOrigin(b[0]) === 'fresh') - Number(reviewOrigin(a[0]) === 'fresh'));
}

function ChannelReview({ item, busy, onDecide, canReview }: Actions & {
  key?: string; item: ReviewItem; canReview: boolean;
}) {
  const [feedback, setFeedback] = useState('');
  const facebook = item.channel === 'facebook';
  const channel = facebook ? 'Facebook' : 'Instagram';
  const name = REVIEW_BRANDS[item.brand] + ' ' + channel + (reviewOrigin(item) === 'fresh' ? ' discovery' : ' library');
  const reviewed = item.status === 'reviewed';
  const held = item.status === 'held';

  async function copy() {
    try {
      await navigator.clipboard.writeText(item.caption);
      setFeedback('Caption copied');
    } catch {
      setFeedback('Select the caption and copy it manually.');
    }
  }

  return (
    <section aria-label={name} className="flex min-w-0 flex-col">
      <div className="flex flex-wrap items-center gap-2">
        {facebook ? <Facebook size={17} className="text-blue-700" /> : <Instagram size={17} className="text-fuchsia-700" />}
        <h3 className="text-sm font-bold">{channel}</h3>
        <span className={'rounded-md px-2 py-1 text-xs font-semibold ' + statusColor[item.status]}>
          {REVIEW_STATUS[item.status]}
        </span>
        <button type="button" className="ml-auto grid size-11 place-items-center rounded-md text-slate-500 hover:bg-slate-100"
          aria-label={'Copy ' + name + ' caption'} title="Copy caption" onClick={copy} onBlur={() => setFeedback('')}>
          <Copy size={16} />
        </button>
      </div>
      <p role="status" className="text-xs text-trellis-brand">{feedback}</p>
      <p className="mb-4 mt-1 flex-1 whitespace-pre-wrap text-[15px] leading-relaxed text-slate-800">{item.caption}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={(reviewed ? 'tr-btn-ghost' : 'tr-btn-primary') + ' rounded-lg px-3 py-2'}
          disabled={busy || (!reviewed && !canReview)} onClick={() => onDecide(item, reviewed ? 'pending' : 'reviewed')}>
          {reviewed ? <><Undo2 size={16} /> Reopen</> : <><Check size={16} /> Mark reviewed</>}
        </button>
        <button type="button" className="tr-btn-ghost rounded-lg px-3 py-2" disabled={busy}
          onClick={() => onDecide(item, held ? 'pending' : 'held')}>
          {held ? <><Undo2 size={16} /> Release hold</> : <><Pause size={15} /> Hold</>}
        </button>
      </div>
    </section>
  );
}

type CardProps = {
  key?: string; items: ReviewItem[]; day: string;
} & (Actions & { comparison?: never; preview?: never; children?: React.ReactNode } | {
  onDecide?: never; busy?: never; children?: never;
} & ({ comparison: 'Morning draft' | 'Phase 5'; preview?: never } | { preview: true; comparison?: never }));

export default function AutopilotReviewCard(props: CardProps) {
  const { items, day, comparison, preview } = props;
  const readOnly = Boolean(comparison || preview);
  const item = items[0];
  const { brand, card, source, question, topicId } = item;
  const walkthrough = useMemo(() => walkthroughFor(item, day), [item, day]);
  const discovery = reviewOrigin(item) === 'fresh';
  // Weekly cases link directly to their saved parcel. They have no live observation time.
  const link = !walkthrough && discovery && source.url && isDiscoveryUrl(brand, source.url) ? source.url : null;
  const publicObservation = link !== null && link !== BRAND_SITES[brand];
  const origin = preview ? 'Walkthrough preview' : walkthrough ? 'Weekly walkthrough'
    : !discovery ? 'Library' : publicObservation ? 'Fresh draft'
    : source.evidence.includes('Editorial fallback from brand evidence.') ? 'Editorial fallback' : 'Brand evidence only';
  const canvas = useRef<HTMLCanvasElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const visual = useMemo(() => artworkFor(item, day), [item, day]);
  const [rendered, setRendered] = useState<{ card: typeof card; visual: typeof visual; ok: boolean } | null>(null);
  const current = rendered?.card === card && rendered.visual === visual;
  const ready = current && rendered.ok;
  const [png, setPng] = useState('');
  const title = [card.logoText, card.eyebrow, card.statement, visual?.description ?? card.subline].filter(Boolean).join(' · ');

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    let active = true;
    async function render() {
      try {
        const ctx = canvas.current?.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable');
        if (visual) {
          const image = await loadArtwork(visual, controller.signal);
          if (!active) return;
          drawAutopilotArtwork(ctx, card, image);
        } else {
          drawCard(ctx, card, CARD_SIZE.width, CARD_SIZE.height);
        }
        setRendered({ card, visual, ok: true });
      } catch {
        if (active) setRendered({ card, visual, ok: false });
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void render();
    const preview = dialog.current;
    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
      preview?.close();
    };
  }, [card, visual]);

  function enlarge() {
    if (!ready || !canvas.current || !dialog.current) return;
    setPng(canvas.current.toDataURL('image/png'));
    dialog.current.showModal();
  }

  return (
    <article className={'tr-card grid min-w-0 grid-cols-1 content-start gap-x-6 gap-y-4 rounded-2xl p-4 shadow-sm [overflow-wrap:anywhere] sm:p-5 ' +
      (comparison ? '' : 'sm:grid-cols-[minmax(180px,26%)_minmax(0,1fr)]')}
      aria-label={REVIEW_BRANDS[brand] + ' · ' + (comparison ?? origin)}>
      <header className={comparison ? '' : 'sm:col-start-2'}>
        <p className="flex flex-wrap items-center gap-2">
          <span className="tr-label text-trellis-brand">{comparison ?? REVIEW_BRANDS[brand]}</span>
          <span className={'rounded-md px-2 py-1 text-xs font-semibold ' +
            (publicObservation ? 'bg-emerald-100 text-emerald-900' : 'bg-slate-100 text-slate-700')}>{origin}</span>
          <span className="rounded-md bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">
            {visual?.kind ?? 'Type card'}
          </span>
        </p>
        {!comparison && <h2 className="tr-section-title mt-1 leading-snug">{walkthrough ? SERIES_TITLE : question}</h2>}
        {walkthrough && !comparison && <p className="mt-1 text-sm text-slate-700">{question}</p>}
      </header>
      <div className={'mx-auto w-full ' + (comparison ? 'max-w-[240px]' : 'max-w-[340px] sm:row-span-3 sm:row-start-1')}>
        <button type="button" className="group relative block aspect-[4/5] w-full overflow-hidden rounded-xl bg-slate-100 text-sm"
          aria-label={'Enlarge ' + REVIEW_BRANDS[brand] + ' graphic · ' + (comparison ?? origin)} disabled={!ready} onClick={enlarge}>
          <canvas ref={canvas} {...CARD_SIZE} className={ready ? 'block h-full w-full' : 'hidden'} role="img" aria-label={title} />
          {ready ? <span className="absolute right-2 top-2 rounded-lg bg-white/95 p-2 text-slate-800 shadow group-hover:bg-white">
            <Maximize2 size={16} />
          </span> : <span role="status">{current ? 'Graphic unavailable. Refresh before reviewing.' : 'Preparing graphic…'}</span>}
        </button>
        {visual && <p className="mt-2 text-xs leading-relaxed text-trellis-muted">
          <strong>{visual.credit}</strong> · {visual.description}
        </p>}
        <dialog ref={dialog} aria-label={REVIEW_BRANDS[brand] + ' graphic'} onClose={() => setPng('')}
          className="m-auto w-[min(90vw,64dvh)] rounded-xl bg-white shadow-xl backdrop:bg-slate-950/75">
          {ready && png && <img src={png} alt={title} className="block w-full" />}
          <div className="flex items-center justify-between p-2">
            {!preview && <a className="tr-btn-ghost rounded-md px-3 py-2" href={ready && png || undefined} download={topicId + '.png'}>
              <Download size={16} /> Save PNG
            </a>}
            <button type="button" className="tr-btn-ghost ml-auto rounded-md px-3 py-2" onClick={() => dialog.current?.close()}>
              <X size={16} /> Close
            </button>
          </div>
        </dialog>
      </div>
      {walkthrough && !comparison && <FrontageWalkthrough walk={walkthrough} />}
      {readOnly ? items.map(item => (
        <section key={item.id} className={'border-t border-trellis-line pt-3 ' + (preview ? 'sm:col-start-2' : '')}>
          <h3 className="mb-2 text-sm font-bold">{item.channel === 'facebook' ? 'Facebook' : 'Instagram'}</h3>
          <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-slate-800">{item.caption}</p>
        </section>
      )) : <div className={'grid min-w-0 gap-5 border-t border-trellis-line pt-2 sm:col-start-2 ' +
          (items.length > 1 ? 'xl:grid-cols-2' : '')}>
        {items.map(item => <ChannelReview key={item.id} item={item} busy={props.busy} canReview={ready} onDecide={props.onDecide} />)}
      </div>}
      <footer className={'flex items-start gap-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-700 ' +
        (comparison ? '' : 'sm:col-start-2')}>
        <BookOpen className="mt-0.5 shrink-0 text-emerald-700" size={17} />
        <div>
          <p><strong>Source · {source.title}</strong> — {source.evidence}</p>
          {link && (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <a href={link} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
                className="inline-flex min-h-8 items-center gap-1 font-semibold text-trellis-brand underline underline-offset-2">
                {publicObservation ? new URL(link).hostname : 'Brand website'} <ExternalLink size={14} aria-hidden="true" />
                <span className="sr-only">Open source in a new tab</span>
              </a>
              {!preview && publicObservation && source.observedAt && <span className="text-xs text-trellis-muted">
                Checked <time dateTime={source.observedAt}>{observedTime.format(new Date(source.observedAt))}</time>
              </span>}
            </div>
          )}
          <code className="mt-1 block break-all text-xs text-trellis-muted">{source.path}</code>
        </div>
      </footer>
      {props.children}
    </article>
  );
}
