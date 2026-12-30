import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Facebook, ImagePlus, RefreshCw, Send, X } from 'lucide-react';
import { facebookDestination, prepareFacebookPost, sendFacebookPost, uploadFacebookPhoto,
  type FacebookPage, type FacebookReview, type PostDestination } from '../services/facebookPostService';

type Props = {
  page: FacebookPage;
  branchId: string;
  onPublished: () => void;
  addToast?: (message: string, type?: 'success' | 'error' | 'info') => void;
};

const action = 'min-h-11 px-4 py-2 rounded-xl text-sm font-bold disabled:opacity-50 disabled:cursor-not-allowed';
const primary = action + ' bg-emerald-700 hover:bg-emerald-800 text-white';
const secondary = action + ' bg-white border border-slate-300 text-slate-700 hover:bg-slate-50';

// Keyed by branch in Post Scheduler. Drafts stay in memory and never enter
// the generic scheduled queue. Only a confirmed receipt enters history.
export default function FacebookPostReview({ page, branchId, onPublished, addToast }: Props) {
  const [destination, setDestination] = useState<PostDestination | null>();
  const [version, setVersion] = useState(0);
  const [caption, setCaption] = useState('');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [photo, setPhoto] = useState<File>();
  const [preview, setPreview] = useState('');
  useEffect(() => {
    const url = photo ? URL.createObjectURL(photo) : '';
    setPreview(url);
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [photo]);
  const [review, setReview] = useState<FacebookReview>();
  const [confirmed, setConfirmed] = useState(false);
  const [receipt, setReceipt] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const locked = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const goBack = () => { setConfirmed(false); setReview(undefined); };

  useEffect(() => {
    let current = true;
    setDestination(undefined);
    facebookDestination(branchId, page)
      .then(t => { if (current) setDestination(t); })
      .catch(() => { if (current) setDestination(null); });
    return () => { current = false; };
  }, [branchId, page, version]);

  useEffect(() => {
    if (!review || busy || uncertain || receipt) return;
    heading.current?.focus();
    const expiry = window.setTimeout(() => {
      setConfirmed(false);
      setReview(undefined);
      setError('Review expired. Check the post again before publishing.');
    }, Math.max(0, Date.parse(review.expiresAt) - Date.now()));
    return () => window.clearTimeout(expiry);
  }, [review, busy, uncertain, receipt]);

  async function perform(label: string, work: () => Promise<void>, failure: string) {
    if (locked.current) return;
    locked.current = true;
    setBusy(label);
    setError('');
    try { await work(); }
    catch {
      setError(failure);
      addToast?.(failure, 'error');
    } finally {
      locked.current = false;
      setBusy('');
    }
  }

  function attach(file: File) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
        !/\.(jpe?g|png|webp)$/i.test(file.name) || file.size > 8 * 1024 * 1024 || !file.size) {
      setError('Choose a JPG, PNG, or WebP image up to 8 MB.');
      return;
    }
    void perform('Uploading image…', async () => {
      setImageUrl(await uploadFacebookPhoto(page, file));
      setPhoto(file);
    }, 'Image upload failed. Please check the file.');
  }

  function prepare() {
    if (!destination || !caption.trim() || review) return;
    void perform('Preparing review…', async () => {
      const result = await prepareFacebookPost(destination, { caption: caption.trim(), imageUrl });
      setConfirmed(false);
      setReview(result);
    }, 'Review unavailable. Check publishing access and existing posts before trying again.');
  }

  function publish() {
    if (!destination || !review || !confirmed || uncertain || receipt) return;
    if (Date.parse(review.expiresAt) <= Date.now()) {
      goBack();
      setError('Review expired. Check the post again.');
      return;
    }
    void perform('Sending to Facebook…', async () => {
      setConfirmed(false);
      let id: string;
      try { id = await sendFacebookPost(destination, review); }
      catch (e) { setUncertain(true); throw e; }
      setReceipt(id);
      addToast?.('Facebook confirmed the post on ' + page.pageName + '.', 'success');
      onPublished();
    }, 'Delivery could not be confirmed. Check the Page and Trellis history before another post. No automatic retry.');
  }

  return <section aria-label="Facebook Page publishing" className="rounded-2xl border border-slate-200 bg-white p-5 md:p-6 shadow-sm space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0">
        <Facebook aria-hidden size={24} className="text-blue-600 shrink-0" />
        <div className="min-w-0">
          <h2 tabIndex={-1} ref={heading} className="font-bold text-lg text-slate-900">{review ? 'Review Facebook post' : 'Facebook'} · {page.pageName}</h2>
          <p className="text-xs text-slate-500 break-words">Page {page.pageId} · {page.appLabel} · App {page.appId}</p>
        </div>
      </div>
      {!review && <button type="button" disabled={!!busy || destination === undefined} className={secondary}
        onClick={() => setVersion(v => v + 1)}><RefreshCw size={14} className="inline mr-2"/>Check publishing access</button>}
    </div>
    {destination === undefined ? <p role="status">Checking publishing access…</p> :
      !destination ? <p className="text-sm text-slate-600">An owner or administrator can authorize this Page in Platform Setup → Facebook Pages → Review setup. This Page requires separate publishing access.</p> :
      receipt ? <div role="status" className="space-y-3">
        <p className="text-sm text-emerald-800 break-words"><CheckCircle2 size={16} className="inline mr-2"/>Published on {page.pageName} · {receipt}</p>
        <button type="button" className={secondary} onClick={() => {
          setReceipt(''); setCaption(''); setImageUrl(null); setPhoto(undefined); goBack(); setVersion(v => v + 1);
        }}>New post</button>
      </div> : <>
        {review ? <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
          <p className="text-xs font-bold text-slate-600">Public post · {page.pageName} · Review expires at {new Date(review.expiresAt).toLocaleTimeString()}</p>
          <p className="text-sm text-slate-900 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{review.caption}</p>
        </div> : <label className="block text-sm font-semibold text-slate-800">
          Post text
          <textarea maxLength={5000} rows={4} value={caption} disabled={!!busy} onChange={e => setCaption(e.target.value)}
            className="mt-2 w-full rounded-xl border border-slate-300 p-3 font-normal" placeholder="Write a post for this Page" />
        </label>}
        {preview && <img src={preview} alt="Photo selected for this Facebook post" className="max-h-80 max-w-full rounded-xl object-contain"/>}
        {!review ? <div className="flex flex-wrap items-center gap-3">
          <input type="file" className="hidden" ref={input} accept="image/jpeg,image/png,image/webp"
            onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) attach(file); }}/>
          <button type="button" disabled={!!busy} className={secondary} onClick={() => {
            if (imageUrl) { setImageUrl(null); setPhoto(undefined); } else input.current?.click();
          }}>
            {imageUrl ? <><X size={15} className="inline mr-1"/>Remove photo</> : <><ImagePlus size={16} className="inline mr-2"/>Upload photo</>}
          </button>
          <button type="button" className={primary} disabled={!!busy || !caption.trim()} onClick={prepare}>Review post</button>
          <p className="w-full text-xs text-slate-500">Optional photos upload to public Trellis storage. Review does not publish or schedule a post.</p>
        </div> : !uncertain && <>
          <label className="flex gap-3 items-start text-sm font-semibold text-slate-800">
            <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={confirmed} disabled={!!busy} onChange={e => setConfirmed(e.target.checked)}/>
            I approve this exact post for immediate public posting on {page.pageName}.
          </label>
          <div className="flex flex-wrap gap-3">
            <button type="button" className={secondary} disabled={!!busy} onClick={goBack}>Edit draft</button>
            <button type="button" className={primary} disabled={!!busy || !confirmed} onClick={publish}><Send size={16} className="inline mr-2"/>Publish now to {page.pageName}</button>
          </div>
        </>}
      </>}
    {busy && <p role="status" className="text-sm text-slate-500">{busy}</p>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </section>;
}
