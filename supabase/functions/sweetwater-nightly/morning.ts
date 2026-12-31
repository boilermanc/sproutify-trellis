export type Outcome = { domain: string; category: string; reason: string };
export type MorningRun = {
  night: string;
  status: 'running' | 'completed' | 'failed';
  checked: number;
  failed: number;
  added: number;
  outcomes: Outcome[] | null;
};

const queue = 'https://trellis.sproutify.app/?view=sweetwater-leads&panel=local-prospects';
const categories = new Set(['landscaping', 'painting', 'home improvement']);
const needsReview = new Set(['unavailable', 'invalid', 'franchise', 'area', 'inbox', 'ownership', 'name']);
const reasons: Record<string, [string, string]> = {
  queued: ['Draft created', 'Open Trellis to review the website report, evidence and email draft.'],
  excluded: ['Skipped before visiting', 'The domain matched an existing record, past outreach or a contact restriction.'],
  duplicate: ['No new draft', 'The final check found a matching business, address or contact restriction.'],
  unavailable: ['Possible website issue', 'Trellis couldn’t open the site. Try it in a browser first. An outage or a blocked automated visit can look the same.'],
  invalid: ['Insufficient evidence', 'The page didn’t provide enough usable information to assess the business.'],
  restricted: ['Skip outreach', 'The site showed a contact restriction or appeared to be a business directory.'],
  franchise: ['Check ownership', 'The site mentioned franchising. Check whether this location operates independently.'],
  trade: ['Trade unconfirmed', 'The website pages Trellis could read didn’t confirm the listed service.'],
  area: ['Check location', 'The pages reviewed didn’t confirm service in Cumming or Forsyth County, Georgia.'],
  inbox: ['No verified inbox', 'Trellis couldn’t verify a general business email address on the site’s domain.'],
  ownership: ['Check ownership', 'The pages reviewed didn’t establish local or independent ownership.'],
  name: ['Check business name', 'Trellis couldn’t confirm which business operates the website.'],
  noFinding: ['No clear recommendation', 'The homepage checks found no specific improvement to suggest.'],
  incomplete: ['Review incomplete', 'The search stopped before Trellis could confirm an outcome for this site.'],
};

export function validOutcomes(value: unknown): value is Outcome[] {
  if (!Array.isArray(value) || value.length > 5) return false;
  const domains = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).length !== 3 ||
      !['domain', 'category', 'reason'].every(key => Object.hasOwn(item, key))) return false;
    const { domain, category, reason } = item;
    if (typeof domain !== 'string' || domain.length > 253 || domain.startsWith('www.') ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain) ||
      domains.has(domain) || !categories.has(category) ||
      typeof reason !== 'string' || !Object.hasOwn(reasons, reason)) return false;
    domains.add(domain);
  }
  return true;
}

function escapeHtml(value: string) {
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return value.replace(/[&<>"']/g, character => entities[character]);
}

function summary(run: MorningRun | null, reviews: number) {
  if (!run) return ['No search recorded', 'Trellis has no record of last night’s search. Check the nightly workflow.'];
  if (run.status === 'running') return ['Search incomplete', 'Trellis hasn’t received final results. Check the queue for any drafts saved so far.'];
  if (run.status === 'failed') {
    if (run.checked && run.checked === run.failed && run.outcomes?.some(row => row.reason === 'unavailable')) {
      return ['No sites could be opened', 'Check the connection before assuming an outage. The sites are in Needs Review.'];
    }
    return ['Search interrupted', 'These results may be partial. Check the queue for saved drafts and the nightly workflow for errors.'];
  }
  if (reviews) return [`${reviews} ${reviews === 1 ? 'business needs' : 'businesses need'} review`,
    'Check these businesses in Trellis. Possible website issues appear first.'];
  if (run.added) return [`${run.added} new draft${run.added === 1 ? '' : 's'}`, 'Review the website findings and proposed emails in Trellis.'];
  if (!run.checked && !run.outcomes?.length) return ['No new drafts', 'Trellis recorded no website visits last night.'];
  return ['No new drafts', 'Last night’s search finished without adding a draft.'];
}

export function renderMorning(night: string, run: MorningRun | null) {
  // The supplied date already represents the Eastern evening, even after midnight.
  const date = new Date(night + 'T00:00:00Z');
  if (!/^\d{4}-\d\d-\d\d$/.test(night) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== night ||
    (run !== null && (run.night !== night || !['completed', 'failed', 'running'].includes(run.status) ||
      ![run.checked, run.failed, run.added].every(n => Number.isInteger(n) && n >= 0 && n <= 5) ||
      (run.outcomes !== null && !validOutcomes(run.outcomes))))) throw new Error('Invalid morning report');

  const label = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const reviews = run?.outcomes?.filter(row => needsReview.has(row.reason)).length ?? 0;
  const [headline, intro] = summary(run, reviews);
  const subject = `Sweetwater · ${headline} · ${label}`;
  const period = `Night of ${label} · Eastern time`;
  const metrics = run && run.status !== 'running' ? [
    [run.checked, 'Sites checked'], [reviews, 'Needs Review'], [run.added, 'New drafts'],
  ] as const : [];
  const rows = (run?.outcomes ?? []).map(({ domain, category, reason }) => {
    const [decision, detail] = reasons[reason];
    const trade = category[0].toUpperCase() + category.slice(1);
    const review = needsReview.has(reason);
    const priority = reason === 'unavailable' ? 0 : review ? 1 : reason === 'queued' ? 2 : 3;
    return { domain, trade, decision, detail, priority, label: review ? 'Needs Review' : reason === 'queued' ? 'Draft' : 'Skipped' };
  }).sort((a, b) => a.priority - b.priority);
  const note = !run || run.status === 'running' ? '' : !run.outcomes || (!rows.length && run.checked)
    ? 'Individual website results are unavailable for this search.'
    : rows.length ? 'Each entry shows the first finding that determined its status.'
    : 'No businesses were recorded for review.';
  const action = 'Open local prospects in Trellis';
  const footer = 'Trellis sends no emails to prospects. Approving a draft lets you copy it for manual use.';
  const text = [
    'Sweetwater Technology · Trellis', period, headline, `Good morning, Clint. ${intro}`,
    metrics.map(([value, name]) => `${name} · ${value}`).join('   |   '),
    note,
    ...rows.map(row => `${row.domain} · ${row.trade} · ${row.label}\n${row.decision} — ${row.detail}`),
    action + '\n' + queue, footer,
  ].filter(Boolean).join('\n\n');

  const html = `<!doctype html>
<html lang="en" dir="ltr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(subject)}</title></head>
<body style="margin:0;background:#eef4f5;color:#163443;font:16px/1.5 Arial,sans-serif">
<table lang="en" dir="ltr" role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef4f5">
<tr><td align="center" style="padding:22px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;text-align:left;background:#ffffff;border-radius:14px;border:1px solid #d3e2e4">
<tr><td style="padding:26px 22px;background:#083c50;border-radius:14px 14px 0 0;border-top:5px solid #2ed0a0">
<p style="margin:0;color:#8cf1ce;font-size:12px;font-weight:bold;letter-spacing:1.4px">SWEETWATER TECHNOLOGY &nbsp; / &nbsp; TRELLIS</p>
<h1 style="margin:14px 0 4px;color:#ffffff;font-size:30px;line-height:1.2">${escapeHtml(headline)}</h1>
<p style="margin:0;color:#d1e6ec;font-size:14px">${escapeHtml(period)}</p>
</td></tr>
<tr><td style="padding:22px">
<p style="margin:0 0 18px"><strong>Good morning, Clint.</strong> ${escapeHtml(intro)}</p>
${metrics.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;background:#edf8f5;border-radius:10px"><tr>
${metrics.map(([value, name]) => `<td align="center" valign="top" style="padding:14px 3px;color:#25554e;font-size:13px">
<strong style="display:block;color:#085849;font-size:24px;line-height:1.25">${value}</strong>${escapeHtml(name)}</td>`).join('')}
</tr></table>` : ''}
${rows.length ? '<h2 style="margin:24px 0 4px;font-size:20px">Business reviews</h2>' : ''}
${note ? `<p style="margin:10px 0 14px;color:#46616e;font-size:14px">${escapeHtml(note)}</p>` : ''}
${rows.map(row => `<div style="border-top:1px solid #dbe7e8;padding:16px 0">
<p style="margin:0;font-size:13px;color:#46616e"><strong style="color:${row.priority < 2 ? '#95430b' : '#00654e'}">${row.label}</strong> &nbsp;·&nbsp; ${escapeHtml(row.trade)}</p>
<h3 style="margin:2px 0 7px;color:#103b4c;font-size:18px;line-height:1.35;word-break:break-all;overflow-wrap:anywhere">${escapeHtml(row.domain)}</h3>
<p style="margin:0;font-size:15px"><strong>${escapeHtml(row.decision)}</strong> — ${escapeHtml(row.detail)}</p>
</div>`).join('')}
<p style="margin:14px 0 0"><a href="${escapeHtml(queue)}" style="display:inline-block;background:#00634f;border-radius:8px;padding:13px 18px;color:#ffffff;font-size:15px;font-weight:bold;text-decoration:none">${escapeHtml(action)} &#8594;</a></p>
</td></tr>
<tr><td style="padding:16px 22px;border-top:1px solid #dbe7e8;color:#46616e;font-size:13px">${escapeHtml(footer)}</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, html, text };
}
