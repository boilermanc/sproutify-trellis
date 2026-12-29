import React, { useEffect, useMemo } from 'react';
import { Branch, BranchSocialAccountsMap, SocialAccount } from '../types';
import { PROJECT_CHANNEL_ID } from '../supabase/functions/_shared/youtube-project.mjs';

interface Props {
  branchSlug: string | null;
  branches: Branch[];
  accountsByBranch: BranchSocialAccountsMap;
  value: string;
  onChange: (accountId: string) => void;
  disabled?: boolean;
}

export function activeYouTubeAccounts(
  branchSlug: string | null,
  branches: Branch[],
  accountsByBranch: BranchSocialAccountsMap,
): SocialAccount[] {
  const branch = branches.find(candidate => candidate.slug === branchSlug);
  if (!branch) return [];
  return (accountsByBranch[branch.id] || []).filter(account =>
    account.platform === 'youtube'
    && account.external_account_id !== PROJECT_CHANNEL_ID
    && account.metadata?.analytics_only !== true
    && Boolean(account.id)
    && account.status === 'active'
    && account.is_connected,
  );
}

export function youtubeAccountLabel(accountId: string | null, accountsByBranch: BranchSocialAccountsMap): string {
  if (!accountId) return 'Legacy destination';
  const account = Object.values(accountsByBranch).flat().find(candidate => candidate.id === accountId);
  return account ? (account.display_name || account.handle || 'YouTube channel') : 'Unavailable channel';
}

const YouTubeAccountSelector: React.FC<Props> = ({ branchSlug, branches, accountsByBranch, value, onChange, disabled }) => {
  const accounts = useMemo(
    () => activeYouTubeAccounts(branchSlug, branches, accountsByBranch),
    [branchSlug, branches, accountsByBranch],
  );

  useEffect(() => {
    if (accounts.some(account => account.id === value)) return;
    const preferred = accounts.find(account => account.is_primary) || accounts[0];
    onChange(preferred?.id || '');
  }, [accounts, value, onChange]);

  return <label className="block text-[10px] font-black uppercase tracking-widest text-slate-500">
    YouTube channel
    <select
      value={value}
      onChange={event => onChange(event.target.value)}
      disabled={disabled || accounts.length === 0}
      className="mt-2 min-h-11 w-full border border-slate-200 bg-white px-3 py-2.5 text-xs font-bold normal-case tracking-normal text-slate-700 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 disabled:bg-slate-100 disabled:text-slate-400"
    >
      {accounts.length === 0 && <option value="">No publishing channel connected</option>}
      {accounts.map(account => <option key={account.id} value={account.id}>
        {account.display_name || account.handle}{account.is_primary ? ' · primary' : ''} ({account.handle})
      </option>)}
    </select>
    {accounts.length === 0 && <span className="mt-1.5 block normal-case font-medium tracking-normal text-amber-600">Publishing requires upload permission. Analytics-only channels appear in Reports.</span>}
  </label>;
};

export default YouTubeAccountSelector;
