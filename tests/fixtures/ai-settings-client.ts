// Fixture-only replacement for lib/supabase.ts, including when opened directly.
export const supabase = {
  functions: {
    async invoke(name: string, { body }: { body: { op: string; apiKey?: string } }) {
      if (name === 'posthog-connections' && body.op === 'list') {
        return { data: { connections: [] } };
      }
      if (name === 'manus' && body.op === 'test' && body.apiKey === undefined) {
        return { data: { ok: true } };
      }
      throw new Error('Unexpected call in the offline Settings fixture.');
    },
  },
};
