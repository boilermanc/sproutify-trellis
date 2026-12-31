type Visual = readonly [file: string, description: string, match: RegExp, from?: string];
const secondEdition = '2026-12-31';
export const thirdEdition = '2027-01-01';

// A demonstration needs an exact entry from the approved source pack. A model
// may pick a candidate, but can never supply a screen, feature or source path.
type Demo = {
  brand: string; id: string; description: string; title: string; path: string; feature: RegExp;
};
const tour = 'crowe_collection@75339e6/src/components/FeatureTour.tsx';
const landing = 'lets_rejoice_website@f811bd6/src/pages/LandingPage.tsx';
export const demos: Demo[] = [
  {
    brand: 'rekkrd', id: 'screen-wantlist', title: 'The wantlist', path: tour + ':355-362',
    description: 'Rekkrd app demo showing records on a wantlist. Sample titles and counts.',
    feature: /\b(want[ -]?list|wish[ -]?list)\b/i,
  },
  {
    brand: 'rekkrd', id: 'screen-spins', title: 'Listening notes',
    path: 'crowe_collection@75339e6/src/pages/Landing.tsx:1121-1125',
    description: 'Rekkrd app demo showing recent spins and listening history with sample data.',
    feature: /\b(spins|listening history|play history|recent plays)\b/i,
  },
  {
    brand: 'rekkrd', id: 'screen-gear', title: 'Signal chain', path: tour + ':384-392',
    description: 'Rekkrd app demo showing a sample list of audio gear in Stakkd.',
    feature: /\b(gear|signal chain|equipment|stereo setup)\b/i,
  },
  {
    brand: 'rejoice', id: 'screen-feelings', title: 'How you feel', path: landing + ':201,237,348-372',
    description: 'Rejoice app demo showing the opening feeling picker, including Joyful and Sad.',
    feature: /\b(mood|feel(?:ing)?s?|emotion|joyful)\b/i,
  },
  {
    brand: 'rejoice', id: 'screen-notes', title: 'Study notes', path: landing + ':392-396',
    description: 'Rejoice app demo showing the empty Your Notes field for a personal reflection.',
    feature: /\b(notes?|write|jot|journal)\b/i,
  },
  {
    brand: 'rejoice', id: 'screen-library', title: 'Looking back', path: landing + ':458-459',
    description: 'Rejoice app demo showing the reader’s saved devotions and feeling labels.',
    feature: /\b(saved|past|earlier|previous|revisit|look back|return to|reread)\b/i,
  },
  {
    brand: 'pera', id: 'concept', title: 'At the table',
    path: 'lantern@1fe7e92/sites/pera-launch/index.html:65-70,103',
    description: 'Official AI concept of Pera’s tabletop companion. In development. Never imply availability.',
    feature: /\b(tabletop|companion|device|design|prototype)\b/i,
  },
];

export function demoMatches(demo: Demo, source?: { title: string; path: string }) {
  return source?.title === demo.title && source.path === demo.path;
}

// Artwork is an immutable projection of the saved topic, shared by both
// channels. New, more specific subjects precede broader matches but only
// apply from their effective review date. Undated rules are the first edition.
// Rules only see the brand's own question and headline, never an AI URL.
export const catalogue: Record<string, Visual[]> = {
  atlurbanfarms: [
    ['propagation', 'Young plants in individual propagation cells at ATL Urban Farms.',
      /\b(propagation|germinat\w*|trays?|cells?|sprouts?|seed starting)\b/i, thirdEdition],
    ['entrance', 'Red chairs and an umbrella beside the ATL greenhouse entrance.',
      /\b(entrance|chairs?|arriv\w*|visit\w*|pickup)\b/i, thirdEdition],
    [
      'transplant',
      'A young tomato seedling with visible roots beside a planting hole and hand trowel.',
      /\b(transplant(?:s|ed|ing)?|trowels?|planting hole|re[- ]?pot(?:ting|ted)?|potting up|plant(?:ing)? out|root ball)\b/i,
      secondEdition,
    ],
    [
      'greenhouse',
      'The greenhouse at ATL Urban Farms seen from the garden.',
      /\b(gates?|outdoor|visit|greenhouse|farm|paths?|outside|tour|layout)\b/i,
    ],
    [
      'seedlings',
      'Seedling flats catching the light inside the ATL greenhouse.',
      /\b(light|sun|seedlings?|leaves|leaf|soil|bed|tomato|grower|pot|plant|roots?)\b/i,
    ],
  ],
  rekkrd: [
    ['cleaning', 'A record brush touching the grooves of a vinyl LP.',
      /\b(clean(?:ing)?|dust|brush\w*|static)\b/i, thirdEdition],
    [
      'headphones',
      'Two pairs of headphones beside a stereo receiver with glowing meters.',
      /\b(headphones?|headsets?|hi[- ]?fi|stereo|receivers?|amplifiers?|amps?|audio gear|gear (swap|inventory)|signal (path|chain))\b/i,
      secondEdition,
    ],
    [
      'needle',
      'A stylus on the grooves of a vinyl record.',
      /\b(tracks?|bass|songs?|sides?|sound|needle|piano|drum|turntable|shuffle|spins?|melody|vocal|hear)\b/i,
    ],
    [
      'shelf',
      'Colorful record sleeves and a vinyl LP in a crate.',
      /\b(shelves|shelf|records?|album|liner|sleeve|covers?|pressing|collection|crate)\b/i,
    ],
  ],
  rejoice: [
    ['path', 'An early morning path through wildflowers leading to a chapel.',
      /\b(paths?|walk\w*|chapel|church|journey|steps?)\b/i, thirdEdition],
    [
      'table',
      'Three mugs on a small table in the morning sunlight.',
      /\b(table|breakfast|coffee|mugs?|cups?|meals?|gather(?:ing|ed|s)?|fellowship|small group|prayer group)\b/i,
      secondEdition,
    ],
    [
      'dawn',
      'Light over a mountain lake in Rejoice’s opening artwork.',
      /\b(dawn|morning|daylight|stillness|silence|twilight|sunset|joy|hope|peace|rest)\b/i,
    ],
    [
      'prayer',
      'A prayer journal, a small cross and a glowing bedside lamp.',
      /\b(pray\w*|bedtime|words?|devotion\w*|child|read|passage|write|amen|journal)\b/i,
    ],
  ],
  frontageiq: [
    ['drainage', 'An imagined parcel model with a stream passing through a roadside culvert.',
      /\b(drainage|runoff|culverts?|streams?|swales?|creeks?)\b/i, thirdEdition],
    ['utilities', 'A fictional rural lot beside a line of power poles.',
      /\b(power|poles?|utility|utilities|electric\w*)\b/i, thirdEdition],
    [
      'boundary',
      'A survey instrument on a tripod beside a row of flags in an imagined field.',
      /\b(boundar(?:y|ies)|survey(?:s|ed|ing|ors?)?|property lines?|lot lines?|parcel lines?|corner (pins?|markers?)|fence ?lines?)\b/i,
      secondEdition,
    ],
    [
      'estimate',
      'A conceptual worksheet and pencil beside a terrain model.',
      /\b(costs?|bids?|estimates?|budget|quotes?|price|cash|expenses?|fees?|rate|payments?|grading)\b/i,
    ],
    [
      'terrain',
      'A fictional wooded parcel model with a winding road and contour lines.',
      /\b(land|parcels?|road|access|utility|utilities|acres?|site|lots?|map|frontage|split)\b/i,
    ],
  ],
  '247-morning-brief': [
    ['trail', 'An imagined woodland trail junction with a footbridge and blank direction signs.',
      /\b(trails?|trailheads?|parks?|footbridges?|hikes?|hiking)\b/i, thirdEdition],
    ['records', 'An illustrated magnifier and document folders on an editor’s desk.',
      /\b(documents?|records?|reports?|filings?|notices?|minutes|returns?)\b/i, thirdEdition],
    [
      'weather',
      'A red umbrella and yellow boots by a rain-streaked door.',
      /\b(weather|forecasts?|rain(?:fall|y|ing)?|showers?|umbrellas?|raincoats?|downpours?|rain boots)\b/i,
      secondEdition,
    ],
    [
      'meeting',
      'An imagined public meeting room with a microphone at the lectern.',
      /\b(meetings?|council|speak\w*|hearing|agenda|commission|vote|public comment)\b/i,
    ],
    [
      'commute',
      'A car on an imagined tree-lined Georgia road at dusk.',
      /\b(routes?|commut\w*|drive|roads?|traffic|driving|lanes?|detour|road trip)\b/i,
    ],
  ],
  'sweetwater-technology': [
    ['estimate-form', 'Two blank estimate forms and a price tag on a workbench.',
      /\b(quotes?|estimates?|pricing|prices?|bids?)\b/i, thirdEdition],
    ['calendar', 'An illustrated desk calendar and clock for a fictional appointment.',
      /\b(appointments?|schedules?|scheduling|calendar|slots?|reschedul\w*|booking)\b/i, thirdEdition],
    [
      'phone',
      'A white desk phone beneath a curved callback arrow.',
      /\b(voice ?mails?|call[ -]?backs?|call(?:ing|ed)? (?:them |someone )?back|(?:missed|unanswered|phone|incoming|return) (?:a )?calls?|calls? (?:go\w* |went )?unanswered|callers?|ringing phone)\b/i,
      secondEdition,
    ],
    [
      'measure',
      'A phone camera and tape measure beside a board.',
      /\b(measur\w*|photos?|attachments?|pictures?|uploads?|legible|tape|estimator)\b/i,
    ],
    [
      'intake',
      'An envelope follows a dotted route into an inbox.',
      /\b(leads?|inbox|intake|inquir\w*|emails?|contacts?|forms?|messages?|quote|handoff)\b/i,
    ],
    [
      'notes',
      'A pencil and a checklist with a box left open.',
      /\b(tasks?|meeting|deadline|details?|review|notes?|checklist|approval|missing|jobs?|check)\b/i,
    ],
  ],
  pera: [
    ['postcard', 'A blank postcard and a ribbon-tied bundle of letters by the fire.',
      /\b(letters?|mail|postcards?|envelopes?|handwriting|stamps?)\b/i, thirdEdition],
    [
      'kitchen',
      'A wooden spoon and flour in a worn mixing bowl on a sunny kitchen table.',
      /\b(kitchen|recipes?|cook(?:ing|ed)?|bak(?:e|ed|ing)|flour|dough|mixing bowl|wooden spoon|supper|first taste)\b/i,
      secondEdition,
    ],
    [
      'dance',
      'A pair of vintage dancing shoes on a sunlit kitchen floor.',
      /\b(danc\w*|rhythm|feet|music|shoes?|beat)\b/i,
    ],
    [
      'marbles',
      'Glass marbles in a chalk ring on a terracotta step.',
      /\b(games?|marbles?|play\w*|childhood|friends?|recess|rules?)\b/i,
    ],
    [
      'photo',
      'A box camera and keepsake photographs on a tabletop.',
      /\b(photo\w*|camera|memory|memories|album|stor(?:y|ies)|pictures?|family|relative|remember)\b/i,
    ],
  ],
};

// Never choose a demo by keyword in library or historic cards. Only the
// daily editorial process can pin one after reviewing its actual subject.
for (const demo of demos) {
  catalogue[demo.brand].push([demo.id, demo.description, /(?!)/, thirdEdition]);
}
