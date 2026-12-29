import type { CampaignEmailStat } from './emailReportingService';

type Counts = Pick<CampaignEmailStat, 'sent' | 'delivered' | 'opened' | 'clicked' | 'bounced'>;

const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 2 });

export function emailRate(count: number, total: number): string {
  if (!total) return '—';
  const result = percent.format(count / total);
  if (count > 0 && result === '0%') return '<0.01%';
  if (count < total && result === '100%') return '>99.99%';
  return result;
}

export function campaignTotals(rows: Counts[]): Counts {
  const totals = { sent: 0, delivered: 0, opened: 0, clicked: 0, bounced: 0 };
  for (const row of rows) {
    totals.sent += row.sent;
    totals.delivered += row.delivered;
    totals.opened += row.opened;
    totals.clicked += row.clicked;
    totals.bounced += row.bounced;
  }
  return totals;
}

function trend(label: string, current: number, base: number, previous: number, previousBase: number) {
  const now = emailRate(current, base);
  const before = emailRate(previous, previousBase);
  if (now === before) return `${label} held at ${now}.`;
  const direction = current / base > previous / previousBase ? 'rose' : 'fell';
  return `${label} ${direction} from ${before} to ${now}.`;
}

// Rows arrive newest first. Use equal groups and pool counts so a small
// reminder does not carry the same weight as a full newsletter.
export function engagementSummary(launches: Counts[]) {
  const size = Math.min(3, Math.floor(launches.length / 2));
  if (!launches.length) return null;
  const recent = launches.slice(0, size || 1);
  const earlier = launches.slice(size, size * 2);
  if ([...recent, ...earlier].some((row) => !row.sent || !row.delivered)) {
    return { period: 'Recent campaigns', text: 'Waiting for send and delivery counts before comparing engagement.' };
  }
  const current = campaignTotals(recent);
  if (!size) {
    return {
      period: 'First campaign',
      text: `The tracked open rate was ${emailRate(current.opened, current.delivered)} and the click rate was ${emailRate(current.clicked, current.delivered)}. The next campaign will give us a comparison.`,
    };
  }

  const previous = campaignTotals(earlier);
  const opens = trend('The tracked open rate', current.opened, current.delivered, previous.opened, previous.delivered);
  const clicks = trend('The click rate', current.clicked, current.delivered, previous.clicked, previous.delivered);
  const bounces = trend('The bounce rate', current.bounced, current.sent, previous.bounced, previous.sent);
  const deliveryChange = current.delivered - previous.delivered;
  const clickChange = current.clicked - previous.clicked;
  const clickRateChange = current.clicked / current.delivered - previous.clicked / previous.delivered;
  const context = clickChange * clickRateChange < 0
    ? ` With ${Math.abs(deliveryChange).toLocaleString()} ${deliveryChange < 0 ? 'fewer' : 'more'} deliveries, the number of emails that drew a click ${clickChange < 0 ? 'fell' : 'rose'} from ${previous.clicked.toLocaleString()} to ${current.clicked.toLocaleString()}.`
    : '';
  return {
    period: size === 1 ? 'Latest campaign vs. previous campaign' : `Latest ${size} campaigns vs. previous ${size}`,
    text: `${opens} ${clicks}${context} ${bounces}`,
  };
}
