// Original evergreen Facebook drafts. The references pin the product or
// editorial context for each exercise. They do not establish current events,
// readiness of a prototype, or feasibility of any real parcel.
function source(title: string, path: string, evidence: string) {
  return { title, path, evidence };
}

function idea(id: string, evidence: ReturnType<typeof source>, question: string, headline: string, answer: string) {
  return { id, question, answer, headline, source: { ...evidence } };
}

const guide = 'landman@2bc9021/guide.html';
const map = 'landman@2bc9021/landing.html';
const desk = 'morning_brief@f1caef8/docs/facebook-pilot.md';
const studio = 'sweetwater-technology@77f4a4e/src/servicesContent.ts';
const pera = 'lantern@1fe7e92/sites/pera-launch/index.html';

const lots = source('Concept only', guide + ':38-50,79-81', 'The Dr Bramblett Road example models four possible lots. Changing count retains the site work budget.');
const margin = source('Calculator notes', guide + ':46-80', 'The worked example separates gross sales, pretax profit, margin, financing and project costs.');
const check = source('Parcel review', map + ':112-113', 'The feasibility demo distinguishes acreage estimates, concept layouts and checks requiring local review.');
const sales = source('Comparable sales', guide + ':89-90', 'The North Forsyth examples identify a builder requirement on the Harvest Way sale and flag access, utilities and restrictions.');
const saves = source('Scenario notes', map + ':114-115', 'Guests can save in one browser. Shared links disclose the selected parcel and assumptions.');

const commute = source('Before you leave', desk + ':66-85', 'The desk checks local weather, road direction, closure times, venues and cancellations against dated sources.');
const nonprofit = source('Nonprofit reports', desk + ':70-75', 'The editor checks the organization and fiscal period against its original public return.');
const records = source('Reading local records', desk + ':30-47', 'The weekly review distinguishes agenda items, decisions, reporting periods and the dates on individual records.');
const calendar = source('Calendar check', desk + ':87-129', 'School pickup, meeting, event and road schedules require dates, local times and checks for exceptions.');
const sports = source('From the sidelines', desk + ':120-134', 'The sports checklist separates team, grade, division, event date and confirmed results.');

const website = source('Website walkthrough', studio + ':36-45', 'The assessment examples trace a visitor’s path through quote requests, contact forms, routing and follow-up.');
const tools = source('Everyday tools', studio + ':19-29', 'The coaching examples use inbox filters, calendars, draft replies and checklists with human review.');
const handoff = source('How the work moves', studio + ':51-60', 'The studio describes inquiry, estimate and scheduling handoffs with people responsible for pricing and approval.');
const build = source('Before you build', studio + ':51-73', 'The design process starts with existing work, customer tasks, staff approvals and hands-on trials.');

const photo = source('A family photograph', pera + ':45-60', 'The Pera design starts stories with a printed photo, a question or a memory. The storyteller chooses what to share.');
const voice = source('In their own voice', pera + ':55-69', 'Pera’s storytelling concept centers the original voice, gentle follow-ups and time to answer.');
const table = source('At the table', pera + ':65-70,103', 'The tabletop companion is a design in development. Placement, sound and how to hold photos are open design questions.');
const choice = source('Storyteller’s choice', pera + ':55-69,83-96', 'Pera’s design calls for explicit recording cues, review and a choice of audience.');

export const expansionIdeas = {
  frontageiq: [
    idea('restriction', sales, 'Could the buyer of that nearby lot choose their own builder?', 'Look past the sale price.',
      'One North Forsyth sale in the FrontageIQ guide, on Harvest Way, came with a builder requirement. Try adding a column for conditions of sale beside each price you compare. Which lots still look like a fair match for the one you’re studying?'),
    idea('weakest', lots, 'Which lot would be the hardest to sell at your starting price?', 'Price the awkward lot first.',
      'Pick the lot with the toughest access in a concept layout. Lower just its estimated sale price. Compare the new pretax margin with the one you got when every lot looked equally attractive.'),
    idea('benchmark', sales, 'What makes a nearby sale worth comparing?', 'Look beyond the distance.',
      'Take a recent sale and draw three columns for access, utilities and restrictions. Fill in what you know for both sites. A blank column gives you a specific question to research before borrowing that price.'),
    idea('denominator', margin, 'Why does my margin look different from the calculator’s?', 'Check the bottom number.',
      'Write estimated pretax profit above a line and projected gross lot sales below it. Divide to get the margin FrontageIQ uses. If you put total costs on the bottom, you answered a different question.'),
    idea('outline', check, 'What can you learn from a parcel with an acreage estimate and no layout?', 'Start with the road.',
      'Trace the edge that meets the road and sketch where a driveway might go. Mark that spot as a question for local review. An acreage estimate alone can’t tell you whether that entrance will work.'),
    idea('budget', margin, 'Where could a site work estimate be counting the same cost twice?', 'Read the scope line by line.',
      'Put the contractor’s scope beside your extras. If clearing appears in both places, ask what each line includes. Keep the original estimate until you can explain the difference.'),
    idea('browser', saves, 'Where did the scenario I saved as a guest go?', 'Try the original browser.',
      'Go back to the device and browser you used. Open Saved there. If you want the scenario in your account, sign in on that same browser and choose Import from browser.'),
    idea('carry', margin, 'What would an extra stretch of holding time change?', 'Give the calendar a cost.',
      'List which expenses continue while the land is held. Make a second estimate for a longer timeline, keeping sale prices fixed. Compare the two carrying cost totals before revisiting the rest of the model.'),
    idea('lostlot', lots, 'How much of a four-lot plan depends on the fourth lot?', 'Try it with one fewer lot.',
      'Open the Dr Bramblett Road example in FrontageIQ. Note the estimated maximum offer, then change four lots to three. The calculator keeps the original site work budget. Which costs would you still have if the fourth lot disappeared? Concept only.'),
    idea('access', check, 'Where would each proposed lot meet the road?', 'Trace every entrance.',
      'Use a different pencil mark for each possible entrance on a concept sketch. Circle any path that crosses another lot. Take those questions to the county and a qualified local professional.'),
    idea('sharing', saves, 'What will someone see if I share a FrontageIQ scenario?', 'Check what travels with the link.',
      'The link carries the parcel and your figures. Anyone with it can see those assumptions. For a practice run, use a demo parcel and invented inputs, then open the link yourself before sharing.'),
    idea('labels', margin, 'Is every number in your estimate equally solid?', 'Label your assumptions.',
      'Mark each cost as a quote, an estimate or an open question. Pick the biggest uncertain line and try a higher figure. How far did the estimated offer limit move?'),
    idea('utilities', sales, 'Do two neighboring parcels have the same utility options?', 'Check each connection.',
      'List the utilities reported for the comparison sale. Beside each one, write down who can confirm service and connection costs for the parcel you’re studying. Leave unconfirmed entries open.'),
    idea('offer', margin, 'Why can’t I put the whole remaining project budget toward land?', 'Leave room for purchase costs.',
      'In the worked example, the remaining balance also covers purchase fees and interest. Trace those lines from the land price to the total project cost. Which ones change when you adjust the price?'),
    idea('snapshot', check, 'What should I write beside a map screenshot?', 'Give every map a date.',
      'Add the parcel reference, the source date and the words Concept only. Mark boundaries that still need a survey. A colleague looking at the picture later can see what you actually checked.'),
    idea('lotmix', lots, 'What does a single average lot price hide?', 'Give each lot its own line.',
      'Start with the four-lot concept. Price each possible lot separately and write down the reason for each difference. If your best lot has to carry the whole estimate, which sale supports its price?'),
    idea('fee', margin, 'Why doesn’t every dollar of lower sales come straight out of estimated profit?', 'Follow the selling fees.',
      'In the FrontageIQ worked example, a drop in lot prices also reduces selling fees. Compare both lines before and after the change. Note which project costs stayed fixed.'),
    idea('pair', saves, 'How can two people compare the same parcel without talking past each other?', 'Start with the same inputs.',
      'Share a sample scenario using nonprivate figures. Each person can then pick one assumption they would change and explain why. Compare the assumptions before comparing the results.'),
    idea('review', check, 'Which questions belong on a first parcel walk?', 'Bring a sketch and a pencil.',
      'With permission to visit, take a concept sketch and mark visible slopes, road edges and possible utility locations. Keep observations separate from questions for a surveyor or local reviewer.'),
    idea('reserve', margin, 'What is your contingency supposed to cover?', 'Name the uncertainty.',
      'Pick a cost that still has a wide range. Write down what would push it high and check whether you already allowed for that possibility elsewhere. Keep a separate note for anything still unpriced.'),
    idea('reset', check, 'What would make you put a promising parcel on hold?', 'Choose a reason to pause.',
      'Before trying different prices, write down one unanswered feasibility question. It might be driveway access or septic suitability. Name who can verify it and keep the layout at concept stage until you have an answer.'),
  ],
  '247-morning-brief': [
    idea('drive', commute, 'A road closure shows up in the neighborhood chat. Does it affect your drive?', 'Which way are you headed?',
      'Say you’re headed from Roswell to Alpharetta. Open the original notice and find the two cross streets, the direction of travel and the hours. Now check the trip home. A stretch you miss on the way out might be right on your return route.'),
    idea('agenda', records, 'Did the council vote on that item or just put it on the agenda?', 'Find the vote.',
      'Use the item number to find it in the meeting minutes or decision record. Look for the action taken. If all you have is the agenda, leave the outcome open.'),
    idea('pickup', calendar, 'Which early pickup time belongs on the family calendar?', 'Check the campus line.',
      'For a Forsyth County pickup, open the school notice and match the date, campus and grade. Put the school name beside the time on your calendar so whoever handles pickup can spot the right entry.'),
    idea('forecast', commute, 'Is that low temperature for the morning ahead or the night after it?', 'Look for the overnight label.',
      'Open the local forecast and read the day and night headings together. If you’re planning an early start, find the hourly entry closest to the time you’ll be outside.'),
    idea('team', sports, 'Two teams from the same school play on the same day. Which game is yours?', 'Read past the school name.',
      'Check the sport, division and opponent on the school schedule. Then read the venue line. Put the field or gym name beside the start time before heading out.'),
    idea('date', records, 'How old is the information in a newly posted county report?', 'Find the dates it covers.',
      'Look at the period printed above the figures. Compare it with the posting date. A report can be new to your feed and still describe a much earlier month.'),
    idea('venue', commute, 'What’s the quickest check before driving across town for an event?', 'Go back to the organizer.',
      'Open the organizer’s original event page. Match the date and street address, then look for a venue change or cancellation. Save that link with your plans so it’s easy to check again.'),
    idea('road', calendar, 'How do you put a multi-day closure on your calendar?', 'Mark both ends of the closure.',
      'Make one entry for the start and another for the expected reopening. Attach the original notice to both. If no reopening time is given, set a reminder to check back.'),
    idea('school', calendar, 'Is a day off on the district calendar also a day off for your activity?', 'Check the second calendar.',
      'Start with the district date, then open the team or club schedule for that same day. If practice is still listed, confirm with the organizer before changing the carpool.'),
    idea('filing', records, 'Is that a new zoning request or an update to one you’ve seen?', 'Compare the case numbers.',
      'Find the case number on each public record. Compare the original filing date with the latest activity date and read what changed before counting another request.'),
    idea('score', sports, 'The game is over and the score is blank. What goes in the group chat?', 'Wait for the final.',
      'Check the team or school results page for the opponent and actual game date. A blank score leaves the result open. Share the final once you can point to it.'),
    idea('flyer', calendar, 'A flyer says Saturday. Which Saturday?', 'Give Saturday a date.',
      'Look up the event on the host’s calendar. Check the month, day and year, especially if the event repeats. Add the full date when you pass the invitation along.'),
    idea('list', records, 'What does an empty week on a public list tell you?', 'Look for the last update.',
      'Check the newest record date and the period covered. If the week you want is missing, mark it for another look. It’s too early to call the count zero.'),
    idea('meeting', records, 'How can I find the item I care about in a long meeting packet?', 'Start with one search term.',
      'Search the official agenda for a street name or project title. Note the item number and use it to find the supporting pages. Keep the meeting date with your notes.'),
    idea('nonprofit', nonprofit, 'Which year are you looking at in a local nonprofit report?', 'Match the fiscal year.',
      'Check the organization’s full name and the dates on the original return. When comparing two years, make sure both cover the same length of time.'),
    idea('carpool', calendar, 'What makes a carpool message easy to use in a hurry?', 'Put the essentials on one line.',
      'Start with the day, pickup time and meeting spot. Add the schedule link underneath. Keep names and pickup details in your private group.'),
    idea('away', sports, 'Where is the away game actually being played?', 'Find the field before you leave.',
      'Look for a venue link on the host school’s schedule. Compare the field address with the main campus address. Use the confirmed game location for directions.'),
    idea('weather', commute, 'Which forecast belongs with a day trip?', 'Check the destination, too.',
      'Going from Chattanooga to Soddy-Daisy? Look up the town where you’ll spend the afternoon. Match the forecast to the hours you’ll be there and check the latest update before leaving home.'),
    idea('permit', records, 'Did a permit show up this week or get issued this week?', 'Read the issue date.',
      'Open the individual record and look for its issue date and status. Compare those with the map’s last update before including it in a weekly count.'),
    idea('doors', calendar, 'Does the time on the event listing mean doors open or the program starts?', 'Look for both times.',
      'Read the host’s event details for separate arrival and start times. If you’re meeting someone there, agree on which one you mean and pick an entrance.'),
    idea('share', commute, 'What should travel with a local update when you send it to a neighbor?', 'Keep the original link handy.',
      'Include the location, the day it applies and the next step. Send the original notice too. That way your neighbor can check for changes even after your message is a few days old.'),
  ],
  'sweetwater-technology': [
    idea('missing', tools, 'Can your AI assistant spot what’s missing from meeting notes?', 'Leave one deadline blank.',
      'Try a quick test with fictional notes. Give one task an owner and a due date. Give another just an owner. Ask for a checklist with missing details flagged. Look at that second deadline first. If a date appeared out of thin air, you just found the part to check by hand.'),
    idea('repeat', handoff, 'Where does your team type the same thing twice?', 'Follow one detail.',
      'Pick one field, like a job address. Draw its route from inquiry to estimate to calendar. Put a dot anywhere someone retypes it. Which dot would you most like to erase?'),
    idea('mobile', website, 'Could a first-time visitor find your service area with one thumb?', 'Try the one-thumb test.',
      'Hand a colleague your phone with your homepage open. Ask whether you serve their town and stay quiet while they look. Note where they tap first and which words they scan for.'),
    idea('inbox', tools, 'Which email deserves its own filter?', 'Start with a harmless message.',
      'Pick a routine notification you recognize by its subject. Try a rule that only adds a label. Review what it caught for a few days before letting it move anything out of sight.'),
    idea('pricing', handoff, 'Where should a person step into an automated estimate?', 'Mark the approval step.',
      'Sketch the path from a request to a finished estimate. Circle who decides the price and who can release it. Try a sample with a missing quantity. Where does it stop for review?'),
    idea('paper', build, 'Would a custom app make a busy morning easier?', 'Sketch the busiest screen.',
      'Draw a single screen on paper with just the next job and the actions a teammate needs. Give them a pretend schedule change. What did they reach for that you left off?'),
    idea('reply', tools, 'What’s worth checking before using an AI-drafted reply?', 'Circle every promise.',
      'Take a practice reply and underline each date, amount and commitment. Match every one to the original instructions. Rewrite anything you couldn’t point to in the source.'),
    idea('quote', website, 'What happens after someone taps Request a Quote on your website?', 'Follow one quote request.',
      'Try it on your own phone with a clearly labeled test inquiry. Watch for the confirmation, then follow the message to the person who would reply. Ask them where they’d look to see if a teammate already answered.'),
    idea('orphan', handoff, 'What happens to an inquiry when the usual person is out?', 'Try the day-off test.',
      'Walk through a pretend request with the backup person. Can they see what came in, what has already happened and who owns the next call? Write down the first missing piece.'),
    idea('screen', build, 'What should customers see first in a portal?', 'Start with a phone call.',
      'Think of a question people keep calling to ask. Sketch what they would need to see to answer it themselves. Ask a teammate to find that answer in your sketch without a tour.'),
    idea('alert', tools, 'Why does a reminder keep getting dismissed?', 'Give the reminder a job.',
      'Pick one calendar alert you swipe away. Replace the vague title with the next action and set it for a time when you can do the work. Check what happens the next time it appears.'),
    idea('answer', website, 'Can someone tell what to send you before they open the form?', 'Prepare the visitor.',
      'Read your contact page from a new visitor’s point of view. If a photo or measurement would help, explain that beside the button. Keep optional details clearly marked.'),
    idea('trial', build, 'How do you compare two tools without sitting through two long demos?', 'Bring the same test job.',
      'Create a fictional job with a last-minute change. Run it through each tool from start to finish. Count how often someone has to leave the tool to finish the work.'),
    idea('draft', tools, 'Can you tell which line in a summary came from which note?', 'Ask for the original line.',
      'Number a few fictional meeting notes. Ask your AI tool to put the matching line number beside each summary point. Read the cited lines yourself. Does each one support what the summary claims?'),
    idea('handover', handoff, 'Does ready mean the same thing to sales and scheduling?', 'Define ready together.',
      'Ask each team to list what has to be true before a job can go on the calendar. Compare the lists. Turn the first disagreement into a clear check both teams can use.'),
    idea('location', website, 'Do your business hours agree everywhere a visitor might look?', 'Check three places.',
      'Open your home page, contact page and public map listing side by side. Compare the hours and any appointment requirements. Decide who will update all three the next time something changes.'),
    idea('exceptions', handoff, 'What should an automation do when two inquiries look alike?', 'Check before combining requests.',
      'Try two fictional requests for the same address with different work descriptions. Identify what a person would need to compare before combining them. Put that review step in your plan.'),
    idea('starter', build, 'How small can the first version of a new system be?', 'Finish one task end to end.',
      'Choose one person and one task they need to finish. Draw the first input, the decision and the visible result. Set aside every feature that can wait until someone has tried that path.'),
    idea('checklist', tools, 'Could a new teammate follow your end-of-day checklist?', 'Try it without the author.',
      'Give a teammate the list and a sample workday. Ask them to underline any step that needs an explanation. Replace the first vague instruction with what they should see when it’s done.'),
    idea('button', website, 'Does your main button tell people what happens next?', 'Read the button out loud.',
      'Cover the rest of the page and read just the button. Would a visitor expect a booking, a price or a request for a call? Compare that expectation with the next screen.'),
    idea('review', build, 'What should you bring to a conversation about improving a system?', 'Show where work gets stuck.',
      'Bring a blank form, a made-up example and a sketch of the steps you take today. Mark the exact spot where work waits. What would you like the next person to be able to do there?'),
  ],
  pera: [
    idea('afterward', photo, 'What happened right after this picture was taken?', 'A minute after the photo.',
      'Set a family photo on the table and try that one question. Give the person holding it time to look. Maybe they remember who ran back for a coat or who had to wash all those dishes. Let them take you past the edge of the picture.'),
    idea('sound', voice, 'What sound told you someone was finally home?', 'A key, a whistle, a gate.',
      'Try this over a quiet cup of coffee. If the storyteller feels like making the sound, let them. Then ask what usually happened next. The way they tell it is part of the memory.'),
    idea('table', table, 'Where would you put a storytelling companion at your kitchen table?', 'Make room for a photograph.',
      'As we think about Pera’s tabletop design, try a little experiment. Sit where you’d usually tell a story and hold up a photo comfortably. Where could a device sit without getting between you and the person across from you?'),
    idea('recipe', photo, 'Whose handwriting is on that recipe card?', 'Read the margin, too.',
      'Pull out a well-used recipe and look for a crossed-out amount or a note in the corner. Ask who made the change and how the family decided that version was the keeper.'),
    idea('permission', choice, 'How do you ask to save a family story?', 'Ask before you record.',
      'Tell the storyteller what you’d love to remember and ask whether they’d like it recorded. Give them room to say no. You can always put the recorder aside and enjoy the visit.'),
    idea('route', voice, 'Could you walk me home from your old school?', 'Take the long way home.',
      'You can take this walk from a chair. Ask what was at the first corner and where friends peeled off along the way. Let the storyteller choose which turn to take next.'),
    idea('behind', photo, 'Who was usually behind the camera?', 'Remember the photographer.',
      'Look through a few prints from different years. Is someone missing from nearly every group picture? Ask how they got everyone together and what they did to make people laugh.'),
    idea('pause', voice, 'What do you do when a family story goes quiet?', 'Let the pause stay.',
      'Wait a little before offering another question. If the storyteller looks ready to move on, ask whether they’d like a break. A story can be finished another day.'),
    idea('light', table, 'How would you want to know a recording had started?', 'A signal you can see.',
      'We’re exploring a recording light for Pera. Picture your usual chair in afternoon sun, then after dinner. Where would that light feel easy to notice in both settings?'),
    idea('audience', choice, 'Who should hear the story you just saved?', 'Let the storyteller choose.',
      'Listen together first, if that feels right. Ask who they’d like to hear it and whether any part should stay private. A story meant for one grandchild can stay between two people.'),
    idea('coat', photo, 'What did you keep in the pockets of that coat?', 'A pocket full of clues.',
      'Choose an old picture with a familiar jacket, apron or work shirt. Ask what went into the pockets each morning and what came home in them at night.'),
    idea('saying', voice, 'What words did someone in your family say in a way only they could?', 'Say it the way they did.',
      'Invite a relative to tell you when they used to hear that expression. Listen for the rhythm of it. What was happening in the room when everyone knew it was coming?'),
    idea('chair', table, 'Where do the best stories happen in your family?', 'Find the storytelling chair.',
      'Think about the last time a visit stretched longer than anyone expected. Where was everyone sitting? As we plan Pera’s place in a room, we’re curious what makes a spot comfortable enough to linger.'),
    idea('caption', photo, 'What would you write on the back of this family picture?', 'Save a detail beyond the date.',
      'Try writing a caption on a separate slip of paper. Add what someone remembers about the day, then read it back to them. Which detail would they want a younger relative to notice?'),
    idea('firstjob', voice, 'What did the first hour of your first job look like?', 'Walk me through the first hour.',
      'Start at the door. Who showed you where to go? What did they put in your hands? Pick one of those questions and let the teller take it from there.'),
    idea('versions', choice, 'What if two relatives remember the same day differently?', 'Keep room for both tellings.',
      'Invite each person to describe where they were standing and what they saw. If they want to save their memories, let each choose their own words and title.'),
    idea('ordinary', photo, 'What’s in the background of your favorite family photo?', 'Look behind the smiling faces.',
      'Find one ordinary thing at the edge of the picture. Maybe it’s a radio, a clothesline or a half-painted fence. Ask who used it most and what an ordinary day there felt like.'),
    idea('control', table, 'What would make a tabletop recorder feel easy to stop?', 'The storyteller sets the pace.',
      'Imagine a neighbor steps into the room halfway through a memory. Would you rather say a word or reach for a button? That’s a design question worth asking as Pera takes shape.'),
    idea('sunday', voice, 'Who got the first taste in your family kitchen?', 'A spoonful before supper.',
      'Ask someone to take you back to the stove. What was cooking, and how did the cook know it was ready? Leave a little time for the part about who always tried to sneak a taste.'),
    idea('review', choice, 'How do you know when a recorded memory feels finished?', 'Give it one more listen.',
      'Offer the storyteller a chance to listen privately. They might want to add a forgotten name, leave something out or keep the whole thing to themselves. Let them decide what happens next.'),
    idea('keepsake', photo, 'Which ordinary object would you want a grandchild to recognize?', 'Tell the story of one object.',
      'Bring it to the table or find a picture of it. Start with how it came into your hands. Finish with the reason you kept it through all the times you could have let it go.'),
  ],
};
