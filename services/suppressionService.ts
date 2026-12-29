import { supabase } from '../lib/supabase';

// The Hub suppression list (unsubscribes + hard bounces + complaints). Trellis
// reads consent live from spokes, but keeps its own do-not-email list on the Hub
// (populated by the `unsubscribe` and `resend-webhook` edge functions). Campaign
// audiences are filtered against this so suppressed addresses are never emailed.
//
// Suppressions are scoped: 'global' rows (bounces, complaints, all-brand unsubs)
// suppress everywhere; a '<branch slug>' row suppresses only that brand. Pass the
// branch scopes in play so the preview count matches what the sender will actually
// skip: 'global' is always included, plus any branch scopes given. Passing no
// scopes returns global-only (which mirrors a multi-branch campaign's send scope).
export async function fetchSuppressedEmails(branchScopes: string[] = []): Promise<Set<string>> {
  try {
    const scopes = Array.from(new Set(['global', ...branchScopes.map((s) => s.toLowerCase())]));
    const { data, error } = await supabase
      .from('email_suppressions')
      .select('email')
      .in('scope', scopes);
    if (error) throw error;
    return new Set((data || []).map((r: { email: string }) => String(r.email).toLowerCase()));
  } catch (e) {
    console.error('fetchSuppressedEmails failed:', e);
    return new Set(); // fail open on read — never block a send because the list didn't load
  }
}

// Reporting needs to distinguish a voluntary unsubscribe from other suppression
// reasons such as hard bounces or complaints. Unlike the send-time helper above,
// this throws on failure so the UI can show an unknown value instead of a false 0.
export async function fetchUnsubscribedEmails(branchScopes: string[] = []): Promise<Set<string>> {
  const scopes = Array.from(new Set(['global', ...branchScopes.map((scope) => scope.toLowerCase())]));
  const emails = new Set<string>();
  // A truncated list would silently mislabel people on later pages. Count rows
  // before deduplicating addresses with both global and branch records.
  let offset = 0;
  let expected: number | null = null;
  do {
    const { data, error, count } = await supabase
      .from('email_suppressions')
      .select('email', { count: 'exact' })
      .eq('reason', 'unsubscribe')
      .in('scope', scopes)
      .order('email').order('scope')
      .range(offset, offset + 999);
    if (error) throw error;
    if (!data || count == null || (expected !== null && count !== expected)
      || offset + data.length > count || (!data.length && offset < count)) {
      throw new Error('Incomplete unsubscribe records');
    }
    expected = count;
    for (const row of data) {
      const email = row.email?.trim().toLowerCase();
      if (email) emails.add(email);
    }
    offset += data.length;
  } while (offset < expected);
  return emails;
}
