import { supabase } from '../lib/supabase';
import { readGa4Report } from './frontageAnalytics.mjs';
import { readMorningBriefReport } from './ga4Reports.mjs';
import { morningBrief } from '../supabase/functions/ga4-analytics/morningBrief.mjs';

export type Ga4Window = 7 | 30 | 90;
export type Ga4Report = ReturnType<typeof readGa4Report> | ReturnType<typeof readMorningBriefReport>;

export async function fetchGa4Report(branchId: string, days: Ga4Window, branchSlug: string): Promise<Ga4Report> {
  const { data, error } = await supabase.functions.invoke('ga4-analytics', {
    body: { branch_id: branchId, window_days: days },
  });
  if (error) throw new Error('Google Analytics report unavailable');
  // The slug selects the expected response shape locally. The server derives
  // its own branch from the caller's access and the requested branch ID.
  return branchSlug === morningBrief ? readMorningBriefReport(data, branchId, days) : readGa4Report(data, branchId, days);
}
