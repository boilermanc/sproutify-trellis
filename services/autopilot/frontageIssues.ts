import { reviewCase } from './landExamples.ts';
import { screeningCase } from './landScreening.ts';

export { dollars, margin } from './landExamples.ts';
export const SERIES_TITLE = 'Would You Buy This Land?';

// One public demo link key per Monday. Keep these strings (including leading
// zeroes) in fixed order so a pause, retry or hold never switches properties.
// No county record, map, owner, private scenario or live lookup is needed.
export const LAND_CALENDAR: readonly string[] = Object.freeze([
  '269045', '011133', '033232', '030088', '074065', '017034', '186094', '267085',
  '258209', '180029', '070020', '232117', '294040', '278050', '117029', '071036',
  '006018', '212224', '052030', '189018', '145327', '305009', '216024', '237027',
  '096253', '021054', '052028', '091022', '155060', '304018', '099008', '172009',
  '040124', '086055', '001012', '169150', '008018', '002034', '026006', '171062',
  '147335', '117066', '084057', '238002', '170068', '103328', '070080', '267058',
  '173056', '189005', '127064', '029145', '215620', '063594', '171061', '028038',
  '188014', '007011', '036011', '155295', '166061', '249020', '011125', '256175',
  '236002', '273025', '186037', '156045', '068013', '187039', '217027', '063007',
  '039019', '212040', '147010', '302027', '265148', '142016', '014042', '052072',
  '110014', '070062', '254056', '099009', '057025', '027004', '216054', '216084',
  '077057', '137006', '145326', '236043', '214032', '054564', '117037', '016047',
  '175225', '303031', '304152', '238094', '118010', '104139', '186010', '117012',
]);

export function landCase(index: number) {
  if (!Number.isInteger(index) || index < 0 || index >= LAND_CALENDAR.length) {
    throw new RangeError('No reviewed parcel for this week.');
  }
  const key = LAND_CALENDAR[index];
  const screen = screeningCase(key);
  const entry = screen ?? reviewCase(key);
  const scenario = 'scenario' in entry ? entry.scenario : null;
  const parcel = {
    key, title: entry.title, reason: entry.reason, check: entry.check,
    kind: screen?.kind ?? 'review' as const,
    url: 'https://frontageiq.com/explore/#parcel=' + key,
  };
  if (entry.key !== key || (screen && screen.url !== parcel.url) ||
    (scenario && ![scenario.beforeUrl, scenario.afterUrl].every(url => url.startsWith(parcel.url + '&case=')))) {
    throw Error('FrontageIQ parcel and case do not match.');
  }
  return { parcel, scenario, question: entry.question, headline: entry.headline, caption: entry.caption };
}

export function frontageIssue(index: number) {
  const { parcel, scenario, question, headline, caption } = landCase(index);
  const status = { review: 'Preliminary layout', hold: 'On hold', size: 'Size estimate only' }[parcel.kind];
  const context = scenario ? 'Hypothetical inputs verified against model.js.' : 'Stop before estimating returns.';
  return {
    topicId: 'topic_frontageiq_fresh_land_' + parcel.key, question, headline, caption,
    evidence: `FrontageIQ · ${parcel.title} · ${status}. December 16, 2026 demo, landman@d32ad8d. ${context} No listing or approval implied.`,
    art: 'land-' + parcel.key,
  };
}
