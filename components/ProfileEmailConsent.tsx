import React from 'react';
import { profileEmailConsent } from '../services/profileEmailConsent.mjs';

export type ConsentStatus = ReturnType<typeof profileEmailConsent>;
export const consentLabels = {
  subscribed: 'Subscribed',
  not_opted_in: 'Not opted in',
  unsubscribed: 'Unsubscribed',
  unverified: 'Unverified',
} as const;

const badgeColors: Record<ConsentStatus, string> = {
  subscribed: 'bg-emerald-50 border-emerald-200 text-emerald-800',
  not_opted_in: 'bg-slate-100 border-slate-200 text-slate-700',
  unsubscribed: 'bg-rose-50 border-rose-200 text-rose-800',
  unverified: 'bg-amber-50 border-amber-200 text-amber-800',
  checking: 'bg-white border-slate-200 text-slate-600',
};

export function ProfileEmailConsent({ status }: { status: ConsentStatus }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-sm border px-2 py-1 text-[10px] font-bold uppercase ${badgeColors[status]}`}>
      {status === 'checking' ? 'Checking…' : consentLabels[status]}
    </span>
  );
}
