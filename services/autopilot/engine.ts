import { buildSchedule } from '../buildSchedule.ts';
import { accountIssues, accounts } from './accounts.ts';
import { generate, review } from './content.ts';
import { summarize } from './summary.ts';
import { BRANDS, CHANNELS, MAX_ATTEMPTS, type Account, type Action, type Creative, type Job, type Settings, type State } from './types.ts';

const COST_CENTS = { facebook: 2, instagram: 3 };
const REPEAT = 'This idea was already prepared for this channel. Add new verified sources and copy.';

export function initialState(): State {
  return {
    enabled: false, routes: Object.fromEntries(accounts.map(account => [account.id, false])),
    limit: 1, budgetCents: 15, jobs: [], history: [],
  };
}

function jobId(day: string, accountId: string, slot: number) {
  return `${day}:${accountId}:${slot}`;
}

function scheduleTime(job: Job) {
  const time = ['09', '13', '17'][job.slot] + (job.channel === 'instagram' ? ':15' : ':00');
  if (job.stage !== 'needs_review') return buildSchedule(`${job.day}T12:00:00`, 1, 'daily', time)[0];

  // Both credential expiry and receipt matching refer to the original
  // dispatch, even when the reviewing worker uses a different timezone.
  const saved = job.post?.scheduled_for;
  const instant = typeof saved === 'string' ? Date.parse(saved) : NaN;
  const offset = (instant - Date.parse(`${job.day}T${time}:00Z`)) / 60000;
  // Older snapshots lack a pinned offset. Still require a canonical UTC
  // instant and a possible timezone for this exact local day and slot.
  if (!Number.isInteger(offset / 15) || offset < -840 || offset > 720
    || (job.scheduledOffsetMinutes !== undefined && job.scheduledOffsetMinutes !== offset)
    || new Date(instant).toISOString() !== saved) {
    throw new Error('No matching simulated dispatch for this receipt.');
  }
  return saved;
}

// Mirror the Post Scheduler contract but never call its live service. The
// synthetic media reference pins the account and job for reconciliation.
function preview(job: Job): NonNullable<Job['post']> {
  return {
    branch_id: `fixture:${job.brand}`, branch_slug: job.brand, platform: job.channel,
    caption: job.creative!.caption, media_type: 'image', media_urls: [`fixture:card:${job.id}.png`],
    scheduled_for: scheduleTime(job), source: 'autopilot-simulation',
  };
}

function validateSettings({ enabled, limit, budgetCents, routes }: Settings) {
  if (typeof enabled !== 'boolean' || ![1, 2, 3].includes(limit)
    || !Number.isSafeInteger(budgetCents) || budgetCents < 0
    || !routes || typeof routes !== 'object' || Array.isArray(routes)
    || Object.entries(routes).some(([id, value]) => typeof value !== 'boolean' || !accounts.some(a => a.id === id))) {
    throw new Error('Invalid simulation settings.');
  }
}

// Each action runs inside the local store's exclusive transaction. Dispatch is
// entirely synthetic, so a crash before commit has no external side effects.
export function apply(state: State, action: Action, now: string, available: Account[] = accounts): State {
  validateSettings(action.type === 'configure' ? action : state);
  const next = structuredClone(state);
  const record = (message: string, job?: Job) => {
    if (!job) return next.history.push({ at: now, message });
    const label = `${job.day} · ${job.brand} · ${job.channel} #${job.slot + 1}`;
    next.history.push({ at: now, jobId: job.id, message: `${label} · ${message}` });
  };
  function move(job: Job, stage: Job['stage'], reasons: string[] = []) {
    job.stage = stage;
    job.reasons = reasons;
    const detail = reasons.length ? ' · ' + reasons.join(' ') : '';
    record(stage.replace('_', ' ') + detail, job);
  }

  function limits(job: Job) {
    const issues: string[] = [];
    if (next.routes[job.accountId] !== true) issues.push('Account route disabled.');
    if (job.slot >= next.limit) issues.push('Daily idea limit reached.');
    const spent = next.jobs.filter(row => row.day === job.day && row.brand === job.brand)
      .reduce((sum, row) => sum + row.costCents, 0);
    if (!Number.isSafeInteger(spent) || spent < 0
      || spent + (job.creative ? 0 : COST_CENTS[job.channel]) > next.budgetCents) {
      issues.push('Daily brand budget exceeded.');
    }
    return issues;
  }

  // Reserve an exact idea once per channel, even for future dates and manual
  // holds. Replaying a held item under another date must not bypass review.
  function repeated(job: Job, candidate: Creative) {
    return next.jobs.some(row => row.brand === job.brand && row.channel === job.channel && row.id !== job.id
      && (row.creative?.topicId === candidate.topicId || row.creative?.caption === candidate.caption));
  }

  function check(job: Job, generating = false) {
    const account = accounts.find(row => row.brand === job.brand && row.channel === job.channel);
    if (!account || account.id !== job.accountId || job.id !== jobId(job.day, job.accountId, job.slot)
      || !Number.isInteger(job.slot) || job.slot < 0 || job.slot > 2) {
      return ['Job does not match the configured brand, account and channel.'];
    }
    if (job.receipt || next.jobs.filter(row => row.id === job.id).length !== 1) {
      return ['Duplicate job or existing receipt. Review the local queue.'];
    }
    const scheduled = scheduleTime(job);
    const asOf = Date.parse(scheduled) > Date.parse(now) ? scheduled : now;
    // Approval belongs to the finished creative. Missing credentials, identity
    // mismatches and expiry block even preparation.
    const issues = [...limits(job), ...accountIssues(job.brand, job.channel, job.accountId,
      available, asOf, generating || job.approved)];
    if (generating) return issues;
    const creative = job.creative;
    if (!creative || creative.brand !== job.brand || creative.channel !== job.channel
      || creative.topicId !== generate(job.brand, job.channel, job.day, job.slot).topicId
      || job.costCents !== COST_CENTS[job.channel]) return [...issues, 'Creative identity or cost mismatch.'];
    if (repeated(job, creative)) issues.push(REPEAT);
    const cutoff = new Date(Date.parse(job.day) - 6 * 86400000).toISOString().slice(0, 10);
    const previous = next.jobs.filter(row => row.brand === job.brand && row.channel === job.channel
      && row.id !== job.id && row.day >= cutoff && row.day <= job.day && row.stage !== 'held')
      .flatMap(row => row.creative ? [row.creative] : []);
    return [...issues, ...review(creative, previous)];
  }

  function prepare(job: Job) {
    if (!job.creative) {
      move(job, 'research');
      const issues = check(job, true);
      if (issues.length) return move(job, 'held', issues);
      const candidate = generate(job.brand, job.channel, job.day, job.slot);
      if (repeated(job, candidate)) return move(job, 'held', [REPEAT]);
      move(job, 'generate');
      job.creative = candidate;
      job.costCents = COST_CENTS[job.channel];
    }
    move(job, 'review');
    const issues = check(job);
    move(job, issues.length ? 'held' : 'ready', issues);
  }

  function confirm(job: Job) {
    job.receipt = `fixture:receipt:${job.id}`;
    move(job, 'confirmed');
  }

  if (action.type === 'configure') {
    next.enabled = action.enabled;
    next.routes = { ...initialState().routes, ...action.routes };
    next.limit = action.limit;
    next.budgetCents = action.budgetCents;
    for (const job of next.jobs) {
      if (job.stage !== 'ready') continue;
      const issues = limits(job);
      if (issues.length) move(job, 'held', issues);
    }
    const count = Object.values(next.routes).filter(Boolean).length;
    const ideas = next.limit === 1 ? '1 idea' : `${next.limit} ideas`;
    record(`Simulation ${next.enabled ? 'enabled' : 'paused'} · ${count} routes · ${ideas} · ${next.budgetCents}¢ per brand per day`);
    return next;
  }

  if (next.enabled !== true && action.type !== 'hold') throw new Error('Simulation is paused.');
  if ('day' in action && (!/^\d{4}-\d\d-\d\d$/.test(action.day) || !Number.isFinite(Date.parse(action.day))
    || new Date(action.day).toISOString().slice(0, 10) !== action.day)) throw new Error('Invalid simulation date.');

  if (action.type === 'prepare') {
    const { day } = action;
    const start = next.jobs.length;
    for (const brand of BRANDS) {
      for (let slot = 0; slot < next.limit; slot++) {
        for (const channel of CHANNELS) {
          const account = accounts.find(row => row.brand === brand && row.channel === channel);
          if (!account || next.routes[account.id] !== true) continue;
          const id = jobId(day, account.id, slot);
          if (next.jobs.some(row => row.id === id)) continue;
          const job: Job = { id, brand, channel, accountId: account.id, day, slot, stage: 'plan',
            reasons: [], approved: false, costCents: 0, attempts: 0 };
          next.jobs.push(job);
          move(job, 'plan');
          prepare(job);
        }
      }
    }
    const { outputs, ready, held } = summarize(next.jobs.slice(start));
    record(`${day} · Prepared ${outputs} new outputs · ${ready} ready · ${held} held`);
    return next;
  }

  if (action.type === 'dispatch') {
    if (!['success', 'failure', 'ambiguous'].includes(action.outcome)) throw new Error('Invalid receipt scenario.');
    let sent = 0;
    const batch = next.jobs.filter(job => job.day === action.day && job.stage === 'ready');
    for (const job of batch) {
      const issues = check(job);
      if (issues.length) {
        move(job, 'held', issues);
        continue;
      }
      job.post = preview(job);
      job.scheduledOffsetMinutes = new Date(job.post.scheduled_for).getTimezoneOffset();
      move(job, 'scheduled');
      move(job, 'dispatch');
      job.attempts++;
      sent++;
      const outcome = sent === 1 ? action.outcome : 'success';
      if (outcome === 'success') confirm(job);
      else if (outcome === 'failure') move(job, 'failed', ['Fixture provider rejected the request.']);
      else move(job, 'needs_review', ['Receipt missing. Reconcile this account before retrying.']);
    }
    const { confirmed, failed, uncertain, held } = summarize(batch);
    record(`${action.day} · Simulated ${sent} dispatches · ${confirmed} confirmed · ${failed} failed · ${uncertain} uncertain · ${held} held`);
    return next;
  }

  const job = next.jobs.find(row => row.id === action.id);
  if (!job) throw new Error('Unknown job.');
  if (action.type === 'hold' && job.stage === 'ready') {
    job.approved = false;
    move(job, 'held', ['Held by reviewer.']);
  } else if (action.type === 'approve' && job.stage === 'held') {
    // A previously blocked route may have no creative to approve yet.
    record('Reviewer requested release', job);
    job.approved = Boolean(job.creative);
    prepare(job);
    if (job.reasons.length) job.approved = false;
  } else if (action.type === 'retry' && job.stage === 'failed' && job.attempts < MAX_ATTEMPTS) {
    record('Retry requested', job);
    prepare(job);
  } else if (action.type === 'reconcile' && job.stage === 'needs_review') {
    const issues = check(job);
    if (issues.length) throw new Error(issues.join(' '));
    if (!job.attempts || JSON.stringify(job.post) !== JSON.stringify(preview(job))) {
      throw new Error('No matching simulated dispatch for this receipt.');
    }
    record('Reconciled fixture receipt', job);
    confirm(job);
  } else {
    throw new Error('Action unavailable for this job.');
  }
  return next;
}
