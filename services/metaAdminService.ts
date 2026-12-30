import { z } from 'zod';
import { trellisPages } from './metaConnectionService.ts';

const statusSchema = z.strictObject({
  appId: z.string(), appLabel: z.string(),
  pageId: z.string(), pageName: z.string(),
  state: z.enum(['blocked', 'missing_secret', 'ready', 'approved']),
  canRotate: z.literal(false), revision: z.string().regex(/^[0-9a-f]{64}$/),
}).refine(input => trellisPages.some(page => page.pageId === input.pageId && page.pageName === input.pageName &&
  page.appId === input.appId && page.appLabel === input.appLabel));
const statusResponse = statusSchema.safeExtend({ success: z.literal(true) });

export type MetaAdminStatus = z.infer<typeof statusSchema>;
export interface MetaAdminClient {
  status(branchId: string): Promise<MetaAdminStatus>;
  approve(branchId: string, status: MetaAdminStatus): Promise<void>;
}

export function validateAdminStatusForBranch(input: unknown, slug: string): MetaAdminStatus {
  const status = statusSchema.parse(input);
  if (!trellisPages.some(page => page.slug === slug && page.pageId === status.pageId)) {
    throw new Error('Unexpected Page for this brand.');
  }
  return status;
}

type Transport = (body: Record<string, string>) => Promise<unknown>;
async function invoke(body: Record<string, string>) {
  const { supabase } = await import('../lib/supabase');
  const { data, error } = await supabase.functions.invoke('social-oauth', { body });
  if (error) throw new Error('Meta administration unavailable.');
  return data;
}

export function createMetaAdminClient(send: Transport): MetaAdminClient {
  const target = (branchId: string) => ({ branchId: z.uuid().parse(branchId), platform: 'facebook' });
  return {
    async status(branchId) {
      const result = await send({ ...target(branchId), action: 'adminStatus' });
      const { success, ...status } = statusResponse.parse(result);
      return status;
    },
    async approve(branchId, input) {
      const { state, pageId, appId, revision } = statusSchema.parse(input);
      if (state !== 'ready') throw new Error('Refresh the administrator status before continuing.');
      const result = await send({ ...target(branchId), action: 'adminApprove', pageId, appId, revision });
      z.strictObject({ success: z.literal(true) }).parse(result);
    },
  };
}

export const metaAdminService = createMetaAdminClient(invoke);
