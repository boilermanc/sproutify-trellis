import { createClient } from 'npm:@supabase/supabase-js@2.90.1';
import { createHandler } from './handler.ts';

Deno.serve(createHandler({
  placesKey: () => Deno.env.get('SWEETWATER_GOOGLE_PLACES_API_KEY'),
  authorize: async token => {
    const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await client.auth.getUser(token);
    if (error || !data.user) return { allowed: false, reserve: async () => false };
    // Runs as the authenticated caller; the DB checks immutable user ID,
    // current membership and the signed JWT's aal2 claim. No service-role access.
    const membership = await client.rpc('sw_signalscout_can_access');
    return {
      allowed: !membership.error && membership.data === true,
      reserve: async () => !(await client.rpc('sw_signalscout_reserve_search')).error,
    };
  },
}));
