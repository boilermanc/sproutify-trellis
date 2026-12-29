import { z } from 'zod';

const id = z.string().regex(/^[1-9]\d{0,29}$/);
const statusSchema = z.strictObject({
  appId: id, appLabel: z.string().min(1).max(120),
  pageId: id, pageName: z.string().min(1).max(120),
  state: z.enum(['blocked', 'needs_rotation', 'staged', 'ready', 'approved']),
  canRotate: z.boolean(), revision: z.string().regex(/^[0-9a-f]{64}$/),
});

export type MetaAdminStatus = z.infer<typeof statusSchema>;
export interface MetaAdminClient {
  status(branchId: string): Promise<MetaAdminStatus>;
  rotate(branchId: string, status: MetaAdminStatus): Promise<void>;
  approve(branchId: string, status: MetaAdminStatus): Promise<void>;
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
  async function confirm(action: 'adminApprove' | 'adminRotate', branchId: string, input: MetaAdminStatus) {
    const { state, canRotate, pageId, appId, revision } = statusSchema.parse(input);
    if (action === 'adminRotate' ? state !== 'staged' || !canRotate : state !== 'ready') {
      throw new Error('Refresh the administrator status before continuing.');
    }
    const result = await send({ ...target(branchId), action, pageId, appId, revision });
    z.strictObject({ success: z.literal(true) }).parse(result);
  }
  return {
    async status(branchId) {
      const result = await send({ ...target(branchId), action: 'adminStatus' });
      const { success, ...status } = statusSchema.extend({ success: z.literal(true) }).parse(result);
      return status;
    },
    rotate: (branchId, status) => confirm('adminRotate', branchId, status),
    approve: (branchId, status) => confirm('adminApprove', branchId, status),
  };
}

export const metaAdminService = createMetaAdminClient(invoke);
