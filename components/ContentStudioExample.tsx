import type { ReactNode } from 'react';
import { ChevronDown, Film, Image as ImageIcon, Leaf, Mic, Music2 } from 'lucide-react';
import type { ViewState } from '../types';
import type { ContentStudioView } from '../services/contentStudioViews';

const gardenPhoto = import.meta.env.BASE_URL + 'studio-examples/windowsill-herbs.webp';

function Sheet({ label, title, children }: { label: string; title: string; children: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-200 bg-white px-4 py-3">
        <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">{label}</p>
        <p className="mt-0.5 text-base font-bold text-slate-950">{title}</p>
      </div>
      <div className="px-4 py-3 text-sm text-slate-700">{children}</div>
    </div>
  );
}

function Rows({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="divide-y divide-slate-100">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
          <dt className="min-w-0 text-slate-600">{label}</dt>
          <dd className="shrink-0 text-right font-bold text-slate-900">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Photo({ className = '' }: { className?: string }) {
  return <img src={gardenPhoto} alt="" width="900" height="600" decoding="async" className={'block object-cover ' + className} />;
}

function CardMockup() {
  return (
    <div className="mx-auto flex aspect-square w-full max-w-[16rem] flex-col justify-between overflow-hidden rounded-xl bg-[#153525] p-5 text-[#f9f3db] shadow-md sm:p-6">
      <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest">
        <Leaf size={15} aria-hidden="true" /> Sproutify
      </div>
      <blockquote className="relative font-serif text-[2rem] leading-[0.98] tracking-tight sm:text-[2.25rem]">
        Small things grow into <em className="text-[#cbdc9f]">good things.</em>
      </blockquote>
      <p className="border-t border-[#779262] pt-3 text-[11px] font-bold uppercase tracking-widest">A garden reminder</p>
    </div>
  );
}

function CarouselMockup() {
  return (
    <ol aria-label="Carousel slides" className="grid grid-cols-3 gap-1.5 sm:gap-2">
      <li className="relative isolate flex min-h-32 flex-col justify-between overflow-hidden rounded-lg bg-[#153525] p-2 text-white sm:min-h-40 sm:p-3">
        <Photo className="absolute inset-0 -z-10 h-full w-full object-[66%_center] brightness-[0.47]" />
        <span className="text-xs font-bold" aria-label="Slide 1 of 3">01</span>
        <span className="font-serif text-sm leading-tight sm:text-lg">Fresh herbs on your windowsill</span>
      </li>
      <li className="flex min-h-32 flex-col justify-between rounded-lg bg-[#dce9b2] p-2 text-[#183827] sm:min-h-40 sm:p-3">
        <span className="text-xs font-bold" aria-label="Slide 2 of 3">02</span>
        <span className="font-serif text-sm leading-tight sm:text-lg">Pick basil as you cook</span>
      </li>
      <li className="flex min-h-32 flex-col justify-between rounded-lg bg-[#153525] p-2 text-[#f9f3db] sm:min-h-40 sm:p-3">
        <span className="text-xs font-bold" aria-label="Slide 3 of 3">03</span>
        <span className="font-serif text-sm leading-tight sm:text-lg">Shop the herb starter kit</span>
      </li>
    </ol>
  );
}

function VideoStill({ title, time, vertical = false }: { title: string; time: string; vertical?: boolean }) {
  return (
    <div className={'relative isolate mx-auto overflow-hidden rounded-xl bg-[#153525] text-white shadow-sm ' + (vertical ? 'aspect-[9/16] w-32' : 'aspect-video w-full max-w-sm')}>
      <Photo className="absolute inset-0 -z-10 h-full w-full object-[67%_center]" />
      <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-black via-black/80 to-transparent p-3 pt-8">
        <span className="text-sm font-bold leading-tight">{title}</span>
        <span className="shrink-0 rounded bg-black/70 px-1.5 py-0.5 font-mono text-xs">{time}</span>
      </div>
    </div>
  );
}

function Waveform() {
  return (
    <div aria-hidden="true" className="my-3 flex h-9 items-center gap-1 rounded-lg bg-emerald-50 px-3">
      {[30, 50, 72, 44, 62, 88, 50, 33, 45, 77, 64, 95, 78, 50, 38, 66, 52, 85, 65, 42, 57, 30, 20].map((height, index) => (
        <span key={index} className="flex-1 rounded-full bg-emerald-700/65" style={{ height: height + '%' }} />
      ))}
    </div>
  );
}

interface StudioExample {
  title: string;
  caption: string;
  render: () => ReactNode;
}

const examples: Partial<Record<ViewState, StudioExample>> = {
  'card-studio': {
    title: 'Instagram quote card',
    caption: 'One finished square graphic, with the quote, layout, and brand styling already in place.',
    render: () => <CardMockup />,
  },
  'video-ad-lab': {
    title: 'Three-slide carousel ad',
    caption: 'The opening image stops the scroll, the next slide shows a benefit, and the last asks people to shop. You can also start with a single image or video.',
    render: () => <CarouselMockup />,
  },
  'social-hub': {
    title: 'Instagram post draft',
    caption: 'A caption and image you can review before adding the post to your content plan.',
    render: () => (
      <Sheet label="Instagram draft" title="The windowsill herb garden">
        <Photo className="mb-3 aspect-[3/1] w-full rounded-lg object-[center_45%]" />
        <p>Start with basil, mint, and one sunny window. Which herb would you grow first?</p>
      </Sheet>
    ),
  },
  'content-intelligence': {
    title: 'Content opportunity brief',
    caption: 'A specific audience question, a proposed piece of content, and a way to measure how it performs.',
    render: () => (
      <Sheet label="Content opportunity" title="Why does indoor basil wilt?">
        <Rows rows={[['Audience question', 'How often should I water?'], ['Proposed format', '30-second how-to'], ['Track after posting', 'Saves and shares']]} />
      </Sheet>
    ),
  },
  'reddit-growth': {
    title: 'Promoted Reddit post',
    caption: 'The draft includes the headline and destination. Campaign setup determines the audience and budget.',
    render: () => (
      <Sheet label="Reddit · promoted draft" title="You can grow basil in a one-bedroom apartment">
        <p>One sunny window is enough to get started. See what goes into a small indoor herb garden.</p>
        <p className="mt-3 inline-block rounded-full bg-orange-100 px-3 py-1 font-bold text-orange-950">Learn more</p>
      </Sheet>
    ),
  },
  'media-generation': {
    title: 'Generated product shot',
    caption: 'One reusable shot for a larger edit, made from a prompt or reference image.',
    render: () => <VideoStill title="Slow push toward the basil" time="0:05" />,
  },
  'motion-posts': {
    title: 'Animated photo post',
    caption: 'Two frames from the same photo show the slow zoom. The result is a short social video.',
    render: () => (
      <div className="grid grid-cols-2 gap-2">
        {['Start', 'After zoom'].map((label, index) => (
          <div key={label} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="aspect-[4/3] overflow-hidden">
              <Photo className={'h-full w-full object-[65%_center] ' + (index === 1 ? 'scale-150' : '')} />
            </div>
            <p className="p-2 text-center text-xs font-bold text-slate-700">{label}</p>
          </div>
        ))}
      </div>
    ),
  },
  'promo-studio': {
    title: 'Product promo storyboard',
    caption: 'A promo has a beginning, product walkthrough, and closing message. Product footage, voiceover, and music come together in the preview.',
    render: () => (
      <Sheet label="30-second app promo" title="Grow something this week">
        <Rows rows={[['Opening · 0:00', 'Meet your garden planner'], ['Walkthrough · 0:06', 'Plan your first planting'], ['Closing · 0:24', 'Start a garden today']]} />
      </Sheet>
    ),
  },
  'post-scheduler': {
    title: 'Publishing queue',
    caption: 'See what’s scheduled, which channel it goes to, and when it’s due to publish.',
    render: () => (
      <Sheet label="Upcoming posts · Eastern time" title="The week ahead">
        <Rows rows={[['Basil care · Instagram', 'Mon · 9:00 AM'], ['Herb kit · Facebook', 'Wed · 12:00 PM'], ['Garden reminder · Instagram', 'Fri · 10:30 AM']]} />
      </Sheet>
    ),
  },
  'ad-performance': {
    title: 'Paid creative comparison',
    caption: 'Compare click-through rates across ads using figures imported from Meta Ads Manager. These numbers are illustrative.',
    render: () => (
      <Sheet label="Meta ads · click-through rate" title="Herb kit campaign">
        <Rows rows={[['Windowsill carousel', '2.4%'], ['Starter kit photo', '1.6%'], ['Basil video', '1.1%']]} />
      </Sheet>
    ),
  },
  'post-performance': {
    title: 'Organic post results',
    caption: 'See which published posts people saved or shared. These numbers are illustrative.',
    render: () => (
      <Sheet label="Instagram · organic posts" title="Most saved this week">
        <Rows rows={[['How to water basil', '42 saves'], ['Small things grow', '29 saves'], ['Spring planting tips', '18 saves']]} />
      </Sheet>
    ),
  },
  'clip-studio': {
    title: 'Vertical YouTube Short',
    caption: 'A short, scripted video based on source material, with narration, shots, and on-screen captions.',
    render: () => <VideoStill title="3 ways to keep basil alive" time="0:28" vertical />,
  },
  transcriptions: {
    title: 'Editable transcript',
    caption: 'Review the transcript and download plain text or caption files for the original recording.',
    render: () => (
      <Sheet label="Transcript · recording" title="Indoor herbs Q&A">
        <div className="flex gap-2"><Mic size={16} className="mt-0.5 shrink-0 text-emerald-800" aria-hidden="true" /><p>“If your basil wilts every afternoon, check the soil before you add water. It might just need shade during the hottest part of the day.”</p></div>
        <p className="mt-3 font-mono text-xs font-semibold text-emerald-800">TXT · SRT · VTT</p>
      </Sheet>
    ),
  },
  'trellis-studio': {
    title: 'Mastered background music',
    caption: 'Review individual tracks in a session, then combine the approved tracks into one master.',
    render: () => (
      <Sheet label="Session master" title="Morning in the greenhouse">
        <Waveform />
        <Rows rows={[['Approved tracks', '3 tracks'], ['Master mix', '08:42']]} />
      </Sheet>
    ),
  },
  'studio-albums': {
    title: 'Album with cover and track list',
    caption: 'An album packages the tracks, cover art, and release details together.',
    render: () => (
      <Sheet label="Album release" title="Windowsill Sessions">
        <div className="grid grid-cols-[4rem_minmax(0,1fr)] items-start gap-3">
          <Photo className="aspect-square w-full rounded-lg object-[66%_center]" />
          <Rows rows={[['First Light', '2:38'], ['Watering Day', '3:04'], ['Windows Open', '3:00']]} />
        </div>
      </Sheet>
    ),
  },
  'trellis-episodes': {
    title: 'Episode ready for review',
    caption: 'The episode brings together the music, artwork, video, and publishing details for a single release.',
    render: () => (
      <Sheet label="Episode preview" title="Morning in the greenhouse">
        <ul className="space-y-2.5">
          <li className="flex items-center gap-2"><Music2 size={16} className="text-emerald-800" aria-hidden="true" /> Session music master</li>
          <li className="flex items-center gap-2"><ImageIcon size={16} className="text-emerald-800" aria-hidden="true" /> Cover and thumbnail</li>
          <li className="flex items-center gap-2"><Film size={16} className="text-emerald-800" aria-hidden="true" /> Episode video</li>
        </ul>
      </Sheet>
    ),
  },
} satisfies Record<ContentStudioView, StudioExample>;

export function ContentStudioExample({ view }: { view: ViewState }) {
  const example = examples[view];
  if (!example) return null;

  return (
    <figure aria-label={'Example: ' + example.title} className="min-w-0 rounded-2xl border border-slate-200 bg-[#f5f7f3] p-4 sm:p-5">
      <p className="text-[11px] font-bold uppercase tracking-widest text-emerald-800">Sample output</p>
      <p className="mb-4 mt-1 text-lg font-bold leading-tight text-slate-900">{example.title}</p>
      {example.render()}
      <figcaption className="mt-4 text-sm leading-relaxed text-slate-600">{example.caption}</figcaption>
    </figure>
  );
}

export function ContentStudioExampleDisclosure({ view, open }: { view: ViewState; open: boolean }) {
  const example = examples[view];
  if (!example) return null;

  return (
    <details open={open} className="group mb-4 rounded-xl border border-slate-200 bg-white">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-emerald-800 hover:bg-emerald-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 [&::-webkit-details-marker]:hidden">
        <ImageIcon size={17} className="shrink-0" aria-hidden="true" />
        <span className="flex-1">Example output<span className="font-normal text-slate-600"> · {example.title}</span></span>
        <ChevronDown size={17} className="shrink-0 group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="max-w-xl px-3 pb-3 sm:px-4"><ContentStudioExample view={view} /></div>
    </details>
  );
}
