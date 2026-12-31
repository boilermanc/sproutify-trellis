import { execFile } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { captureSite } from './capture.ts';
import { evening, runNight, type Queue } from './nightly.ts';

const endpoint = 'https://horvjqqifgrzxesuxtfm.supabase.co/functions/v1/sweetwater-nightly';

export function scheduledQueue(env: NodeJS.ProcessEnv, request = fetch): Queue {
  // Never forward a GitHub request credential to Supabase, or a Hub credential to a runner.
  const issuer = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL || '');
  const requestToken = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!requestToken || issuer.protocol !== 'https:' || !issuer.hostname.endsWith('.actions.githubusercontent.com')) {
    throw new Error('Missing workflow identity');
  }
  issuer.searchParams.set('audience', 'trellis-sweetwater-nightly');
  async function post(payload: object) {
    // Tokens are short-lived. Long nights can exceed an individual token lifetime.
    const identity = await request(issuer, {
      headers: { Authorization: 'Bearer ' + requestToken }, redirect: 'error', signal: AbortSignal.timeout(10_000),
    });
    const jwt = identity.ok && (await identity.json()).value;
    if (!jwt || typeof jwt !== 'string') throw new Error('No workflow identity');
    const response = await request(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(25_000),
      headers: { Authorization: 'Bearer ' + jwt, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const reply = response.ok && await response.json();
    if (reply?.ok !== true) throw new Error('Queue unavailable');
    return reply.result;
  }
  async function accepted(payload: object) {
    const result = await post(payload);
    if (typeof result !== 'boolean') throw new Error('Unexpected response');
    return result;
  }
  return {
    claim: night => accepted({ action: 'claim', night }),
    async candidates(night, domains) {
      const result = await post({ action: 'candidates', night, domains });
      if (!Array.isArray(result) || !result.every(domain => domains.includes(domain))) {
        throw new Error('Invalid candidate response');
      }
      return result;
    },
    add: (night, item) => accepted({ action: 'add', night, item }),
    async finish(night, { checked, failed, error }, outcomes) {
      await post({ action: 'finish', night, checked, failed, error, outcomes });
    },
  };
}

export async function directory(night: string, limit: number) {
  const path = fileURLToPath(new URL('./discover.py', import.meta.url));
  const windows = process.platform === 'win32';
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(path|home|temp|tmp|tmpdir|pythonpath|systemroot|localappdata|userprofile|appdata)$/i.test(key)));
  const { stdout } = await promisify(execFile)(windows ? 'py' : 'python',
    [...(windows ? ['-3.11'] : []), '-B', path, night, String(limit)],
    { timeout: 180_000, windowsHide: true, env });
  return JSON.parse(stdout);
}

async function main() {
  const night = evening(new Date());
  if (!night || process.env.GITHUB_EVENT_NAME !== 'schedule' || process.env.GITHUB_REF !== 'refs/heads/main') {
    throw new Error('Outside the scheduled window');
  }
  const skipped: Record<string, number> = {};
  const result = await runNight(night, scheduledQueue(process.env), directory, captureSite, reason => {
    skipped[reason] = (skipped[reason] || 0) + 1;
  });
  // Only aggregate counts go to the workflow log. Never log sites, addresses, drafts, or credentials.
  console.log(night, result ?? 'Already claimed', skipped);
  if (result?.error) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error('Nightly search could not confirm a completed run. Check Trellis before retrying.');
    process.exitCode = 1;
  });
}
