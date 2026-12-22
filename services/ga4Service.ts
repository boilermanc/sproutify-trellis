import { supabase } from '../lib/supabase';
import { readGa4Report } from './frontageAnalytics.mjs';

export type Ga4Window = 7 | 30 | 90;
export type Ga4Report = ReturnType<typeof readGa4Report>;

export async function fetchGa4Report(branchId: string, days: Ga4Window): Promise<Ga4Report> {
  const { data, error } = await supabase.functions.invoke('ga4-analytics', {
    body: { branch_id: branchId, window_days: days },
  });
  if (error) throw new Error('Google Analytics report unavailable');
  return readGa4Report(data, branchId, days);
}
