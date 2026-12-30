// A failed generation may propose one evergreen draft. The caller still
// checks the source, copy and publication history before admitting it.
type Draft = { question: string; answer: string; instagram?: string; headline: string };

const library = new Map<string, { source: string; drafts: Draft[] }>([
  ['atlurbanfarms', {
    source: 'Seedling care',
    drafts: [
      {
        question: 'When do I start counting the days to maturity on a seedling listing?',
        answer: 'Look in the growing instructions for a starting point. Are you counting from sowing or from transplanting? If the listing leaves that open, ask the grower before you pencil a harvest into your calendar.',
        instagram: 'Before you circle a harvest date, look for the starting line. Does the variety count from sowing or transplanting? Ask the grower if the notes leave you guessing.',
        headline: 'When does the count begin?',
      },
      {
        question: 'How can I try a planting layout before I dig?',
        answer: 'If your variety lists spacing, lay a measuring tape across the bed and set a pebble where each stem would go. Stand at the edge and reach for the farthest pebble. Move the markers until you can tend that row comfortably.',
        instagram: 'Lay out your garden with pebbles. Use the spacing in the growing notes, then reach for the back row from the path. It’s easy to move a pebble.',
        headline: 'Plan the row with pebbles.',
      },
      {
        question: 'Did the rain reach the seedlings under my porch roof?',
        answer: 'Lift a leaf and feel the mix just below the surface near the edge of the pot. Try the sheltered side too. Compare what you find with the watering guidance for that variety before reaching for the can.',
        instagram: 'The porch steps are wet. How about the pot under the eaves? Feel the mix on the sheltered side and check the variety’s water needs before you pour.',
        headline: 'Check under the leaves.',
      },
      {
        question: 'Will I still be able to open the gate when these seedlings fill out?',
        answer: 'Look for mature width in the growing notes or ask the grower. Cut a piece of string to that width and stretch it across the center of the proposed planting spot. Swing the gate through its full arc and check the clearance.',
        instagram: 'Trace the gate swing with chalk. Use a length of string to picture the plant at its mature width. Is there room to carry a basket through?',
        headline: 'Leave room for the gate.',
      },
    ],
  }],
  ['rekkrd', {
    source: 'Listening notes',
    drafts: [
      {
        question: 'Who played that piano part I keep waiting for?',
        answer: 'Pull the jacket from a recent spin and check the credits for that track. Jot the player’s name in your notes. Look through the sleeves of another artist you love and see if the same hands turn up there.',
        instagram: 'Know the piano break by heart? Check the track credits, save the player’s name and hunt for it on another sleeve in your stack.',
        headline: 'Follow the piano player.',
      },
      {
        question: 'How do I compare the same song on different records?',
        answer: 'Pick a tune you own in different versions. Listen for the moment the singer comes in on each recording. Leave a note about what the band does with the space before that entrance.',
        instagram: 'Same tune, different singers. Drop the needle and listen up to the opening word. What did the band do with that little stretch of time?',
        headline: 'Before the vocal comes in.',
      },
      {
        question: 'Which album in my play history deserves a listen with the liner notes open?',
        answer: 'Pick a record you usually put on while doing something else. Read a paragraph from the sleeve before you sit down. When you hear something the writer mentioned, mark the track in your listening notes.',
        instagram: 'Pull an album that usually keeps you company while you cook. Sit down with the liner notes this time and listen for a detail the writer points out.',
        headline: 'Sit down with the sleeve.',
      },
      {
        question: 'What would I hear if I followed the bass through a whole track?',
        answer: 'Choose a song from your recent spins where you can hum the melody. Follow the bass instead. Listen for a spot where it leaves the kick drum behind. If they meet again, jot down where.',
        instagram: 'Put on a familiar track. Listen for the bass and kick drum moving together, then for the moment they part ways. Save the spot you want to hear again.',
        headline: 'Follow the bass line.',
      },
    ],
  }],
  ['rejoice', {
    source: 'Prayer',
    drafts: [
      {
        question: 'How can I pray before I offer an apology?',
        answer: 'After your reflection, bring the moment back to mind. Try naming what you did without explaining why. Ask for the courage to own that part and the gentleness to hear how it landed.',
        instagram: 'Think of the apology you’ve been rehearsing. Set the explanation aside for a moment. Ask for courage to name your part and listen.',
        headline: 'A prayer before an apology.',
      },
      {
        question: 'Where can I pick up a prayer after an interruption?',
        answer: 'Come back to the prayer points and choose a phrase you remember. Read it slowly. If the interruption is still on your mind, you can bring that into the prayer too.',
        instagram: 'Lost your place when the doorbell rang? Return to a phrase from your reflection. You can talk to God about whatever came to the door.',
        headline: 'Come back to a phrase.',
      },
      {
        question: 'How might I pray for someone I pass on my usual errands?',
        answer: 'Picture the person who opened the shop or helped you find your way. Leave their private story to them. As you finish your reflection, ask for kindness in the encounters still ahead of them.',
        instagram: 'Remember someone you passed on an errand. You can pray for a kind encounter in their day without needing to know the details.',
        headline: 'A prayer on the way home.',
      },
      {
        question: 'What can I bring to prayer when the day feels unfinished?',
        answer: 'Name the task you keep turning over as you settle in. Let your reflection lead into a prayer for rest. If a next step comes to mind, put it on paper and leave the page for morning.',
        instagram: 'What’s still tugging at you as you get ready for bed? Name it in prayer. A note beside the lamp can hold the part you want to remember.',
        headline: 'Leave the page for morning.',
      },
    ],
  }],
  ['frontageiq', {
    source: 'Calculator notes',
    drafts: [
      {
        question: 'Is that site work figure for the whole parcel or for each lot?',
        answer: 'Write the unit beside each quote before entering costs. If a line is priced per lot, multiply it by the lot count to get the project total. Ask the contractor to clarify any line that could be read either way.',
        headline: 'Per lot or per project?',
      },
      {
        question: 'How can I check a grading estimate when the quantity is still open?',
        answer: 'Separate the quoted rate from the volume assumed in the estimate. Keep the rate fixed and try the quantity at each end of the range your contractor gave you. Carry the difference through to estimated pretax profit.',
        headline: 'Separate the rate from the volume.',
      },
      {
        question: 'Which expenses would come due before a lot sale brings in cash?',
        answer: 'Copy the project costs onto a blank timeline. Place each payment where the quote says it falls due, then mark the expected closing. Flag anything you would have to cover before then and confirm the timing with the provider.',
        headline: 'Put payments on a timeline.',
      },
      {
        question: 'Can I trace the change between drafts of a land estimate?',
        answer: 'Keep the earlier estimate open. Write down the old and new amount beside each cost that moved. Add the changes with their signs and compare that sum with the change in total project costs. Trace any gap back to its inputs.',
        headline: 'Account for the gap.',
      },
    ],
  }],
  ['247-morning-brief', {
    source: 'Calendar check',
    drafts: [
      {
        question: 'Which date should I save if an Alpharetta event requires registration?',
        answer: 'Find the registration cutoff on the organizer’s page and put it on your calendar separately from the event. If the notice only gives a date, ask the organizer when signups close before making plans around it.',
        headline: 'Save the signup deadline.',
      },
      {
        question: 'How can I check whether a library group in Roswell meets during a holiday week?',
        answer: 'Open the library calendar to the week you want. Check the listing for your branch alongside its holiday hours. If they disagree, call the branch before inviting someone along.',
        headline: 'Check the holiday exception.',
      },
      {
        question: 'How should I update a shared calendar when practice moves?',
        answer: 'Check the coach’s notice for the affected date and location. Before editing the family calendar, see whether the change applies to that practice or the whole series. Open the next practice afterward to check your edit.',
        headline: 'This practice or the whole series?',
      },
      {
        question: 'Will the last bus still be running when the meeting lets out?',
        answer: 'Find the return stop on the transit agency’s timetable. Match the route direction and service day, then compare the last departure with the meeting’s expected end. Leave room for the walk from the meeting room to the stop.',
        headline: 'Plan the walk to the last bus.',
      },
    ],
  }],
  ['sweetwater-technology', {
    source: 'Website walkthrough',
    drafts: [
      {
        question: 'Can a visitor reach your quote form using only a keyboard?',
        answer: 'Set the mouse aside and start at the top of your homepage. Press Tab toward the quote link. Watch where the visible focus goes, then try opening the form with Enter. Mark any spot where you lose track of your place.',
        headline: 'Set the mouse aside.',
      },
      {
        question: 'Could someone fill in a missed field on your contact form without starting over?',
        answer: 'Use a test copy of the form with fictional details. Leave a required field empty and try to continue. Check whether the message names the missing field and whether the rest of your work stays put.',
        headline: 'Try leaving a field blank.',
      },
      {
        question: 'Can a visitor still read your inquiry form with the text enlarged?',
        answer: 'Open the form and increase your browser zoom. Look for a label that slips behind a field or a button that covers the instructions. Capture the first overlap on the empty form and send it to the person who maintains the page.',
        headline: 'Zoom in on the form.',
      },
      {
        question: 'What happens when a visitor has a question about an existing job?',
        answer: 'Start on your contact page with a pretend request to change a scheduled visit. Follow the wording on the page until you know who to contact. If every route leads to a new quote, sketch a separate path for existing work.',
        headline: 'A question about an existing job.',
      },
    ],
  }],
  ['pera', {
    source: 'In their own voice',
    drafts: [
      {
        question: 'What were the house rules for your favorite childhood game?',
        answer: 'Invite someone to teach you the game the way their family played it. If they start laughing about a rule, let the lesson pause. Ask who came up with that rule and what happened the day they needed it.',
        headline: 'Teach me the house rules.',
      },
      {
        question: 'What did you save your pocket money for?',
        answer: 'Ask where they kept the money while they were saving. Give them time to picture the jar, the envelope or the hiding place. If they want to keep going, ask what it felt like to finally spend it.',
        headline: 'Where did the coins go?',
      },
      {
        question: 'Who taught you how to make something with your hands?',
        answer: 'Invite a relative to show you the motion, even if the tools are long gone. Watch where their hands pause. Ask what the person beside them would have told them to do at that point.',
        headline: 'Show me with your hands.',
      },
      {
        question: 'What would you look for out the window on a long family trip?',
        answer: 'Let the storyteller choose a seat and describe the view from there. When they get to a familiar landmark, ask how they knew it was coming. Leave time for the stories that belong to that stretch of road.',
        headline: 'The view from your seat.',
      },
    ],
  }],
]);

export function fallbackSource(brand: string): string {
  return library.get(brand)?.source ?? '';
}

export function backupDraft(brand: string, day: string): Draft | null {
  const entry = library.get(brand);
  if (!entry || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const instant = Date.parse(day);
  if (!Number.isFinite(instant) || new Date(instant).toISOString().slice(0, 10) !== day) return null;
  // Stateless selection only. Never hunt for a replacement if the shared
  // duplicate gate finds this candidate in the brand's history.
  const days = instant / 86_400_000;
  const count = entry.drafts.length;
  return { ...entry.drafts[((days % count) + count) % count] };
}
