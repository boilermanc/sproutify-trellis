import {
  FRONTAGE_BASE, scenarioAt, type FrontageScenario,
} from '../../supabase/functions/autopilot-discovery/frontage-model.ts';

type Angle = [question: string, headline: string, localCheck: string];

// Each return to a field has a different question to take to a local source.
// Keep dollar figures in the calculator so the copy follows the linked case.
const angles: Record<FrontageScenario['field'], (to: string, loss: string) => Angle[]> = {
  work: (to, loss) => [
    ['What happens when site work costs $25,000 more?', `The ${loss} surprise`,
      'Would a local grading contractor include hauling away extra soil in that price?'],
    [`Why does a ${to} site budget change two lines in the estimate?`, 'The second cost of clearing',
      'Does the local clearing quote cover stump removal as well as cutting?'],
    ['How far can a bigger drainage budget move the margin?', 'What would drainage add?',
      'Could a local engineer mark which drainage work the estimate covers?'],
    [`What if the cost of preparing the site reaches ${to}?`, 'Price the driveway twice?',
      'Does the site contractor already include the driveway work in a larger bid?'],
    ['Where would a longer utility run show up in the numbers?', 'Follow the utility line',
      'Where does the local utility say its work ends and the contractor’s begins?'],
    [`How much profit is left with ${to} in site work and soft costs?`, 'Room for a retaining wall?',
      'Who could check the slope locally and price a wall if one is needed?'],
    ['What if the first bid left out the survey?', 'Check the survey line',
      'Which survey tasks can the local surveyor confirm are in the written scope?'],
    ['How much does a higher earthwork estimate change the bottom line?', 'What if the crew hits rock?',
      'How would a local excavator price rock removal if the crew encountered it?'],
  ],
  months: to => [
    ['What does an extra six months cost if lot prices stay put?', 'Six more months of interest',
      'What dates would a local contractor put on the start and finish of site work?'],
    ['How much would a three-month delay take out of profit?', 'The cost of one more season',
      'Which local contractor can confirm the earliest date a crew could start?'],
    ['Does doubling the hold time double every cost?', 'One year becomes two',
      'Which charges on a local lender’s estimate run for the full second year?'],
    [`What if it takes ${to} to finish selling the lots?`, 'When does the clock stop?',
      'How long did comparable local lots take to go from contract to closing?'],
    ['What does a two-and-a-half-year hold do to the margin?', 'Would the loan last that long?',
      'Would the local lender’s written terms cover that entire period?'],
    [`How much more interest would you pay over ${to} than over one year?`, 'A longer wait to close',
      'What date does the local lender use to start charging interest?'],
    ['What if the land stays on the books for three years?', 'Three years of holding costs',
      'Which recurring bills would a local owner expect to renew each year?'],
    [`How much of the original profit survives after ${to}?`, 'A calendar for the last lot',
      'What local sale records could help check the timing of the last closing?'],
  ],
  rate: to => [
    [`What does ${to} interest cost on the same land loan?`, 'Two points on the same loan',
      'What annual rate would a local lender put in writing for land alone?'],
    ['How much does one more point of interest cost in a year?', 'One point in dollars',
      'Which local quote shows the rate separately from the upfront fees?'],
    [`Would a ${to} interest rate change the site work budget?`, 'Interest on land alone',
      'What would the local lender actually finance under the quoted terms?'],
    [`What happens to margin at ${to} annual interest?`, 'A different rate at closing',
      'Through what date would a local lender honor the quoted rate?'],
    ['How much of a rate increase reaches pretax profit?', 'From rate to profit',
      'Where does the local loan estimate show how often the rate could change?'],
    ['Is half a point of interest visible in the margin?', 'A half point adds up',
      'Do both local loan quotes cover the same principal and term?'],
    [`How much does a year of borrowing cost at ${to}?`, 'Read the interest line',
      'How would a local lender calculate interest if the balance changed midyear?'],
    ['Can a different rate move profit while gross sales stay flat?', 'Same sales, different loan',
      'Which rate on a local loan estimate applies during the holding period?'],
  ],
  sell: to => [
    [`What would ${to} in selling costs take out of four lot sales?`, 'What comes out at closing?',
      'Which selling expenses would a local closing agent include for each lot?'],
    ['What is one percentage point of selling costs worth across four lots?', 'A point on every sale',
      'Which charges in a local estimate depend on the final sale price?'],
    ['Why does a selling fee move even when the land price stays put?', 'Start with gross sales',
      'Which amount does a nearby title company use as the basis for its percentage charges?'],
    [`How much goes to selling fees at ${to}?`, 'Follow the seller’s proceeds',
      'Can a local broker walk you through the deductions on a sample settlement sheet?'],
    ['What if selling costs take a tenth of the sales total?', 'A tenth of four sales',
      'Which local selling expenses would you check for a minimum charge?'],
    ['Can half a point of selling costs shift the result?', 'Small fee, four closings',
      'Would a local closing office charge a separate flat fee for each transfer?'],
    [`How would ${to} in selling costs affect the margin?`, 'Selling costs and margin',
      'Does the listing agreement from a local broker already cover photography and advertising?'],
    ['What if the selling estimate leaves out a charge on every lot?', 'Check all four deductions',
      'Can a local closing agent separate one-time charges from costs paid on each sale?'],
  ],
  'values.2': to => [
    [`What if Lot 3 sells for ${to} in the model?`, 'Test the highest lot price',
      'Which nearby closed sale has similar road access to the lot you’re comparing?'],
    ['How much does the plan depend on a premium for Lot 3?', 'What supports the premium?',
      'Which recent local sale had a similar amount of usable ground?'],
    [`What happens to total sales if you pencil in ${to} for Lot 3?`, 'A fresh look at Lot 3',
      'Can a local agent confirm whether the comparison sale included site improvements?'],
    ['Why does cutting the price of Lot 3 also cut selling costs?', 'Trace the Lot 3 fees',
      'What selling charges on a local example would stay fixed at a lower price?'],
    ['What if Lot 3 has less usable space than the comparison lot?', 'Check the usable area',
      'Could a local surveyor help compare the slopes and boundaries on both sites?'],
    [`How does pricing Lot 3 at ${to} change the whole project?`, 'One price, four-lot margin',
      'Which nearby sales can you verify had comparable utility connections?'],
    ['How much would a modest discount on Lot 3 affect the margin?', 'A smaller Lot 3 premium',
      'What did a nearby buyer actually pay after any seller credits?'],
    ['Can a single sale change both sides of the margin calculation?', 'Two numbers move on Lot 3',
      'Which local sale can you verify included land alone?'],
  ],
  reserve: to => [
    [`What does a ${to} contingency actually cover in the calculator?`, 'A reserve for site work',
      'Which part of a local site bid still has the widest price range?'],
    [`How much cash does a ${to} contingency represent?`, 'Turn a reserve into dollars',
      'What amount has the local contractor already allowed for uncertain quantities?'],
    ['How much would a larger contingency add to the site work budget?', 'The price of uncertainty',
      'Which unknowns could a local soil test help narrow down?'],
    [`Does a ${to} contingency apply to the land price too?`, 'What gets the extra cushion?',
      'Can an estimator break the local construction bid into labor, materials and design?'],
    ['How does a bigger reserve affect profit before a single bill changes?', 'Budget room for surprises',
      'Which parts of the local grading bid still need a firm price?'],
    [`How much profit remains with a ${to} work reserve?`, 'A wider range for site work',
      'Which unpriced items would you take back to the local contractor for a range?'],
    ['How much does a small change in the reserve move total costs?', 'Three points of contingency',
      'Can the local contractor point out any contingency already included in the bid?'],
    ['What if the site work budget stays fixed but its reserve grows?', 'Same bid, larger reserve',
      'Which excluded item on a local quote could you ask the contractor to price separately?'],
  ],
  carry: to => [
    [`What happens if annual holding expenses reach ${to}?`, 'A year of bills on the land',
      'Which recurring bills can a local owner or property manager confirm?'],
    ['How much does a higher annual carrying cost change the margin?', 'Count the recurring bills',
      'Which local insurance quote covers the same period as the assumed hold?'],
    [`What would ${to} a year in carrying costs mean for profit?`, 'A bill that comes back',
      'How often would a local service crew bill for routine upkeep?'],
    ['What happens when annual carry nearly doubles?', 'A bigger annual bill',
      'Which charges on a local cost sheet belong to one year of ownership?'],
    ['Would a bigger upkeep budget also raise interest?', 'Upkeep and interest',
      'Can a local contractor separate routine upkeep from one-time site work?'],
    [`How much room is left if it costs ${to} to hold the land for a year?`, 'The cost of waiting a year',
      'What annual total do the local tax records and current insurance quote support?'],
    ['How does an extra recurring expense show up over twelve months?', 'Add up twelve months',
      'Which monthly service costs can you confirm with a local provider?'],
    ['What if the carrying budget missed a yearly renewal?', 'Check the renewal date',
      'Which recurring charges in a local estimate have a renewal date inside the hold?'],
  ],
  'values.0': to => [
    [`What if the lowest-priced lot brings in just ${to}?`, 'Start with Lot 1',
      'Which nearby sale has a similar amount of road frontage?'],
    ['How much would a discount on the lowest-priced lot change the margin?', 'Revisit the low end',
      'Can a local agent confirm the conditions behind the lowest nearby sale?'],
    [`What would a ${to} price on Lot 1 mean for selling fees?`, 'Fees follow Lot 1 down',
      'Which items on a local seller statement changed with the final price?'],
    ['What if access makes Lot 1 harder to compare?', 'Match the driveway first',
      'Could a local surveyor show where access differs between the two sites?'],
    ['How much does one lower lot price change profit on all four sales?', 'One lot pulls down the total',
      'Which nearby closed sales had the same mix of road access and utilities?'],
    [`Can you still see a pretax profit with Lot 1 at ${to}?`, 'Test a bigger Lot 1 discount',
      'What restrictions did a local agent find on the closest lower-priced sale?'],
    ['Why does profit fall less than the discount on Lot 1?', 'Find the missing dollars',
      'What percentage of a local seller’s costs depends on the sale amount?'],
    ['What changes if you lower Lot 1 and leave the other three alone?', 'Hold three prices steady',
      'Which local sale would you use to check Lot 1 on its own merits?'],
  ],
  fee: to => [
    [`What do ${to} purchase fees cost on this land price?`, 'A fee on the land purchase',
      'Which fees would a local closing agent put on the buyer’s side?'],
    ['How much does another half point add at purchase?', 'Half a point at purchase',
      'What would a local closing office include in its written fee estimate?'],
    ['What changes when you double the purchase fee percentage?', 'Twice the purchase fees',
      'Which line items on a local buyer estimate are fixed dollar amounts?'],
    ['Do higher purchase fees increase the interest bill in this model?', 'Check the loan balance',
      'Would a local lender include any closing fees in the amount borrowed?'],
    [`How much do fees add to the land price at ${to}?`, 'Land price plus closing fees',
      'Which upfront items does the local title office classify as prepaid taxes or insurance?'],
    [`What does a ${to} purchase fee do to the four-lot margin?`, 'One purchase, four sales',
      'Which fees would a local closing agent charge just once when the land changes hands?'],
    ['Which fees change when you adjust the cost of buying the land?', 'Which price sets the fee?',
      'Which price does a local title company use for each charge on its estimate?'],
    ['What if the buyer’s closing estimate was too low?', 'Reread the buyer’s estimate',
      'Could the local bank flag any loan origination charges already counted elsewhere?'],
  ],
  extras: to => [
    [`Where does a one-time ${to} expense show up in profit?`, 'One bill outside the bid',
      'What work did the local contractor explicitly exclude from the original bid?'],
    ['Does the contingency grow if you add a separate survey bill?', 'A survey outside site work',
      'Can a local surveyor confirm which tasks the original quote left out?'],
    [`What if a separate utility connection costs ${to}?`, 'A separate utility bill',
      'Which connection charges can the local utility confirm in writing?'],
    ['How much of an extra bill comes straight out of profit?', 'Follow a one-time cost',
      'Can a local contractor confirm whether that charge is per visit or per project?'],
    ['What happens if you budget for a separate engineering study?', 'Is the study in the bid?',
      'Which studies can the local engineer confirm are already in the design fee?'],
    [`What would an unplanned ${to} expense do to margin?`, 'A gap in the original scope',
      'Which excluded item would you ask a second local contractor to price?'],
    ['What if a one-time cost covers all four lots?', 'One charge for the project',
      'Does the local provider’s written price cover all four sites together?'],
    ['Does adding a separate expense change the selling fees?', 'Extra cost, same sales',
      'Which charges on a local estimate would stay the same at any sale price?'],
  ],
  'values.3': to => [
    [`What if the fourth lot brings in ${to} instead?`, 'A lower price for Lot 4',
      'Which nearby sale had a similar driveway length and slope?'],
    ['What if the sale you used to price Lot 4 included improvements?', 'Look past the Lot 4 price',
      'Can a local agent confirm what the seller had already installed?'],
    [`How much would Lot 4 at ${to} change total selling costs?`, 'What Lot 4 costs to sell',
      'Which local fee estimate would let you check the effect of that price change?'],
    ['What if Lot 4 and its comparison sale have different utility access?', 'Compare the connections',
      'Which utility provider can confirm service at both locations?'],
    ['How far does the margin fall with a deeper discount on Lot 4?', 'A bigger cut on Lot 4',
      'What did similar nearby lots sell for after accounting for seller concessions?'],
    [`What happens to gross sales if Lot 4 drops to ${to}?`, 'Add the four prices again',
      'Which nearby sale can you verify was for a single lot?'],
    ['How much of a Lot 4 discount comes back as lower fees?', 'The offset on Lot 4',
      'Can a local agent show how a smaller sale would change the fee estimate?'],
    ['What if a builder restriction lowered the price you assumed for Lot 4?', 'Check the sale conditions',
      'Could a local title professional confirm whether either sale had a builder requirement?'],
  ],
  loan: to => [
    [`What does financing ${to} of the land change?`, 'Borrow more at the same rate',
      'What share of a land purchase would a local lender consider financing?'],
    ['What if the loan covers three quarters of the purchase?', 'Who covers the last quarter?',
      'Could your local banker separate the down payment from funds required for title and recording?'],
    [`Does financing ${to} of the land also cover site work in the model?`, 'What the land loan covers',
      'Which site expenses would require a separate quote from a local lender?'],
    ['How much interest does a slightly larger land loan add?', 'A small change in borrowing',
      'What loan balance would a local lender use for the first interest calculation?'],
    ['Why does a bigger loan change profit at the same purchase price?', 'Same land, more interest',
      'Would the quoted local rate still apply to the larger amount?'],
    [`What does a hypothetical ${to} land loan do to margin?`, 'Test a high loan share',
      'What borrowing limit does a local lender actually put in writing?'],
    ['Can changing the down payment move the margin without changing the rate?', 'A smaller down payment',
      'How much cash would the local lender require at closing under its written terms?'],
    [`What would a year of interest cost with ${to} financed?`, 'One year on a larger balance',
      'Does a nearby bank’s sample repayment schedule show a declining balance or a lump sum due at maturity?'],
  ],
  'values.1': to => [
    [`What happens if you put ${to} on Lot 2 and keep the other prices?`, 'Give Lot 2 its own estimate',
      'Which local sale would you compare with Lot 2 for access and size?'],
    ['How would a discount on Lot 2 affect all four sales together?', 'One discount in the total',
      'Which local sale records show the final amount paid for a similar lot?'],
    ['What if the estimate for Lot 2 came from a sale with better access?', 'Check the road to Lot 2',
      'Who could confirm whether the local comparison sale included a shared driveway?'],
    [`How much selling expense disappears if Lot 2 falls to ${to}?`, 'A fee changes with Lot 2',
      'Which charges would a local closing agent recalculate at that price?'],
    ['Would a smaller Lot 2 price change matter at the project level?', 'Zoom out from Lot 2',
      'Which recent local sale had a similar lot shape and usable area?'],
    ['How much of the margin rests on the second lot’s price?', 'A tougher test for Lot 2',
      'Can a local agent check whether the nearest sale included a credit for site work?'],
    [`What does a ${to} sale on Lot 2 mean for pretax profit?`, 'One sale changes the margin',
      'Which nearby sales had similar access to water and power?'],
    ['What could a single average hide about the price of Lot 2?', 'Look inside the lot average',
      'Which local sale would you verify before using one average for all four lots?'],
  ],
};

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export function dollars(value: number) {
  return usd.format(value).replace(/\.00$/, '');
}

export function margin(value: number) {
  return (value * 100).toFixed(1) + '%';
}

function explain({ field, before, after, cycle }: FrontageScenario) {
  const reserve = dollars(after.contingency);
  const interest = dollars(after.interest);
  const fees = dollars(after.saleFees);
  const feeSaving = dollars(before.saleFees - after.saleFees);
  const priceCut = dollars(before.gross - after.gross);
  const sales = dollars(after.gross);
  const average = dollars(after.gross / FRONTAGE_BASE.values.length);
  switch (field) {
    case 'work':
      return [
        `The ${FRONTAGE_BASE.reserve}% contingency adds another ${dollars(after.contingency - before.contingency)}.`,
        `Clearing adds to the bid itself and raises the reserve to ${reserve}.`,
        `Allowing more for drainage automatically sets aside an extra ${dollars(after.contingency - before.contingency)} for overruns.`,
        `Counting the driveway twice would inflate both the work estimate and its ${reserve} contingency.`,
        `An extra run of pipe affects the work budget. Annual carry stays at ${dollars(after.holding)}.`,
        `Even with the larger construction budget, the land loan still costs ${interest} in interest.`,
        `Put the survey here and the calculator includes it when setting aside ${reserve} for surprises.`,
        `The excavation allowance pushes the contingency up to ${reserve} before any digging starts.`,
      ][cycle];
    case 'months':
      return [
        `Interest rises by ${dollars(after.interest - before.interest)} and holding expenses by ${dollars(after.holding - before.holding)}.`,
        `The extra quarter adds ${dollars(after.holding - before.holding)} in running expenses on top of the larger interest bill.`,
        `Interest doubles to ${interest}. Paying for the land happens just once.`,
        `Even with the same closing prices, carrying the land another four months costs ${dollars(after.holding - before.holding)} before interest.`,
        `The example assumes the same loan terms for the full two and a half years. Interest reaches ${interest}.`,
        `Compare the original ${dollars(before.interest)} in interest with ${interest}. That's ${dollars(after.interest - before.interest)} extra.`,
        `Three annual rounds of upkeep and other recurring bills total ${dollars(after.holding)} before borrowing costs.`,
        `The calculator carries the entire balance until the end. Interest alone reaches ${interest}.`,
      ][cycle];
    case 'rate':
      return [
        `Apply the higher rate to the borrowed ${dollars(FRONTAGE_BASE.buy * FRONTAGE_BASE.loan / 100)} for twelve months and interest climbs to ${interest}.`,
        `One percentage point on this balance adds ${dollars(after.interest - before.interest)} in twelve months.`,
        `The work budget stays at ${dollars(FRONTAGE_BASE.work)}. Only the cost of borrowing rises.`,
        `At the revised rate, interest reaches ${interest} for one year.`,
        `Every additional dollar of interest comes out of earnings because the loan balance stays fixed.`,
        `Even this small shift pushes annual interest past ${dollars(before.interest)}, up to ${interest}.`,
        `Holding the borrowed amount steady for twelve months gives an interest bill of ${interest}.`,
        `Lots still bring in ${sales} altogether. The difference comes from financing alone.`,
      ][cycle];
    case 'loan':
      return [
        `Financing four fifths leaves ${dollars(FRONTAGE_BASE.buy / 5)} of the land price to cover in cash, before closing costs.`,
        `Subtract the borrowed ${dollars(FRONTAGE_BASE.buy * 0.75)} and the remaining quarter comes to ${dollars(FRONTAGE_BASE.buy / 4)}.`,
        `This borrowing covers land alone. The entire ${dollars(FRONTAGE_BASE.work)} site budget remains separate.`,
        `The additional principal costs ${dollars(after.interest - before.interest)} in interest over twelve months.`,
        `More of the purchase now earns interest for the lender. The yearly charge reaches ${interest}.`,
        `This extreme example puts almost the entire purchase on credit and assumes the original rate still applies.`,
        `Putting less cash down shifts more onto the loan. That brings the annual interest bill to ${interest}.`,
        `With no principal payments during the year, the calculator counts ${interest} in borrowing costs.`,
      ][cycle];
    case 'sell':
      return [
        `On ${sales} in gross sales, selling costs rise from ${dollars(before.saleFees)} to ${fees}.`,
        `One point applies to the combined price of all four lots. That's ${dollars(after.gross / 100)}.`,
        `Multiply the revised percentage by the combined resale proceeds of ${sales}. You get ${fees} even though the original bid never moved.`,
        `Subtracting ${fees} in fees leaves the seller ${dollars(after.gross - after.saleFees)} before other expenses.`,
        `For every ten dollars a buyer pays, the model now assigns one dollar to selling expenses.`,
        `Spread over four closings, that half point adds an average of ${dollars((after.saleFees - before.saleFees) / 4)} per lot.`,
        `The larger fee absorbs ${dollars(after.saleFees - before.saleFees)} that previously counted toward earnings. The four buyers pay exactly as much as before.`,
        `A single percentage stands in for charges across all four transfers. Together they reach ${fees}.`,
      ][cycle];
    case 'reserve':
      return [
        `The reserve rises from ${dollars(before.contingency)} to ${reserve} on ${dollars(FRONTAGE_BASE.work)} of work alone.`,
        `Each percentage point on this work budget represents ${dollars(FRONTAGE_BASE.work / 100)}. Together they set aside ${reserve}.`,
        `The contingency brings the total allowance for construction and soft costs to ${dollars(FRONTAGE_BASE.work + after.contingency)}.`,
        `Only the budget for construction and professional services gets that ${reserve} cushion. Acquisition expenses sit outside it.`,
        `The model counts all ${reserve} as a cost even though nobody has spent it yet.`,
        `With ${reserve} earmarked for unknowns, the calculator still holds the underlying bid steady.`,
        `Those three extra points add ${dollars(after.contingency - before.contingency)} to the budget without changing the bid.`,
        `The cushion for surprises grows to ${reserve}. The amount borrowed stays the same.`,
      ][cycle];
    case 'carry':
      return [
        `The model counts a full year of expenses. Interest stays at ${interest}.`,
        `Recurring costs now average ${dollars(after.holding / 12)} per month, before loan payments.`,
        `Since the hold lasts exactly one year, the entire annual amount appears once in project costs.`,
        `Routine bills plus loan interest now total ${dollars(after.holding + after.interest)} over twelve months.`,
        `Maintenance sits outside the land loan, so the calculator still charges ${interest} in interest.`,
        `Insurance, taxes and upkeep share one line. Borrowing costs appear separately.`,
        `The new figure works out to about ${dollars((after.holding - before.holding) / 12)} more each month.`,
        `An annual renewal belongs in the recurring budget. The one-time expense line stays at zero.`,
      ][cycle];
    case 'fee':
      return [
        `The buyer's side of the closing statement would show ${dollars(after.buyFees)} in fees on top of the land itself.`,
        `Another half point brings the buyer's estimated closing bill to ${dollars(after.buyFees)}.`,
        `Acquisition charges double to ${dollars(after.buyFees)} while the seller's deductions stay put.`,
        `The loan covers a share of the parcel price alone. Interest stays at ${interest}.`,
        `Add ${dollars(after.buyFees)} to the land price and the initial purchase totals ${dollars(FRONTAGE_BASE.buy + after.buyFees)}.`,
        `The calculator applies the buyer's fee once, regardless of how many lots sell later.`,
        `The buyer now pays ${dollars(after.buyFees)} in fees. Deductions at resale still total ${fees}.`,
        `This revision increases acquisition expenses by ${dollars(after.buyFees - before.buyFees)} without changing what the owner receives for the property.`,
      ][cycle];
    case 'extras':
      return [
        'The model counts that cost once. The work reserve and selling fees stay the same.',
        `Putting the survey here leaves the work contingency at ${reserve}.`,
        'The connection charge enters the project budget once, even with four separate sales.',
        'Each dollar entered here increases the project total by exactly one dollar.',
        'A study entered separately sits outside the percentage allowance for construction surprises.',
        `After this extra expense, the full project now costs ${dollars(after.cost)}.`,
        `A shared bill works out to ${dollars((after.cost - before.cost) / 4)} per lot if split evenly.`,
        `Selling expenses still total ${fees} because all four buyers pay the original amounts in the example.`,
      ][cycle];
    case 'values.0':
      return [
        `A ${priceCut} cut to the lowest starting price reduces the four-lot total to ${sales}. Selling costs shrink by ${feeSaving}.`,
        `Even at the bottom of the range, this single price moves the project average by ${dollars((before.gross - after.gross) / 4)} per lot.`,
        `The percentage stays fixed, but applying it to a smaller number trims ${feeSaving} from selling fees.`,
        `Allowing ${priceCut} less for difficult access puts the combined proceeds at ${sales} before expenses.`,
        `Only one buyer pays less in this example. The amount collected across four closings shrinks by ${priceCut}.`,
        `Against the new ${sales} in revenue, the calculator counts ${dollars(after.cost)} in total expenses.`,
        `The difference is ${feeSaving}. That's the selling expense avoided when the buyer pays ${priceCut} less.`,
        `The other three lots still contribute ${dollars(before.gross - FRONTAGE_BASE.values[0])} before deductions.`,
      ][cycle];
    case 'values.1':
      return [
        `Replacing just the second figure pulls combined sales down to ${sales}. The other three stay untouched.`,
        `A ${priceCut} reduction here pulls the average down to ${average} across the project.`,
        `Taking ${priceCut} off for a possible access difference leaves the underlying site budget unchanged.`,
        `Multiply the ${priceCut} reduction by the ${FRONTAGE_BASE.sell}% selling rate. That saves ${feeSaving} at closing.`,
        `The revised figure moves the average by just ${dollars((before.gross - after.gross) / 4)} per lot, but the full project gives up ${priceCut} in revenue.`,
        `Holding all three neighboring estimates steady still leaves a ${priceCut} gap in total proceeds.`,
        `The revised proceeds of ${sales} must still cover the entire land purchase, loan interest and development budget.`,
        `Lot 2 drops by ${priceCut}. The average per lot slides from ${dollars(before.gross / FRONTAGE_BASE.values.length)} to ${average}.`,
      ][cycle];
    case 'values.2':
      return [
        `The top starting price drops by ${priceCut}. At ${FRONTAGE_BASE.sell}% of gross sales, the fee also falls by ${feeSaving}.`,
        `That narrows the gap between the two highest prices to ${dollars(FRONTAGE_BASE.values[2] - (before.gross - after.gross) - FRONTAGE_BASE.values[1])}.`,
        `The combined total moves from ${dollars(before.gross)} to ${sales}, even though three entries never changed.`,
        `The fee follows the price because the calculator takes ${FRONTAGE_BASE.sell}% of each sale. This reduction saves ${feeSaving}.`,
        `Allowing for a smaller usable area takes ${priceCut} out of revenue while leaving construction costs alone.`,
        `Dividing the new total across four lots gives ${average} each on average. None of the other entries moved.`,
        `After a ${priceCut} adjustment, selling expenses ease by ${feeSaving}. The entire project still bears the cost of financing.`,
        `Both estimated earnings and the revenue you divide them by shrink. Total receipts now reach ${sales}.`,
      ][cycle];
    case 'values.3':
      return [
        `Together the four lots now bring in ${sales}. The lower fourth price cuts selling expenses to ${fees}, saving ${feeSaving}.`,
        `Removing a possible premium for improvements trims ${priceCut} from revenue and ${feeSaving} from closing expenses.`,
        `Compare the original fee total of ${dollars(before.saleFees)} with the revised ${fees}. The saving is ${feeSaving}.`,
        `This exercise tests only the buyer's price. Any cost of extending service would need its own estimate.`,
        `A ${priceCut} reduction on the final entry leaves ${sales} in combined revenue to cover the project.`,
        `Start with ${dollars(before.gross - FRONTAGE_BASE.values[3])} for the first three entries, then add the revised fourth figure to get ${sales}.`,
        `Of the ${priceCut} concession, ${feeSaving} comes back as lower selling costs. The rest cuts earnings.`,
        `The calculator measures the effect of a ${priceCut} adjustment. A separate records check would establish any actual restrictions.`,
      ][cycle];
  }
}

export function frontageIssue(weekIndex: number) {
  const scenario = scenarioAt(weekIndex);
  const { cycle, field, label, from, to, before, after, beforeUrl } = scenario;
  const loss = dollars(before.profit - after.profit);
  const [question, headline, localCheck] = angles[field](to, loss)[cycle];
  const caption = [
    question,
    `Open the Dr Bramblett Road 4-lot demo in FrontageIQ. Concept only, with a hypothetical ${dollars(FRONTAGE_BASE.buy)} purchase.\n${beforeUrl}`,
    `Change only “${label}” from ${from} to ${to}. ${explain(scenario)}`,
    `Estimated pretax profit falls ${loss}, from ${dollars(before.profit)} to ${dollars(after.profit)}. Margin drops from ${margin(before.margin)} to ${margin(after.margin)} of gross sales.`,
    localCheck,
  ].join('\n\n');
  const art = field.startsWith('values.') ? 'walk-lots'
    : ['months', 'rate', 'loan'].includes(field) ? 'walk-purchase' : 'walk-costs';
  return {
    topicId: 'topic_frontageiq_fresh_walk_' + String(weekIndex + 1).padStart(3, '0'),
    question, headline, caption,
    evidence: `FrontageIQ model.js at d32ad8d. Hypothetical Dr Bramblett Road case with ${label} changed from ${from} to ${to}. Modeled arithmetic only. No observed prices or private data.`,
    art,
  };
}
