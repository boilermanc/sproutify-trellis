import { closeSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { contentDraft } from '../../services/autopilot/summary.ts';
import { apply, initialState } from '../../services/autopilot/engine.ts';
import type { Action, Snapshot } from '../../services/autopilot/types.ts';

// Load the existing CLI as a Node module so Vite's configuration bundler
// doesn't prepend code before its executable shebang.
const { validateRecord } = await import(new URL('../content-intelligence.mjs', import.meta.url).href);

// The only inputs are operator decisions. Never accept supplied jobs, copy,
// receipts, account records, URLs, or a switch to a real provider.
const day = z.iso.date();
const action = z.union([
  z.strictObject({
    type: z.literal('configure'), enabled: z.boolean(), routes: z.record(z.string(), z.boolean()),
    limit: z.int().min(1).max(3), budgetCents: z.int().nonnegative().max(10000),
  }),
  z.strictObject({ type: z.literal('prepare'), day }),
  z.strictObject({ type: z.literal('dispatch'), day, outcome: z.enum(['success', 'failure', 'ambiguous']) }),
  z.strictObject({ type: z.enum(['approve', 'hold', 'retry', 'reconcile']), id: z.string().max(200) }),
]);
export const requestSchema = z.strictObject({ revision: z.int().nonnegative(), action });

export class Conflict extends Error {}

export function localStore(
  file = resolve('.trellis/autopilot.local'),
  { platform = process.platform, open = openSync, rename = renameSync } = {},
) {
  // Windows can briefly deny an exclusive open while a lock is being removed,
  // or atomic replacement while a reader has the snapshot open. Retry only
  // that filesystem call. EEXIST remains an immediate conflict.
  function withSharingRetry<T>(operation: () => T): T {
    const delays = [5, 15, 45];
    for (let attempt = 0; ; attempt++) {
      try {
        return operation();
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (platform !== 'win32' || attempt >= delays.length ||
          !['EPERM', 'EACCES', 'EBUSY'].includes(code ?? '')) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delays[attempt]);
      }
    }
  }

  function read(): Snapshot {
    let raw: string;
    try {
      raw = readFileSync(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { revision: 0, state: initialState() };
      throw error;
    }
    const snapshot = JSON.parse(raw);
    if (!Number.isSafeInteger(snapshot?.revision) || !Array.isArray(snapshot.state?.jobs)
      || !Array.isArray(snapshot.state.history) || typeof snapshot.state.enabled !== 'boolean') {
      throw new Error('Unreadable simulation state. Check the local queue before continuing.');
    }
    return snapshot;
  }

  // The worker and Vite can run at the same time. Claim the file before
  // re-reading, then replace the whole simulation in one same-directory rename.
  // No irreversible side effect happens between claim and commit.
  function transact(revision: number, actions: Action[], now = new Date().toISOString()): Snapshot {
    const lock = file + '.lock.local';
    let fd: number;
    try {
      fd = withSharingRetry(() => open(lock, 'wx'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new Conflict('Queue already claimed. Refresh before trying again.');
      }
      throw error;
    }
    try {
      const latest = read();
      if (revision !== latest.revision) throw new Conflict('The queue changed. Refresh before making another decision.');
      const state = actions.reduce((state, command) => apply(state, command, now), latest.state);
      for (const job of state.jobs) {
        const draft = contentDraft(job);
        if (draft) validateRecord('posts', draft, job.brand);
      }
      const snapshot = { revision: revision + 1, state };
      const temp = file + '.next.local';
      writeFileSync(temp, JSON.stringify(snapshot), { flush: true });
      withSharingRetry(() => rename(temp, file));
      return snapshot;
    } finally {
      closeSync(fd);
      unlinkSync(lock);
    }
  }
  return { read, transact };
}

export function runDay(store: ReturnType<typeof localStore>, date: string) {
  const { revision, state } = store.read();
  if (!state.enabled) throw new Error('Simulation is paused. Select fixture accounts and enable it in Trellis first.');
  day.parse(date);
  return store.transact(revision, [{ type: 'prepare', day: date }, { type: 'dispatch', day: date, outcome: 'success' }]);
}
