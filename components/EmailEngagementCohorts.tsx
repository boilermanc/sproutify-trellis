import React, { useEffect, useMemo, useState } from 'react';
import { ChartNoAxesCombined, Download, Loader2, MousePointerClick, ShoppingBag, Users, X } from 'lucide-react';
import { BranchInfo, EnrichedProfile } from '../types';
import { emailRate, engagementSummary } from '../services/emailEngagementSummary';
import {
  CampaignEmailStat,
  CampaignEngagementRecipient,
  fetchRecentCampaignEngagement,
} from '../services/emailReportingService';

type CohortCampaign = { id: string; subject: string };

interface Props {
  branch: BranchInfo;
  launches: CampaignEmailStat[];
  profiles: EnrichedProfile[];
}

interface CohortPerson {
  email: string;
  name: string;
  campaignsOpened: number;
  campaignsClicked: number;
  orderedAfterOpen: boolean;
  lastPurchaseAt: string | null;
}

interface Cohort {
  id: string;
  label: string;
  description: string;
  people: CohortPerson[];
  eligible: number;
  tone: 'emerald' | 'blue' | 'violet' | 'amber' | 'rose';
}

const csvCell = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;

const downloadCohort = (cohort: Cohort, branchSlug: string, hasOrderHistory: boolean) => {
  const header = ['Name', 'Email', 'Campaigns opened', 'Campaigns clicked', 'Ordered after open', 'Last purchase'];
  const rows = cohort.people.map((person) => [
    person.name,
    person.email,
    person.campaignsOpened,
    person.campaignsClicked,
    hasOrderHistory ? (person.orderedAfterOpen ? 'Yes' : 'No') : 'Unavailable',
    person.lastPurchaseAt || '',
  ]);
  const csv = [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${branchSlug}-${cohort.id}-${new Date().toISOString().slice(0, 10)}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
};

const EmailEngagementCohorts: React.FC<Props> = ({ branch, launches, profiles }) => {
  const summary = useMemo(() => engagementSummary(launches), [launches]);
  const campaigns = useMemo(() => launches.slice(0, 5)
    .map((row) => ({ id: row.campaign_id, subject: row.campaign_subject })), [launches]);
  // The report-level selector can narrow the global scope even further.
  // Match the same spoke display name as Reports before correlating orders.
  const branchProfiles = useMemo(() => profiles.filter((profile) => profile._spoke_name === branch.name), [profiles, branch.name]);
  const hasOrderHistory = branchProfiles.some((profile) => profile.order_stats?.last_purchase_at);
  const [recipientsByCampaign, setRecipientsByCampaign] = useState<Record<string, CampaignEngagementRecipient[]>>({});
  const [loading, setLoading] = useState(campaigns.length >= 2);
  const [error, setError] = useState<string | null>(null);
  const [selectedCohort, setSelectedCohort] = useState<Cohort | null>(null);

  useEffect(() => {
    if (campaigns.length < 2) return;
    const controller = new AbortController();
    fetchRecentCampaignEngagement(campaigns.map((campaign) => campaign.id), controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      setRecipientsByCampaign(result.recipientsByCampaign);
      setError(result.error);
      setLoading(false);
    });
    return () => controller.abort();
  }, [campaigns]);

  const cohorts = useMemo<Cohort[]>(() => {
    if (campaigns.length < 2 || loading || error) return [];

    const profileByEmail = new Map<string, EnrichedProfile>();
    for (const profile of branchProfiles) {
      const email = (profile.email || '').trim().toLowerCase();
      if (!email) continue;
      const existing = profileByEmail.get(email);
      const currentPurchase = profile.order_stats?.last_purchase_at || '';
      const existingPurchase = existing?.order_stats?.last_purchase_at || '';
      if (!existing || currentPurchase > existingPurchase) profileByEmail.set(email, profile);
    }

    const recipientLookup = new Map<string, Map<string, CampaignEngagementRecipient>>();
    for (const campaign of campaigns) {
      recipientLookup.set(
        campaign.id,
        new Map((recipientsByCampaign[campaign.id] || []).map((recipient) => [recipient.email, recipient])),
      );
    }

    const personFor = (email: string, campaignSet: CohortCampaign[]): CohortPerson => {
      const profile = profileByEmail.get(email);
      let campaignsOpened = 0;
      let campaignsClicked = 0;
      let latestOpenAt = '';
      for (const campaign of campaignSet) {
        const recipient = recipientLookup.get(campaign.id)?.get(email);
        if (recipient?.firstOpenedAt) {
          campaignsOpened++;
          if (recipient.firstOpenedAt > latestOpenAt) latestOpenAt = recipient.firstOpenedAt;
        }
        if (recipient?.firstClickedAt) campaignsClicked++;
      }
      const lastPurchaseAt = profile?.order_stats?.last_purchase_at || null;
      return {
        email,
        name: profile ? [profile.first_name, profile.last_name].filter(Boolean).join(' ').trim() : '',
        campaignsOpened,
        campaignsClicked,
        orderedAfterOpen: !!(latestOpenAt && lastPurchaseAt && lastPurchaseAt > latestOpenAt),
        lastPurchaseAt,
      };
    };

    const frequency = (
      campaignSet: CohortCampaign[],
      event: 'deliveredAt' | 'firstOpenedAt' | 'firstClickedAt',
    ) => {
      const counts = new Map<string, number>();
      for (const campaign of campaignSet) {
        for (const recipient of recipientsByCampaign[campaign.id] || []) {
          if (!recipient[event]) continue;
          counts.set(recipient.email, (counts.get(recipient.email) || 0) + 1);
        }
      }
      return counts;
    };

    const build = (
      id: string,
      label: string,
      description: string,
      take: number,
      minimum: number,
      tone: Cohort['tone'],
      event: 'firstOpenedAt' | 'firstClickedAt' = 'firstOpenedAt',
    ): Cohort => {
      const campaignSet = campaigns.slice(0, take);
      if (campaignSet.length < minimum) return { id, label, description, people: [], eligible: 0, tone };
      const eventCounts = frequency(campaignSet, event);
      const deliveredCounts = frequency(campaignSet, 'deliveredAt');
      const emails = [...eventCounts.entries()]
        .filter(([email, count]) => count >= minimum && (deliveredCounts.get(email) ?? 0) >= minimum)
        .map(([email]) => email);
      const eligible = [...deliveredCounts.values()].filter((count) => count >= minimum).length;
      return {
        id,
        label,
        description,
        people: emails.map((email) => personFor(email, campaignSet)).sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email)),
        eligible,
        tone,
      };
    };

    const both = build('opened-both', 'Opened both', 'Opened each of the latest two campaigns', 2, 2, 'emerald');
    const twoOfThree = build('opened-2-of-3', 'Opened 2 of 3', 'Repeat openers across the latest three campaigns', 3, 2, 'blue');
    const threeOfFive = build('opened-3-of-5', 'Opened 3 of 5', 'Consistently engaged across the latest five campaigns', 5, 3, 'violet');
    const clicked = build('clicked-latest-5', 'Clicked recently', 'Clicked a link in the latest five campaigns, excluding unsubscribe links', 5, 1, 'amber', 'firstClickedAt');
    const orderedPeople = both.people.filter((person) => person.orderedAfterOpen);
    const ordered: Cohort = {
      id: 'opened-both-then-ordered',
      label: 'Opened both → ordered',
      description: 'Latest purchase occurred after both tracked opens · correlated, not attributed',
      people: orderedPeople,
      eligible: both.people.length,
      tone: 'rose',
    };
    return [both, twoOfThree, threeOfFive, clicked, ordered];
  }, [campaigns, recipientsByCampaign, branchProfiles, loading, error]);

  const toneClasses: Record<Cohort['tone'], string> = {
    emerald: 'border-emerald-100 bg-emerald-50/60 text-emerald-700',
    blue: 'border-blue-100 bg-blue-50/60 text-blue-700',
    violet: 'border-violet-100 bg-violet-50/60 text-violet-700',
    amber: 'border-amber-100 bg-amber-50/60 text-amber-700',
    rose: 'border-rose-100 bg-rose-50/60 text-rose-700',
  };

  const repeat = cohorts.find((cohort) => cohort.id === 'opened-both');
  return (
    <div className="mb-6 border border-slate-200 bg-white p-4 sm:p-6">
      {summary && (
        <section aria-label="Engagement summary" className="mb-6 rounded-2xl border border-emerald-100 bg-emerald-50/50 px-4 py-4 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <ChartNoAxesCombined size={17} className="shrink-0 text-emerald-700" />
              {branch.name} engagement
            </h3>
            <span className="text-xs font-semibold text-emerald-800">{summary.period}</span>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-slate-700">{summary.text}</p>
          {repeat && repeat.eligible > 0 && (
            <p className="mt-1 text-sm leading-relaxed text-slate-700">
              Of {repeat.eligible.toLocaleString()} recipients on both recent sends,{' '}
              <strong>{repeat.people.length.toLocaleString()} opened both</strong> ({emailRate(repeat.people.length, repeat.eligible)}).
            </p>
          )}
          <p className="mt-2 text-xs text-slate-500">Reminders count as separate campaigns. Recent results can change as people engage.</p>
        </section>
      )}
      <div className="mb-5">
        <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Users size={17} className="text-emerald-600" /> Engagement cohorts
        </h3>
        <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">
          Repeat opens, high-intent clicks, and post-open purchasing
        </p>
      </div>

      {error ? (
        <div className="rounded-2xl border border-rose-100 bg-rose-50 p-4 text-xs font-bold text-rose-700">Couldn’t load engagement cohorts. {error}</div>
      ) : loading ? (
        <div className="flex items-center justify-center gap-2 py-10 text-xs font-bold text-slate-400"><Loader2 size={16} className="animate-spin" /> Loading recipient engagement…</div>
      ) : campaigns.length < 2 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-500">At least two tracked campaigns are required for repeat-engagement reporting.</div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {cohorts.map((cohort) => {
              if (cohort.id === 'opened-both-then-ordered' && !hasOrderHistory) {
                return (
                  <div key={cohort.id} className="border border-slate-200 bg-slate-50 p-4 text-slate-500">
                    <ShoppingBag size={15} className="mb-2" />
                    <p className="text-2xl font-black">—</p>
                    <p className="mt-1 text-[10px] font-black uppercase tracking-widest">{cohort.label}</p>
                    <p className="mt-2 text-xs">No order history available for {branch.name}.</p>
                  </div>
                );
              }
              const rate = cohort.eligible > 0 ? emailRate(cohort.people.length, cohort.eligible) : null;
              return (
                <button key={cohort.id} type="button" onClick={() => setSelectedCohort(cohort)} className={`min-h-11 border p-4 text-left transition hover:border-slate-400 ${toneClasses[cohort.tone]}`}>
                  <div className="mb-2 flex items-center justify-between">
                    {cohort.id.includes('ordered') ? <ShoppingBag size={15} /> : cohort.id.includes('clicked') ? <MousePointerClick size={15} /> : <Users size={15} />}
                    <span className="text-[9px] font-black uppercase tracking-widest">View people</span>
                  </div>
                  <p className="text-2xl font-black">{cohort.people.length.toLocaleString()}</p>
                  <p className="mt-1 text-[10px] font-black uppercase tracking-widest">{cohort.label}</p>
                  <p className="mt-2 text-[10px] leading-relaxed opacity-75">{cohort.description}</p>
                  {rate !== null && <p className="mt-2 text-[10px] font-black">{rate} of {cohort.eligible.toLocaleString()} eligible recipients</p>}
                </button>
              );
            })}
          </div>
          <div className="mt-4 rounded-xl bg-slate-50 px-4 py-3 text-[10px] leading-relaxed text-slate-500">
            Latest campaigns: {campaigns.map((campaign) => `“${campaign.subject}”`).join(' · ')}.
            {hasOrderHistory && ` Orders use the latest ${branch.name} order date. Timing alone cannot establish that an email caused a purchase.`}
          </div>
        </>
      )}

      {selectedCohort && (
        <div className="fixed inset-0 z-[140] flex items-center justify-center bg-slate-900/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={`${selectedCohort.label} recipients`}>
          <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 p-5">
              <div>
                <h3 className="text-lg font-black text-slate-800">{selectedCohort.label}</h3>
                <p className="text-xs text-slate-500">{selectedCohort.people.length.toLocaleString()} people · {selectedCohort.description}</p>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => downloadCohort(selectedCohort, branch.slug, hasOrderHistory)} className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-[10px] font-black uppercase tracking-widest text-slate-600 hover:bg-slate-50"><Download size={14} /> CSV</button>
                <button type="button" onClick={() => setSelectedCohort(null)} className="rounded-xl bg-slate-100 p-2 text-slate-500 hover:text-slate-900" aria-label="Close cohort"><X size={17} /></button>
              </div>
            </div>
            <div className="overflow-y-auto p-5">
              {selectedCohort.people.length === 0 ? <p className="py-10 text-center text-sm text-slate-400">No matching recipients.</p> : (
                <div className="divide-y divide-slate-100">
                  {selectedCohort.people.map((person) => (
                    <div key={person.email} className="grid gap-1 py-3 sm:grid-cols-[1fr_auto] sm:items-center">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-slate-800">{person.name || person.email}</p>
                        {person.name && <p className="truncate text-xs text-slate-500">{person.email}</p>}
                      </div>
                      <div className="flex flex-wrap gap-2 text-[9px] font-black uppercase tracking-widest text-slate-500">
                        <span>{person.campaignsOpened} opened</span>
                        <span>{person.campaignsClicked} clicked</span>
                        {person.orderedAfterOpen && <span className="text-rose-600">Ordered afterward</span>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default EmailEngagementCohorts;
