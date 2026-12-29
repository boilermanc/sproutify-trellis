import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(async ({ mode, command }) => {
    return {
      ...(mode === 'autopilot' && {
        envPrefix: 'TRELLIS_FIXTURE_',
        optimizeDeps: { entries: ['scripts/autopilot/preview.tsx'] },
      }),
      server: {
        port: Number(process.env.PORT) || 3000,
        host: 'localhost',
        watch: { ignored: ['**/.trellis/autopilot*.local'] },
      },
      plugins: [react(), command === 'serve' && (await import('./scripts/autopilot/local')).autopilotPreview()],
      define: {
        // API keys are fetched from Supabase tenant_secrets at runtime.
        // Do NOT inject secrets via Vite define — they end up in the client bundle.
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      }
    };
});
