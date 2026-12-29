import type { Engine } from './providers.ts';

export type VisibilityReport = {
  business: string;
  domain: string;
  generatedAt: string;
  engines: Engine[];
};

function escapeHtml(value: string) {
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return value.replace(/[&<>"']/g, (character) => entities[character]);
}

export function renderVisibilityEmail(report: VisibilityReport) {
  const summaries = report.engines.map((engine) => ({
    ...engine,
    mentions: engine.answers.filter((answer) => answer.mentioned).length,
    references: engine.answers.filter((answer) => answer.domainReferenced).length,
  }));
  const subjectBusiness = report.business.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim();
  const subject = `Your AI visibility report for ${subjectBusiness}`;
  const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'America/New_York' }).format(new Date(report.generatedAt));
  const intro = 'Thanks for trying the Sweetwater AI Visibility Checker. We asked each model the same buyer questions. Here’s where your business showed up.';
  const meaning = 'A name mention means your business name appeared in an answer. A domain reference means your website address appeared in the answer text. This report samples API model responses. Results can differ in the consumer apps and can change with the question or model.';
  const agentNote = summaries.some(({ name }) => name === 'Manus')
    ? 'Manus answers all three questions in one agent task and can consult public sources.' : '';
  const next = summaries.some(({ mentions, answers }) => mentions < answers.length)
    ? 'Start with a question where your business was absent. See whether your website has a clear page that answers it and spells out what you offer, who you serve, and where.'
    : 'Start with the answer most relevant to your customers. Compare how Gemini described your business with how you describe it on your site. Make the important details easy to find.';
  const invite = 'If you’d like a second set of eyes, reply with the question that matters most to your business. I’d be happy to talk through what I’d check first.';
  const answerLabel = (answer: Engine['answers'][number]) =>
    `${answer.mentioned ? 'Business named' : 'Business name absent'} · ${answer.domainReferenced ? 'Domain referenced' : 'Domain reference absent'}`;
  const text = [
    'Hi there,', intro,
    `${report.business} · ${report.domain}\n${date}`,
    ...summaries.map(({ name, model, mentions, references, answers }) => answers.length
      ? `${name} (${model}): ${mentions} of ${answers.length} answers named your business. ${references} of ${answers.length} referenced your domain.`
      : `${name}: Results unavailable for this run.`),
    `How to read your results\n${[meaning, agentNote].filter(Boolean).join('\n')}`,
    `One thing to check\n${next}`, invite, 'Clint\nSweetwater Technology',
    ...summaries.filter(({ answers }) => answers.length).map(({ name, answers }) =>
      [name, ...answers.map((answer, index) => `${index + 1}. ${answer.question}\n${answerLabel(answer)}\n${answer.text}`)].join('\n\n')),
    'You requested this report through the Sweetwater AI Visibility Checker.',
  ].join('\n\n');
  const html = `<!doctype html>
<html lang="en" dir="ltr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;background:#eef3f7;color:#182c3e;font-family:Arial,sans-serif;font-size:16px;line-height:1.55">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#eef3f7"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;background:#fff;border:1px solid #cedbe4">
<tr><td style="background:#0b1827;color:#fff;padding:30px 24px">
<p style="margin:0 0 14px;color:#91e7eb;font-size:13px;font-weight:bold;letter-spacing:1px">SWEETWATER TECHNOLOGY</p>
<h1 style="font-size:30px;line-height:1.15;margin:0 0 10px">Your AI visibility report</h1>
<p style="margin:0;overflow-wrap:anywhere">${escapeHtml(report.business)} · ${escapeHtml(report.domain)}</p>
<p style="margin:8px 0 0;color:#c9dae7;font-size:14px">${escapeHtml(date)}</p>
</td></tr>
<tr><td style="padding:24px">
<p style="margin:0 0 12px">Hi there,</p><p style="margin:0 0 18px">${escapeHtml(intro)}</p>
${summaries.map(({ name, model, mentions, references, answers }) => `<p style="background:#e8f7f8;border-left:4px solid #17727c;padding:14px 16px;margin:0 0 8px">
<strong>${escapeHtml(name)}</strong> · ${escapeHtml(model)}<br>
${answers.length ? `<strong>${mentions} of ${answers.length}</strong> answers named your business.<br>
<strong>${references} of ${answers.length}</strong> answers referenced your domain.` : 'Results unavailable for this run.'}</p>`).join('')}
<h2 style="font-size:20px;margin:24px 0 8px">How to read your results</h2>
<p style="margin:0">${escapeHtml(meaning)}</p>
${agentNote ? `<p style="margin:10px 0 0">${escapeHtml(agentNote)}</p>` : ''}
<h2 style="font-size:20px;margin:24px 0 8px">One thing to check</h2>
<p style="margin:0">${escapeHtml(next)}</p>
<p style="margin:16px 0">${escapeHtml(invite)}</p>
<p style="margin:0">Clint<br>Sweetwater Technology</p>
<h2 style="border-top:1px solid #cedbe4;padding-top:22px;font-size:22px;margin:28px 0 12px">The questions and answers</h2>
${summaries.filter(({ answers }) => answers.length).map(({ name, answers }) => `<h3 style="font-size:19px;margin:20px 0 10px">${escapeHtml(name)}</h3>${answers.map((answer, index) => `<div style="border:1px solid #cedbe4;padding:15px;margin:0 0 12px;overflow-wrap:anywhere">
<h4 style="font-size:17px;margin:0 0 8px">${index + 1}. ${escapeHtml(answer.question)}</h4>
<p style="margin:0 0 8px;font-size:14px;font-weight:bold;color:#146573">${escapeHtml(answerLabel(answer))}</p>
<p style="margin:0">${escapeHtml(answer.text).replace(/\r?\n/g, '<br>')}</p></div>`).join('')}`).join('')}
<p style="margin:20px 0 0;font-size:13px;color:#435b6f">You requested this report through the Sweetwater AI Visibility Checker.</p>
</td></tr></table></td></tr></table></body></html>`;
  return { subject, text, html };
}
