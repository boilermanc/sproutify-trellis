import { adminClient } from '../_shared/posthog.ts';
import { createFrontageLeadsHandler } from './handler.mjs';

Deno.serve(createFrontageLeadsHandler({
  getHub: adminClient,
  getSecret: () => Deno.env.get('FRONTAGEIQ_TRELLIS_LEADS_SECRET'),
  getOwnerBinding: () => Deno.env.get('FRONTAGEIQ_TRELLIS_OWNER_BINDING'),
}));
