// Editorial alternatives for failed generation. The caller still checks
// every candidate against the brand's source, copy rules and history.
type Draft = { question: string; answer: string; instagram?: string; headline: string };

const library = new Map<string, { source: string; drafts: Draft[] }>([
  ['atlurbanfarms', {
    source: 'Seedling care',
    drafts: [
      {
        question: 'A leaf on your tomato seedling is curling. What would you show the grower?',
        answer: 'Step back far enough to get the whole tomato plant and its pot in the picture. Now turn that leaf over for a close look underneath. Send both views with the variety name, when you noticed the curl and how the potting mix felt at the last watering.',
        instagram: 'Top leaves or bottom leaves? Tuck the tomato tag into the frame beside the curl. Add a wider shot so the grower can see where that leaf sits on the stem.',
        headline: 'A curled leaf and the whole pot.',
      },
      {
        question: 'When does the count on a seedling’s days to maturity begin?',
        answer: 'A tomato seedling already has some growing behind it when you bring it home. Look in the variety notes for the starting point, sowing or transplanting. If it’s missing, ask the grower before circling a harvest week.',
        instagram: 'Give that little tomato tag a second look. Does the count start at sowing or transplanting? Jot the starting point beside the variety name once you know.',
        headline: 'Sowing day or transplant day?',
      },
      {
        question: 'Can you reach the back row of seedlings without stepping into the bed?',
        answer: 'If your variety lists spacing, lay a measuring tape across the bed and set a pebble where each stem would go. Stand at the edge and reach for the farthest pebble. Move the markers until you can tend that row comfortably.',
        instagram: 'Lay out your garden with pebbles. Use the spacing in the growing notes, then reach for the back row from the path. It’s easy to move a pebble.',
        headline: 'Plan the row with pebbles.',
      },
      {
        question: 'Did the rain reach the seedlings under the porch roof?',
        answer: 'Lift a leaf and feel the mix just below the surface near the edge of the pot. Try the sheltered side too. Compare what you find with the watering guidance for that variety before reaching for the can.',
        instagram: 'The porch steps are wet. How about the pot under the eaves? Feel the mix on the sheltered side and check the variety’s water needs before you pour.',
        headline: 'Check under the leaves.',
      },
      {
        question: 'Will the garden gate still open when those seedlings fill out?',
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
        question: 'Which pair of tracks on a favorite LP would you hate to hear on shuffle?',
        answer: 'Leave the needle down through the last few bars. Does the next song cut straight in, hang back for a breath or sneak in under the applause? Put the titles side by side in your spin notes and describe the handoff.',
        instagram: 'Listen across the gap between tracks. Tap along with the ending and see if your foot lands on the next downbeat. Mark that pair on your listening log.',
        headline: 'The gap between tracks.',
      },
      {
        question: 'Who played that piano part you keep waiting for?',
        answer: 'Pull the jacket from a recent spin and check the credits for that track. Jot the player’s name in your notes. Look through the sleeves of another artist you love and see if the same hands turn up there.',
        instagram: 'Know the piano break by heart? Check the track credits, save the player’s name and hunt for it on another sleeve in your stack.',
        headline: 'Follow the piano player.',
      },
      {
        question: 'Same tune, different records. Who makes you wait longer for the vocal?',
        answer: 'Pull a pair of LPs with different versions of a tune you know. Play each opening up to the singer’s entrance. In your listening notes, give the band a line of its own for what it did with that stretch of time.',
        instagram: 'Same tune, different singers. Drop the needle and listen up to the opening word. What did the band do with that little stretch of time?',
        headline: 'Before the vocal comes in.',
      },
      {
        question: 'Which LP from your play history deserves a spin with the liner notes open?',
        answer: 'Pick a record you usually put on while doing something else. Read a paragraph from the sleeve before you sit down. When you hear something the writer mentioned, mark the track in your listening notes.',
        instagram: 'Pull an album that usually keeps you company while you cook. Sit down with the liner notes this time and listen for a detail the writer points out.',
        headline: 'Sit down with the sleeve.',
      },
      {
        question: 'Where do the bass and kick drum part ways on a track you know by heart?',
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
        question: 'What if your child wants to lead the bedtime prayer?',
        answer: 'Let them choose a name to bring before God. Ask what they hope for that person, then give them time to pray in their own words. If they reach for your help, you might finish the thought together and leave the amen to them.',
        instagram: 'At bedtime, ask who’s on your child’s heart. If they’re ready to pray aloud, let them begin. You might hear a name you’d like to bring to your own prayers.',
        headline: 'Leave the amen to them.',
      },
      {
        question: 'How can you pray before offering an apology?',
        answer: 'Bring the moment back to mind as you finish your devotion. Try naming before God what you did, even if you’re still tempted to explain why. Ask for the courage to own your part and listen.',
        instagram: 'Think of the apology you’ve been rehearsing. Set the explanation aside for a moment. Ask for courage to name your part and listen.',
        headline: 'A prayer before an apology.',
      },
      {
        question: 'Where can you pick up a prayer after an interruption?',
        answer: 'Come back to the prayer points and choose a phrase you remember. Read it slowly. If the interruption is still on your mind, you can bring that into the prayer too.',
        instagram: 'Lost your place when the doorbell rang? Return to a phrase from your reflection. You can talk to God about whatever came to the door.',
        headline: 'Doorbell in the middle of prayer?',
      },
      {
        question: 'How might you pray for someone you pass on your usual errands?',
        answer: 'Picture the person who opened the shop or helped you find your way. Leave their private story to them. As you finish your reflection, ask for kindness in the encounters still ahead of them.',
        instagram: 'Remember someone you passed on an errand. You can pray for a kind encounter in their day without needing to know the details.',
        headline: 'A prayer on the way home.',
      },
      {
        question: 'What can you bring to prayer when the day feels unfinished?',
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
        question: 'Will that grading bid still hold when work starts on your North Forsyth parcel?',
        answer: 'Put the bid expiration date beside the planned start of grading. Ask the contractor which date locks in the rate, the day you sign or the day the equipment arrives. Flag the site work line for a fresh quote if the price is still open.',
        headline: 'When does the grading bid expire?',
      },
      {
        question: 'Is that site work figure for the whole parcel or for each lot?',
        answer: 'Take the line for driveway aprons. If the quote covers an apron per lot, show the unit cost and lot count beside the extended amount. If it covers the entire subdivision, mark it as a lump sum before running a different lot count.',
        headline: 'Per lot or per project?',
      },
      {
        question: 'How much does the grading estimate depend on the volume of dirt?',
        answer: 'Find the assumed cubic yards beside the rate in the grading quote. Hold the rate steady and run the low and high volumes your contractor gave you. Compare the estimated pretax profit under each assumption.',
        headline: 'Check the cubic yards.',
      },
      {
        question: 'Which expenses would come due before a lot sale brings in cash?',
        answer: 'Place the projected closing on a timeline. Add the dates for the survey deposit, grading payments and any other costs in your estimate. Flag what falls to the left of closing and confirm those dates with each contractor.',
        headline: 'What comes due before closing?',
      },
      {
        question: 'Can you trace the change between drafts of a land estimate?',
        answer: 'Keep the earlier estimate open. Write down the old and new amount beside each cost that moved. Add the changes with their signs and compare that sum with the change in total project costs. Trace any gap back to its inputs.',
        headline: 'Which project costs moved?',
      },
    ],
  }],
  ['247-morning-brief', {
    source: 'Calendar check',
    drafts: [
      {
        question: 'When should you put your name down to speak at an Alpharetta city meeting?',
        answer: 'Open the city’s notice for the meeting date and look for public comment. Check where to sign up and whether there’s a cutoff before the meeting starts. If the notice leaves that open, ask the clerk before you head over.',
        headline: 'When does the speaker list close?',
      },
      {
        question: 'Which date belongs on the calendar if a Roswell workshop requires registration?',
        answer: 'Find the registration cutoff on the organizer’s page and put it on your calendar separately from the event. If the notice only gives a date, ask the organizer when signups close before making plans around it.',
        headline: 'Save the signup deadline.',
      },
      {
        question: 'How can I check whether a library group in Roswell meets during a holiday week?',
        answer: 'Open the library calendar to the week you want. Check the listing for your branch alongside its holiday hours. If they disagree, call the branch before inviting someone along.',
        headline: 'Is the library group meeting?',
      },
      {
        question: 'If practice in Alpharetta moves, which dates should change on the family calendar?',
        answer: 'Check the coach’s notice for the affected date and location. Before editing the family calendar, see whether the change applies to that practice or the whole series. Open the next practice afterward to check your edit.',
        headline: 'This practice or the whole series?',
      },
      {
        question: 'Can you catch the last bus home after a meeting in Roswell?',
        answer: 'Find the return stop on the transit agency’s timetable. Match the route direction and service day, then compare the last departure with the meeting’s expected end. Leave room for the walk from the meeting room to the stop.',
        headline: 'Plan the walk to the last bus.',
      },
    ],
  }],
  ['sweetwater-technology', {
    source: 'Website walkthrough',
    drafts: [
      {
        question: 'Can the person pricing a job still read the tape measure in a photo sent through your website?',
        answer: 'Lay a tape measure across a scrap of wood. Take a phone photo and attach it to a fictional request on a test copy of your form. Ask a teammate to read the measurement from the attachment they receive, then compare it with the original.',
        headline: 'Can the estimator read the tape?',
      },
      {
        question: 'Can a visitor reach your quote form using only a keyboard?',
        answer: 'Set the mouse aside and start at the top of your homepage. Press Tab toward the quote link. Watch where the visible focus goes, then try opening the form with Enter. Mark any spot where you lose track of your place.',
        headline: 'Tab your way to the quote form.',
      },
      {
        question: 'Could someone fill in a missed field on your contact form without starting over?',
        answer: 'Use a test copy of the form with fictional details. Leave a required field empty and try to continue. Check whether the message names the missing field and whether the rest of your work stays put.',
        headline: 'Does a missed field erase the rest?',
      },
      {
        question: 'Can a visitor still read your inquiry form with the text enlarged?',
        answer: 'Open the form and increase your browser zoom. Look for a label that slips behind a field or a button that covers the instructions. Capture the first overlap on the empty form and send it to the person who maintains the page.',
        headline: 'Zoom in on the form.',
      },
      {
        question: 'What happens when a visitor has a question about an existing job?',
        answer: 'Start on your contact page with a pretend request to change a scheduled visit. Follow the wording on the page until you know who to contact. If every route leads to a new quote, sketch a separate path for existing work.',
        headline: 'Can you move a scheduled visit?',
      },
    ],
  }],
  ['pera', {
    source: 'In their own voice',
    drafts: [
      {
        question: 'Where did you learn to dance, and who took the lead?',
        answer: 'If someone in your family feels like telling the story, ask what the floor felt like. Kitchen linoleum, a polished gym, grass under bare feet? If they start tapping out the steps under the table, give them room to finish the dance.',
        headline: 'What was under your dancing feet?',
      },
      {
        question: 'Where did everybody sleep when the cousins came to stay?',
        answer: 'Ask a relative to picture the house after the lights went out. If they remember a row of blankets on the floor, ask who was close enough to whisper to and what it took to keep from laughing.',
        headline: 'Who got the couch?',
      },
      {
        question: 'What did you save your pocket money for?',
        answer: 'Ask someone in your family to take you back to the hiding place for those coins. Was it a jar, an envelope, the toe of an old sock? If they feel like going on, ask what they carried home from the shop.',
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

export function editorialText(brand: string): string[] {
  return (library.get(brand)?.drafts ?? []).flatMap(draft =>
    [draft.question, draft.answer, draft.headline, ...(draft.instagram ? [draft.instagram] : [])]);
}

// Start the expanded rotation with the December 31 editorial batch.
const rotationStart = Date.parse('2026-12-31');

export function backupOptions(brand: string, day: string): Draft[] {
  const entry = library.get(brand);
  if (!entry || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return [];
  const instant = Date.parse(day);
  if (!Number.isFinite(instant) || new Date(instant).toISOString().slice(0, 10) !== day) return [];
  const days = (instant - rotationStart) / 86_400_000;
  const { drafts } = entry;
  const start = ((days % drafts.length) + drafts.length) % drafts.length;
  return drafts.map((_, i) => ({ ...drafts[(start + i) % drafts.length] }));
}

export function backupDraft(brand: string, day: string): Draft | null {
  return backupOptions(brand, day)[0] ?? null;
}
