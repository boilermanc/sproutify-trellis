// FrontageIQ (landman) d32ad8db7f006df58cf7ec45a1d1a82ba23b4181.
// Model.defaults for public example 097080 on Dr Bramblett Road, with a
// hypothetical $650,000 purchase. Keep private scenarios out of shared URLs.
export type FrontageInput = Readonly<{
  buy: number;
  values: readonly number[];
  work: number;
  carry: number;
  extras: number;
  target: number;
  sell: number;
  fee: number;
  loan: number;
  rate: number;
  months: number;
  reserve: number;
  cut: number;
}>;

export const FRONTAGE_BASE: FrontageInput = Object.freeze({
  buy: 650000,
  values: Object.freeze([250000, 280000, 300000, 270000]),
  work: 100000, carry: 10000, extras: 0, target: 20, sell: 6,
  fee: 2, loan: 65, rate: 9, months: 12, reserve: 15, cut: 10,
});

// TypeScript port of model.js validate/calculate. Inputs use percentage points,
// results use fractional margins. Round only for display, as in the calculator.
function validate(state: FrontageInput) {
  if (!state || !Array.isArray(state.values) || state.values.length < 1 || state.values.length > 6) {
    throw new Error('Enter 1 to 6 lot prices.');
  }
  for (const [index, price] of state.values.entries()) {
    if (!Number.isFinite(price) || price <= 0) {
      throw new Error(`Lot ${index + 1} price must be above zero.`);
    }
  }
  const amounts = {
    buy: 'Purchase price', work: 'Direct work', carry: 'Annual carry',
    extras: 'Extra costs', months: 'Holding months',
  };
  for (const [key, label] of Object.entries(amounts)) {
    const value = state[key as keyof typeof amounts];
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`${label} must be zero or more.`);
    }
  }
  const percentages = {
    target: 'Target margin', sell: 'Selling costs', fee: 'Purchase fees',
    loan: 'Loan share', rate: 'Interest rate', reserve: 'Reserve', cut: 'Resale cut',
  };
  for (const [key, label] of Object.entries(percentages)) {
    const value = state[key as keyof typeof percentages];
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      throw new Error(`${label} must be between 0% and 100%.`);
    }
  }
  if (state.target + state.sell >= 100) {
    throw new Error('Target margin and selling costs must total less than 100%.');
  }
}

export function calculateFrontage(state: FrontageInput) {
  validate(state);
  const { buy, values, work, carry, extras, target, sell, fee, loan, rate, months, reserve, cut } = state;
  const years = months / 12;
  const gross = values.reduce((sum, value) => sum + value, 0);
  const buyFees = buy * (fee / 100);
  const interestFactor = (loan / 100) * (rate / 100) * years;
  const interest = buy * interestFactor;
  const saleFees = gross * (sell / 100);
  const holding = carry * years;
  const contingency = work * (reserve / 100);

  // Interest applies to the land loan only. The reserve applies to direct work only.
  const fixed = work + contingency + holding + extras;
  const beforeSale = buy + buyFees + interest + fixed;
  const cost = beforeSale + saleFees;
  const profit = gross - cost;
  const targetShare = (100 - target - sell) / 100;
  const cap = (gross * targetShare - fixed) / (1 + fee / 100 + interestFactor);
  const avgTarget = beforeSale / (targetShare * values.length);

  // Both downside cases reduce selling costs and leave all other costs in place.
  const cutGross = gross * ((100 - cut) / 100);
  const stress = cutGross - (beforeSale + cutGross * (sell / 100));
  const lost = (gross - Math.max(...values)) * (1 - sell / 100) - beforeSale;
  const result = {
    gross, cost, profit, margin: profit / gross, cap, gap: cap - buy,
    stress, stressMargin: cutGross === 0 ? null : stress / cutGross, lost,
    buyFees, interest, saleFees, holding, contingency, avgTarget,
  };
  if (Object.values(result).some(value => value !== null && !Number.isFinite(value))) {
    throw new Error('The inputs are too large to calculate.');
  }
  return result;
}

// app.js validated() restores missing keys from Model.defaults. Its values
// field replaces the entire array, even when only one sale price changes.
export function frontageUrl(state: FrontageInput): string {
  validate(state);
  if (state.buy !== FRONTAGE_BASE.buy || state.values.length !== FRONTAGE_BASE.values.length ||
      state.target !== FRONTAGE_BASE.target || state.cut !== FRONTAGE_BASE.cut) {
    throw new Error('Expected the four-lot FrontageIQ demo.');
  }
  const edit: Partial<Record<keyof FrontageInput, number | number[]>> = { buy: state.buy };
  let changed = 0;
  for (const key of Object.keys(FRONTAGE_BASE) as (keyof FrontageInput)[]) {
    if (key === 'values') {
      const lots = state.values.filter((value, i) => value !== FRONTAGE_BASE.values[i]).length;
      if (lots) edit.values = [...state.values];
      changed += lots;
    } else if (state[key] !== FRONTAGE_BASE[key]) {
      edit[key] = state[key];
      changed++;
    }
  }
  if (changed > 1 || Object.values(edit).flat().some(v => v > 9999999999 || Number(v.toFixed(2)) !== v)) {
    throw new Error('Expected at most one editable FrontageIQ assumption.');
  }
  const params = new URLSearchParams({ parcel: '097080', case: JSON.stringify(edit) });
  return `https://frontageiq.com/explore/#${params}`;
}

// Each column is one 13-week cycle. These are hypothetical changes to
// editable fields in the calculator, never observations or seller quotes.
const editions = [
  ['site-work', 'work', 'Site work & soft costs', [125000, 110000, 150000, 120000, 135000, 160000, 115000, 140000]],
  ['hold-period', 'months', 'Hold period', [18, 15, 24, 16, 30, 21, 36, 27]],
  ['annual-interest', 'rate', 'Annual interest', [11, 10, 12, 10.5, 13, 9.5, 11.5, 12.5]],
  ['selling-costs', 'sell', 'Selling costs', [8, 7, 9, 7.5, 10, 6.5, 8.5, 9.5]],
  ['lot-3', 'values.2', 'Lot 3 sale price', [270000, 286000, 260000, 282000, 255000, 264000, 291000, 273000]],
  ['contingency', 'reserve', 'Work contingency', [25, 24, 29, 33, 22, 39, 18, 36]],
  ['annual-carry', 'carry', 'Annual carry', [15000, 18000, 12500, 19500, 16000, 25000, 14000, 22000]],
  ['lot-1', 'values.0', 'Lot 1 sale price', [230000, 218000, 239000, 233000, 212000, 202000, 222000, 228000]],
  ['purchase-fees', 'fee', 'Purchase fees', [3, 2.5, 4, 3.5, 5, 2.75, 3.25, 4.5]],
  ['other-costs', 'extras', 'Other costs', [20000, 7500, 30000, 17000, 25000, 45000, 32000, 35000]],
  ['lot-4', 'values.3', 'Lot 4 sale price', [245000, 257000, 239000, 237000, 226000, 244000, 254000, 229000]],
  ['land-financed', 'loan', 'Land financed', [80, 75, 90, 70, 85, 95, 72, 78]],
  ['lot-2', 'values.1', 'Lot 2 sale price', [245000, 261000, 241000, 257000, 268000, 234000, 251000, 265000]],
] as const;

type Edition = typeof editions[number];
type Field = Edition[1];
type Result = Readonly<ReturnType<typeof calculateFrontage>>;
export type FrontageScenario = Readonly<{
  id: string;
  cycle: number;
  field: Field;
  label: string;
  from: string;
  to: string;
  before: Result;
  after: Result;
  beforeUrl: string;
  afterUrl: string;
}>;

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
function format(field: Field, value: number) {
  if (field === 'months') return `${value} months`;
  if (['rate', 'sell', 'reserve', 'fee', 'loan'].includes(field)) return `${value}%`;
  return dollars.format(value);
}

const before = Object.freeze(calculateFrontage(FRONTAGE_BASE));
const beforeUrl = frontageUrl(FRONTAGE_BASE);
function scenario([slug, field, label, options]: Edition, cycle: number): FrontageScenario {
  const amount = options[cycle];
  const values = [...FRONTAGE_BASE.values];
  let start: number;
  const input = { ...FRONTAGE_BASE, values };
  if (field === 'values.0' || field === 'values.1' || field === 'values.2' || field === 'values.3') {
    const lot = Number(field.split('.')[1]);
    start = values[lot];
    values[lot] = amount;
  } else {
    start = input[field];
    input[field] = amount;
  }
  return Object.freeze({
    id: cycle === 0 ? slug : `${slug}-${cycle + 1}`,
    cycle, field, label, from: format(field, start), to: format(field, amount),
    before, after: Object.freeze(calculateFrontage(input)), beforeUrl, afterUrl: frontageUrl(input),
  });
}

export const FRONTAGE_SCENARIOS: readonly FrontageScenario[] = Object.freeze(
  editions[0][3].flatMap((_, cycle) => editions.map(edition => scenario(edition, cycle))),
);

// Zero-based weeks 0..103. Stop for a fresh editorial review instead of
// automatically recycling a hypothetical example from the previous two years.
export function scenarioAt(weekIndex: number): FrontageScenario {
  if (!Number.isInteger(weekIndex) || weekIndex < 0 || weekIndex >= FRONTAGE_SCENARIOS.length) {
    throw new RangeError('No reviewed FrontageIQ scenario for this week.');
  }
  return FRONTAGE_SCENARIOS[weekIndex];
}
