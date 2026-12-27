import { supabase } from '../lib/supabase';
import { AI_CONFIGURED } from './aiBackend';

// Client wrapper for the `manus` Edge Function. The Manus API key lives in
// tenant_secrets and never reaches the browser — every call is proxied
// server-side by the edge function. Phase 2 adds research(leadId) + status.

export interface ManusTestResult {
  ok: boolean;
  error?: string;
}

export interface LeadResearchAttachment {
  name: string;
  url: string;
  size: number | null;
}

export type LeadResearchStatus = 'queued' | 'running' | 'complete' | 'failed';

export interface LeadResearch {
  id: string;
  lead_id: string;
  profile_id: string;
  branch_id: string;
  manus_task_id: string;
  manus_task_url: string | null;
  status: LeadResearchStatus;
  model: string | null;
  result_md: string | null;
  attachments: LeadResearchAttachment[];
  error: string | null;
  credit_usage: number | null;
  created_at: string;
  completed_at: string | null;
}

export interface StartDeepDiveResult {
  ok: boolean;
  error?: string;
  research_id?: string;
}

/** Kick off a Manus deep-dive research task for a lead. Result arrives async. */
export async function startDeepDive(leadId: string): Promise<StartDeepDiveResult> {
  const failed = { ok: false, error: 'Could not confirm the deep dive. Check its status before retrying.' };
  try {
    const { data, error } = await supabase.functions.invoke('manus', {
      body: { op: 'research', leadId },
    });
    if (error) {
      if (error.context?.status === 401) return { ok: false, error: 'Sign in again to run a deep dive.' };
      if (error.context?.status === 403) return { ok: false, error: 'Research access is required for this lead.' };
      return failed;
    }
    if (data?.ok === true && !data.error && typeof data.research_id === 'string' && data.research_id) {
      return { ok: true, research_id: data.research_id };
    }
    if (data?.ok === false && data.code === 'MANUS_NOT_CONFIGURED') {
      return { ok: false, error: 'A Trellis owner or admin must configure Manus in Settings.' };
    }
    // Older deployments can send provider diagnostics in a successful HTTP response.
    return failed;
  } catch {
    return failed;
  }
}

/** Latest deep-dive status per lead id, for at-a-glance list badges. */
export async function fetchResearchStatusByLead(
  leadIds: string[],
): Promise<Record<string, LeadResearchStatus>> {
  const ids = [...new Set(leadIds.filter(Boolean))];
  if (ids.length === 0) return {};
  const map: Record<string, LeadResearchStatus> = {};
  const batchSize = 200;
  for (let i = 0; i < ids.length; i += batchSize) {
    const slice = ids.slice(i, i + batchSize);
    const { data, error } = await supabase
      .from('lead_research')
      .select('lead_id, status, created_at')
      .in('lead_id', slice)
      .order('created_at', { ascending: false });
    if (error) {
      console.error('[manus] fetchResearchStatusByLead failed:', error.message);
      continue;
    }
    // Rows are newest-first, so the first row seen for a lead is its latest status.
    for (const row of data || []) {
      if (!map[row.lead_id]) map[row.lead_id] = row.status as LeadResearchStatus;
    }
  }
  return map;
}

/** Fetch all deep-dive research rows for a lead, newest first. */
export async function fetchLeadResearch(leadId: string): Promise<LeadResearch[]> {
  const { data, error } = await supabase
    .from('lead_research')
    .select('*')
    .eq('lead_id', leadId)
    .order('created_at', { ascending: false });
  if (error) {
    console.error('[manus] fetchLeadResearch failed:', error.message);
    return [];
  }
  return (data || []) as LeadResearch[];
}

/**
 * Validate a Manus API key against the Manus API. Pass a freshly-typed key to
 * verify it before saving; omit it to test the key already stored in the vault.
 */
export async function testManusConnection(apiKey?: string): Promise<ManusTestResult> {
  const failure = { ok: false, error: 'Unable to verify the Manus connection.' };
  try {
    const typed = apiKey?.trim();
    const { data, error } = await supabase.functions.invoke('manus', {
      body: typed && typed !== AI_CONFIGURED ? { op: 'test', apiKey: typed } : { op: 'test' },
    });
    // Older handlers can return raw provider diagnostics. Never render them.
    return !error && data?.ok === true && !data.error ? { ok: true } : failure;
  } catch {
    return failure;
  }
}
