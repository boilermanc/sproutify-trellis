import { supabase } from '../lib/supabase';
import { readConfirmationReport } from './morningBriefCounts.mjs';

export async function fetchConfirmationReport(branchId: string, days: 7 | 30 | 90) {
  const { data, error } = await supabase.functions.invoke('morning-brief-counts', {
    body: { branch_id: branchId, window_days: days },
  });
  if (error) throw new Error('Confirmation report unavailable');
  return readConfirmationReport(data, branchId, days);
}
