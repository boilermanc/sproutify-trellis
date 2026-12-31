import { calculateFrontage, FRONTAGE_BASE } from '../../supabase/functions/autopilot-discovery/frontage-model.ts';

// Public Review concepts only, from landman@d32ad8d data/parcels.json.
// The title, lot estimates, work and carry are the demo's. The reason is
// the displayed “What to verify” text, including app.js's McConnell note.
// Both the purchase and the single edit are hypothetical teaching inputs.
const labels = {
  work: 'Site work & soft costs', reserve: 'Work contingency', months: 'Hold period',
  extras: 'Other costs', sell: 'Selling costs', rate: 'Annual interest',
};
type Change = { field: keyof typeof labels; to: number }
  | { field: 'lot'; lot: number; to: number }
  | { field: 'fewer' };
type Example = {
  key: string; title: string; values: number[]; work: number; carry: number; reason: string;
  buy: number; change: Change; question: string; headline: string; lesson: string; check: string;
};

const examples: Example[] = [
  {
    key: '269045', title: 'Crow Road', values: [245000, 335000, 350000, 350000], work: 88000, carry: 12000,
    reason: 'The smallest lot is only 2.18 gross acres. Check erosion and slope, conservation status, past permit locations and the boundary around the adjoining house.',
    buy: 800000, change: { field: 'lot', lot: 1, to: 215000 },
    question: 'Why would a $30,000 cut on the smallest lot cost only $28,200 in profit?',
    headline: 'Price the smallest lot',
    lesson: 'The other three estimates stay at $335,000, $350,000 and $350,000. Selling costs run 6% of gross sales, so they fall by $1,800.',
    check: 'Lot 1 has 2.18 gross acres. How much usable ground remains after checking the slope, erosion and adjoining boundary?',
  },
  {
    key: '180029', title: 'Hope Dr', values: [350000, 350000, 270000], work: 79000, carry: 13000,
    reason: 'Verify the Southers Circle approach and local prices. Verify local comps.',
    buy: 600000, change: { field: 'lot', lot: 3, to: 225000 },
    question: 'Which road would you use to find a comparable sale for Lot 3?',
    headline: 'Start at Southers Circle',
    lesson: 'The map points to Southers Circle. A lower estimate for the 2.73-acre lot leaves the two larger lots at $350,000 apiece.',
    check: 'Verify the approach on a survey. Can a local agent find a closed sale of similar size with the same kind of access?',
  },
  {
    key: '212224', title: 'Jewell Bennett Road', values: [270000, 270000, 270000], work: 69000, carry: 9000,
    reason: 'Check conservation status and the adjoining subdivision’s drainage rights. Confirm the allowed number of drives near the intersection.',
    buy: 500000, change: { field: 'reserve', to: 25 },
    question: 'How much room does a bigger reserve leave for drainage work?',
    headline: 'Where does the water go?',
    lesson: 'The extra ten points apply to $69,000 of work. That sets aside another $6,900 while drainage rights remain uncertain.',
    check: 'Ask a surveyor to mark the adjoining subdivision’s drainage easements, if any. Where could three drives fit near the intersection?',
  },
  {
    key: '052028', title: 'McConnell Road', values: [350000, 350000], work: 58000, carry: 7000,
    reason: 'Verify the eastern notch and any structure by the road. Check groundwater recharge restrictions and whether two lot sales alone cover all costs. Confirm building records before assuming vacant land.',
    buy: 400000, change: { field: 'extras', to: 45000 },
    question: 'Could a roadside structure change the math on a two-lot split?',
    headline: 'Is the site vacant?',
    lesson: 'Try a one-time removal allowance. Across two modeled sales, that adds $22,500 per lot and takes the margin below its 20% target.',
    check: 'Check building records and walk the road edge with permission. Is there anything to remove? Would the site work quote cover it?',
  },
  {
    key: '169150', title: 'Twin Lakes Road', values: [350000, 350000, 350000, 350000], work: 88000, carry: 14000,
    reason: 'A separate homesite interrupts the road edge. Check its exact boundary and access rights, the conservation covenant and the small recharge overlay.',
    buy: 900000, change: { field: 'months', to: 18 },
    question: 'What if sorting out access beside the homesite takes six extra months?',
    headline: 'Six months at the road edge',
    lesson: 'The four sale estimates stay flat. An extra half year adds $26,325 of land loan interest and $7,000 of carrying costs.',
    check: 'Have a surveyor trace the boundary around the separate homesite. Which stretches of road can each proposed lot actually reach?',
  },
  {
    key: '238002', title: 'Martin Road', values: [325000, 325000, 325000], work: 79000, carry: 11000,
    reason: 'One lot retains only about 1.93 acres in the terrain screen. Check withdrawn case ZA4287, sight lines, grading, and Coal Mountain and recharge overlays.',
    buy: 600000, change: { field: 'work', to: 109000 },
    question: 'Why would $30,000 more grading add $34,500 to the budget?',
    headline: 'Grade the slope on paper',
    lesson: 'The terrain screen leaves about 1.93 acres on one lot. The model adds 15% contingency to the extra grading, another $4,500.',
    check: 'Ask a local engineer to sketch the driveway grade and check sight lines. What earthwork would that route need?',
  },
  {
    key: '215620', title: 'Tallant Road', values: [340000, 320000, 290000], work: 79000, carry: 11000,
    reason: 'The tax label says Hopewell, but the mapped frontage is on Tallant. Verify access, Coal Mountain overlay rules and the effect of nearby farm buildings on resale.',
    buy: 550000, change: { field: 'lot', lot: 1, to: 320000 },
    question: 'Does the largest lot deserve a $20,000 premium over Lot 2?',
    headline: 'Tallant or Hopewell?',
    lesson: 'Matching the first two prices brings margin below 20%. The tax label says Hopewell while the map shows Tallant frontage.',
    check: 'Confirm the access road and compare nearby sales with similar views of farm buildings. What evidence supports a premium?',
  },
  {
    key: '249020', title: 'Blue Ridge Overlook', values: [315000, 315000, 315000, 315000], work: 88000, carry: 12000,
    reason: 'A drive crosses the northern end toward nearby houses. Review its recorded rights, old residential permits and the North Georgia 400 overlay before counting that lot.',
    buy: 750000, change: { field: 'fewer' },
    question: 'Would three sales cover the costs of the four-lot plan?',
    headline: 'One fewer closing',
    lesson: 'Use the minus button once. This untested layout drops one $315,000 sale. Selling fees fall too. All other costs stay fixed.',
    check: 'A drive crosses the north end. Check its recorded rights and old permits before counting a fourth site. The test assumes no specific lot is affected.',
  },
  {
    key: '187039', title: 'Concord Road', values: [350000, 260000, 295000, 350000], work: 100000, carry: 14000,
    reason: 'The irregular outline produces lots from 2.52 to 5.01 acres. Price the weakest one separately. Check the conservation covenant, eroded slopes and existing structures.',
    buy: 800000, change: { field: 'lot', lot: 2, to: 225000 },
    question: 'What can a four-lot average hide on an irregular parcel?',
    headline: 'Look past the average',
    lesson: 'The sketch ranges from 2.52 to 5.01 acres. Reducing the smallest estimate by $35,000 moves the four-lot average by just $8,750.',
    check: 'Map eroded slopes and existing structures against Lot 2. Which local comparison has a similar shape and usable area?',
  },
  {
    key: '014042', title: 'Campground Rd', values: [325000, 325000, 325000, 325000], work: 100000, carry: 15000,
    reason: 'Get local South Forsyth sales and verify direct driveway permits. Verify local comps.',
    buy: 850000, change: { field: 'sell', to: 7 },
    question: 'What does one extra percentage point cost across four closings?',
    headline: 'Four drives, four closings?',
    lesson: 'In this South Forsyth sketch each 3.35-acre lot carries a $325,000 estimate. One point adds $3,250 per sale, or $13,000 in total.',
    check: 'Ask the road department about direct driveway permits. Do local sales with similar entrances support using the same price four times?',
  },
  {
    key: '216084', title: 'Settingdown Road', values: [350000, 350000, 350000], work: 79000, carry: 14000,
    reason: 'Aerial features near the northwest edge need a field check. Locate structures and septic lines and verify Coal Mountain and groundwater recharge requirements.',
    buy: 650000, change: { field: 'extras', to: 12000 },
    question: 'How would you budget for an uncertain feature on the aerial photo?',
    headline: 'Walk the northwest edge',
    lesson: 'Allow for field checks separately. The 15% reserve applies only to direct work, so this line adds exactly $12,000.',
    check: 'Request septic records and a site visit to locate lines or structures near the northwest edge. Which checks does the survey quote cover?',
  },
  {
    key: '016047', title: 'Campground Rd', values: [350000, 350000, 350000, 350000], work: 100000, carry: 16000,
    reason: 'Verify Wills Road frontage, legal access and local estate pricing. Verify local comps.',
    buy: 900000, change: { field: 'rate', to: 11 },
    question: 'What would two extra points cost while you check Wills Road access?',
    headline: 'Which road fronts the lots?',
    lesson: 'The sketch shows four 3.89-acre lots. Financing 65% of the land price puts $585,000 on the loan, so two points cost $11,700 over a year.',
    check: 'Compare access records with the Wills Road frontage on the survey. Which nearby estate lots have similar access?',
  },
];

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
export function dollars(value: number) {
  return usd.format(value).replace('-', '−');
}
export function margin(value: number) {
  return (value * 100).toFixed(1) + '%';
}

// The public app fills omitted fields from the selected parcel. A single
// lot edit replaces the entire values array. Never serialize a saved case.
function edit({ change, values, work }: Example) {
  if (change.field === 'fewer') {
    return {
      label: 'Lot count', from: String(values.length), to: String(values.length - 1),
      patch: { values: values.slice(0, -1) },
    };
  }
  if (change.field === 'lot') {
    const index = change.lot - 1;
    return {
      label: `Lot ${change.lot} sale price`, from: dollars(values[index]), to: dollars(change.to),
      patch: { values: values.map((price, i) => i === index ? change.to : price) },
    };
  }
  const { field, to } = change;
  const format = (value: number) => field === 'months' ? `${value} months`
    : field === 'work' || field === 'extras' ? dollars(value) : `${value}%`;
  return {
    label: labels[field], from: format(field === 'work' ? work : FRONTAGE_BASE[field]), to: format(to),
    patch: { [field]: to },
  };
}

export function reviewCase(key: string) {
  const example = examples.find(row => row.key === key);
  if (!example) throw new RangeError('No reviewed FrontageIQ example for this parcel.');
  const { title, reason, question, headline, check, lesson, buy, values, work, carry } = example;
  const input = { ...FRONTAGE_BASE, buy, values, work, carry };
  const { label, from, to, patch } = edit(example);
  const before = calculateFrontage(input);
  const after = calculateFrontage({ ...input, ...patch });
  const link = (edits: object) => 'https://frontageiq.com/explore/#' +
    new URLSearchParams({ parcel: key, case: JSON.stringify(edits) });
  const beforeUrl = link({ buy });
  const afterUrl = link({ buy, ...patch });
  const caption = [
    `Would You Buy This Land? · ${title}\n${question}`,
    `FrontageIQ preliminary review · ${dollars(buy)} hypothetical purchase, ${values.length} lots.\n${beforeUrl}`,
    `Change “${label}” from ${from} to ${to}. ${lesson}`,
    `Modeled pretax profit falls from ${dollars(before.profit)} (${margin(before.margin)} margin) to ${dollars(after.profit)} (${margin(after.margin)}).`,
    check,
    'Educational only. Hypothetical prices and layouts.',
  ].join('\n\n');
  return {
    key, title, reason, question, headline, caption, check,
    scenario: { buy, lots: values.length, label, from, to, before, after, beforeUrl, afterUrl },
  };
}
