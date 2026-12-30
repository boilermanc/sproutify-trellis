import type { CardConcept, CardPalette } from '../../types.ts';
import { getBrandCardStyle } from '../brandCardStyles.ts';
import { getBrandCreativeDirection } from '../brandCreativeDirections.ts';
import { BRANDS, BRAND_NAMES, CHANNELS, type Brand, type Channel, type Creative } from './types.ts';

// Frozen evidence from local public-facing source at the indicated commits.
// It supports UI instructions only. Stock, availability, prices, outcomes,
// product-specific growing advice and third-party quotations are out of scope.
type Evidence = Creative['source'];
type Idea = [
  id: string, source: Evidence, question: string, answer: string,
  headline: string, instagram: string,
];

const product = 'atlurbanfarms@6bbd3f3/components/ProductDetailModal.tsx';
const shop = 'atlurbanfarms@6bbd3f3/components/ShopPage.tsx';
const collection = 'crowe_collection@75339e6/src/pages/Landing.tsx';
const tour = 'crowe_collection@75339e6/src/components/FeatureTour.tsx';
const devotion = 'lets_rejoice_website@f811bd6/src/pages/LandingPage.tsx';

function source(title: string, path: string, evidence: string): Evidence {
  return { title, path, evidence };
}

const care = source('Seedling care', product + ':466-518', 'Growing instructions, days to maturity, sun and water appear when supplied for that variety.');
const harvest = source('Harvest planning', product + ':524-595', 'Optional growing information includes yield, harvest type, season and indoor or outdoor location.');
const shopping = source('In the shop', shop + ':499-515', 'Search matches product names and the stock toggle filters the results.');
const favorites = source('Garden shortlist', shop + ':990-1049', 'My Favorites lists hearted products. Signing in allows access across devices.');
const share = source('Garden teamwork', product + ':226-252', 'Share uses a product-specific link, with clipboard fallback on supported browsers.');
const faq = source('Farm questions', 'atlurbanfarms@6bbd3f3/components/FAQPage.tsx:152-164', 'FAQ search checks questions and answer text within the selected category.');

const shelf = source('On the shelf', collection + ':1120-1125', 'The collection feature list includes search, sorting, personal notes and tags.');
const spin = source('Listening notes', collection + ':1121-1125', 'The landing page lists spins, play history and personal notes.');
const want = source('The wantlist', tour + ':355-362', 'The product tour describes a wantlist and marking a find as owned.');
const crate = source('Crate digging', tour + ':337-340', 'The collection tour lists genre, decade, condition and format filters.');
const importList = source('Discogs import', collection + ':1125', 'Rekkrd lists Discogs collection import. Current sync state is unknown.');
const gear = source('Signal chain', tour + ':384-392', 'The Stakkd tour describes documenting a gear collection and its signal chain.');

const feeling = source('How you feel', devotion + ':201,237,348-372', 'The introduction starts a devotion with a feeling chosen by the reader. Joyful is one of the options.');
const study = source('Bible study', devotion + ':392-396', 'The study walkthrough includes scripture, context and reflection.');
const prayer = source('Prayer', devotion + ':392-396', 'The walkthrough pairs reflection with prayer points.');
const notes = source('Study notes', devotion + ':392-396', 'The displayed study sequence ends with Carry it and Your notes.');
const revisit = source('Looking back', devotion + ':458-459', 'The landing page describes devotions filed by the feeling that began them.');

// Each row answers one question. The card and caption are written as a pair,
// so the Instagram text can add a next step instead of echoing the graphic.
const ideas: Record<Brand, Idea[]> = {
  atlurbanfarms: [
    ['patio', care, 'Which end of my patio gets enough sun for seedlings?',
      'Pick a clear day. For each end of the patio, write down when direct sun arrives and when it leaves. Add up the hours for each spot, then compare them with the Sun guidance on the seedling listing, if available. Which corner surprised you?',
      'Map the light first.', 'Sketch your patio. Mark the start and end of each stretch of direct sun. Add up the hours in each spot before you match a seedling to it.'],
    ['harvest', harvest, 'How do I pick greens for a few leaves at a time?',
      'Check Harvest Type in the seedling details. If you see Cut & Come Again, look up the picking directions for that variety. For a single harvest, look for Full Head. How do you like to pick yours?',
      'A few leaves or a full head?', 'Planning salad for one? Look for Cut & Come Again under Harvest Type, then check the variety’s directions before your first snip.'],
    ['labels', care, 'What belongs on a seedling label besides the name?',
      'Add the date it went in and one care detail you tend to forget. If the listing gives watering guidance, copy that onto the back. What do you wish last season’s labels had told you?',
      'Use the back of the label.', 'Front side, variety and planting date. Flip it over for one reminder from the growing instructions. Save this for planting day.'],
    ['search', shopping, 'Why can’t I find a seedling I saw in the shop?',
      'Try just one word from the variety name. If Show in-stock only is checked, switch it off while you search. Finding the listing and checking its current availability are separate steps.',
      'Try one word.', 'Forgot the full name? Search the shop for the part you remember. Clear the stock filter to widen the search, then check availability.'],
    ['travel', care, 'How can I plan a harvest around a week away?',
      'Find Days to Maturity if the variety lists it. Confirm when that count starts and pencil in a rough window. If it overlaps your trip, line up a garden helper before you go.',
      'Put harvest on the calendar.', 'Draw a soft circle around the estimated harvest week. Out of town then? Pick a garden buddy and share your notes.'],
    ['family', favorites, 'How do we narrow a family wish list to one small bed?',
      'Sign in and tap the heart on each contender. Open My Favorites together and let everyone pick one plant they will actually eat. Which one would your family fight for?',
      'Give everyone one pick.', 'Make a family shortlist in My Favorites. Ask each person to choose a seedling and name a meal they would make with it.'],
    ['indoor', harvest, 'Which seedlings should I consider for an indoor setup?',
      'Start with Growing Location where it appears. Shortlist indoor options, then compare their individual requirements with your setup. Ask about any missing details before you commit space.',
      'Growing indoors?', 'Look for Indoor or Indoor & Outdoor in the variety details. Keep a note of anything your setup still needs before planting.'],
    ['watering', care, 'Can my patio pots share one watering routine?',
      'Write down each variety’s Water guidance if listed. Group similar needs on paper and check each pot when you visit. Which container tends to need its own plan?',
      'Give every pot a note.', 'One row per pot. Record the variety, its water guidance and what you noticed today. Compare the notes on your next round.'],
    ['partner', share, 'How can two people avoid buying the same seedling?',
      'Use Share on the variety you picked and put the product link in your garden chat. Add the intended quantity and who is picking it up. Who handles the shopping in your garden?',
      'One link per variety.', 'Share the exact seedling page with your garden partner. Add how many you need and who will order them.'],
    ['season', harvest, 'How do I plan a second planting in the same bed?',
      'Draw a line for when you expect the first crop to finish. Check the next variety’s Growing Season if shown, then confirm local timing before filling the gap.',
      'What comes after this crop?', 'Sketch a second round for your bed. Compare the open weeks with the listed growing season and check local planting dates.'],
    ['lunch', shopping, 'Where do I start with a lunchbox garden?',
      'Make a list of what actually came home eaten this week. Search the shop by one ingredient at a time and note an alternative if your first choice is unavailable.',
      'Start with the lunchbox.', 'Pick one lunch your household loves. Search for a seedling by ingredient, then plan where that plant would fit.'],
    ['help', faq, 'What is the quickest way to check a delivery question?',
      'Search the farm FAQ for a specific word like pickup. It checks answers too. If a category is selected, clear it before trying another term.',
      'A shipping question?', 'Search the farm FAQ for the one word that matters, such as pickup. The answer can match even when the question uses different wording.'],
    ['yield', harvest, 'How many plants should I try for a first harvest?',
      'Choose one meal and write down how much it uses. When Yield per Plant is listed, use it as a rough starting point. Record what you actually pick so next season’s plan is yours.',
      'Plan around one meal.', 'Write down how much you need for dinner. Compare the listed yield if available, then weigh your own harvest for next time.'],
    ['handoff', care, 'What should I leave for a neighbor watering my garden?',
      'Number the pots and match each number to a care note. Add the variety’s growing instructions when available and mention what you checked most recently.',
      'Make a garden handoff sheet.', 'A little masking tape can turn a row of pots into a numbered checklist. Leave one care note beside each number.'],
    ['repeat', favorites, 'How can I remember which variety to grow again?',
      'After dinner, ask which plant earned a repeat. Heart that exact variety in the shop and write down why it worked for you. What would you keep even with half the space?',
      'Which plant earned its space?', 'Open My Favorites after harvest. Add the variety you would grow again and jot down the dish that decided it.'],
    ['bench', share, 'How do we keep a school garden planting day organized?',
      'Give each team one variety. Share its product link with the adult lead and put the same name on the tray and the bed map. How does your group keep labels straight?',
      'Match the tray to the bed.', 'Give each planting team a variety name, a shared link and a marked spot on the map. Check all three before planting.'],
    ['trial', care, 'How can I compare two varieties without losing track?',
      'Label the pots A and B and write down each variety’s growing directions. Photograph both on planting day and again from the same spot each week. What difference are you hoping to see?',
      'Same spot. Weekly photo.', 'Give two seedlings separate labels. Photograph them side by side each week with the date in view and note any care differences.'],
    ['swap', shopping, 'What if my first-choice seedling is sold out?',
      'Write down what you wanted it for, then try the broader crop name with Show in-stock only checked. Compare the alternatives against that original use before you choose.',
      'Keep a second choice.', 'Try the crop name without the variety. Switch on Show in-stock only and check whether another option suits the same meal.'],
    ['allotment', harvest, 'Which crop should get the last spot in a shared bed?',
      'Ask the group when that spot needs to open up again. Compare the harvest types listed for your finalists and decide whether a single harvest or repeated picking fits the agreement.',
      'Who gets the last spot?', 'Check when the next gardener takes over. Choose a harvest style that works with the handoff and mark the date on your plot map.'],
    ['carecard', care, 'What should I check before giving a seedling as a gift?',
      'Ask where the pot will live. Compare that spot with the listed Sun requirements and tuck the variety’s care directions into a little card. Who taught you to grow something?',
      'Give the care notes, too.', 'Ask about the windowsill or porch first. Match the light, then send your seedling along with a handwritten care card.'],
    ['shopping', shopping, 'How do I keep a seedling order within my space?',
      'Count empty planting spots before opening the shop. Give each one a name on your list and check that the variety will fit when grown. Leave any uncertain spot open for later.',
      'Count the open spots.', 'Draw one box for each available space. Write in your seedling choices as you browse and double-check mature size before ordering.'],
  ],
  rekkrd: [
    ['loan', shelf, 'How do I remember which records are out on loan?',
      'Give the record a loan tag in Rekkrd. Put the date and a return reminder in the notes. Remove the tag when the sleeve is back in its spot.',
      'Leave a trail for loaners.', 'Tag the record before it leaves the shelf. Add a return date in your notes. Clear the tag after the handoff.'],
    ['duplicate', shelf, 'Do I already own this pressing?',
      'At the bin, search your Rekkrd collection by title. Compare the catalog number on the sleeve with your own notes. Same cover, different number? Take a closer look before you buy.',
      'Same cover. Same pressing?', 'Pull up the title while you’re still at the bin. Compare the catalog number with your notes, then check the label for differences.'],
    ['weeknight', spin, 'What should I play when I keep reaching for the same stack?',
      'Look back through your play history. Find the record you last played on a quiet weeknight. Pull the sleeve sitting beside it on the shelf.',
      'Play the one next door.', 'Find a familiar spin in your history. Go to that spot on the shelf and pull the record immediately to its left. Give it a side.'],
    ['wantlist', want, 'What makes the cut for a record fair wantlist?',
      'Choose a long search, a replacement copy and a wildcard. Put those titles on your Rekkrd wantlist and keep room for the find you never planned.',
      'Leave room for a wildcard.', 'Before the fair, pick a missing title, a worn copy to replace and one curiosity. Which bin will you check first?'],
    ['gear', gear, 'How do I remember the setup I liked before a gear swap?',
      'Trace the path from turntable to speakers. Document each stop in Stakkd and keep a dated sketch of the connections before you change a piece.',
      'Trace the signal path.', 'Start at the turntable. Name each piece between the stylus and the speakers. Keep that order alongside your Stakkd gear list.'],
    ['import', importList, 'Do I need to type my Discogs collection all over again?',
      'Rekkrd offers a Discogs collection import. Before adding records by hand, compare a few imported titles with their sleeves and flag any differences for a second look.',
      'Already on Discogs?', 'Start with the collection import. Pull a familiar sleeve and compare its details with the imported entry before adding another copy.'],
    ['decade', crate, 'How can I hear a different side of a favorite decade?',
      'Filter your collection by decade. Pick a genre you usually skip and take the first sleeve that catches your eye. What did you forget you owned?',
      'A decade off the usual path.', 'Choose a decade in Rekkrd. Find the record in it you would least expect to play tonight. Start there.'],
    ['move', shelf, 'Where did I pack the one record I want on moving day?',
      'Number the boxes. Add a matching tag to the records you pack first. Mark the box you want to open before the furniture is in place.',
      'Give the first spin a box.', 'Pick the record for the first night in your new place. Match its collection tag to a box number before you reach for the tape.'],
    ['flip', spin, 'What was on the flip side of that record we played last weekend?',
      'Find the album in your play history and turn over the jacket. Start with side B this time. Leave a note about the track that changes the mood.',
      'Start with side B.', 'Revisit a recent spin. Turn the record over first and write down the moment that made you stop what you were doing.'],
    ['found', want, 'What do I do with a wantlist title once I find it?',
      'Check the edition against the copy you were after. If it matches, mark it as owned in Rekkrd. If this was a different pressing, keep the original hunt in view.',
      'Found the right copy?', 'One last check at the counter. Compare the edition with your wantlist entry before marking it owned.'],
    ['inherit', shelf, 'Where do I start with an inherited crate of records?',
      'Leave the order intact for one pass. Write down the first few titles and anything you remember about who played them. Keep those stories in the collection notes.',
      'Keep the crate in order.', 'Before sorting, pick a familiar sleeve. Add one memory to its notes. Which record always came out after dinner?'],
    ['format', crate, 'How do I put together a singles night from my own shelves?',
      'Use the format filter to narrow your collection. Pull an opener, a change of pace and a closer. Ask someone else to pick the first flip side.',
      'A night for singles.', 'Filter by format and lay out three sleeves. One to start, one to turn the room around, one to close.'],
    ['wear', shelf, 'How do I keep track of a skip without replaying the whole side?',
      'In the record’s notes, write down the side, track and rough point where you heard it. On the next play, check that spot and note whether it happened again.',
      'Where did it skip?', 'Side, track, moment. Leave yourself a precise listening note so you can check the same passage next time.'],
    ['guest', spin, 'Which record did our guest ask about at dinner?',
      'Work back through that evening’s spins in your play history. Pull two likely sleeves and check the running order on the backs. Which one was on when the plates were cleared?',
      'What played over dinner?', 'Check the evening’s logged spins. Lay the likely sleeves side by side and follow the track order back to dessert.'],
    ['copies', shelf, 'How do I tell my two copies apart at a glance?',
      'Give each copy its own short note. Start with something you can spot without pulling the disc out, like a cut corner or a faded spine.',
      'Find the faded spine.', 'Two copies on the shelf? Note a jacket detail for each one. Future you will know which one to pull.'],
    ['rack', gear, 'What should go in a gear inventory before a move?',
      'Work down the rack one shelf at a time. Match each piece to your Stakkd catalog and keep a separate checklist of the cables and remotes packed with it.',
      'What’s missing from the rack?', 'Check the Stakkd list against the rack before packing. Pair each remote with its component and label the bag.'],
    ['blind', crate, 'How do I pick a record for a friend with different taste?',
      'Ask for a genre and a decade. Filter your collection, lay out a few candidates and let your guest choose by the spine alone.',
      'Let a guest pick the spine.', 'A genre from them, a decade from you. Narrow the shelf in Rekkrd and let the spines decide the rest.'],
    ['stories', shelf, 'What is worth saving about an ordinary record shop find?',
      'Add the shop, the date and the reason you reached for that sleeve to the album notes. Which detail would bring the whole afternoon back?',
      'Keep the shop with the sleeve.', 'When you file the record, add a line about where it came from. Include the odd detail you might forget by next week.'],
    ['audit', importList, 'How can I check a large import without losing my place?',
      'Take one shelf at a time. Compare the physical records with the imported entries. Write down the last spine you checked before you walk away.',
      'One shelf per pass.', 'After a Discogs import, work from left to right. Leave a paper divider at the last title you checked.'],
    ['mood', spin, 'What belongs in a late Sunday stack?',
      'Look through your recent spins and pick a record with a quiet ending. Set the next sleeve beside it before the first side starts. What would you follow it with?',
      'Choose the ending first.', 'Find a recent spin with a closer you love. Choose the next opener by how it might sound after the last note.'],
    ['repair', crate, 'Which records should I inspect before the next swap?',
      'Start with the condition filter. Pull the copies you have questions about and check the sleeve and disc separately before describing either one.',
      'Sleeve first. Disc second.', 'Set aside a few swap candidates by condition. Recheck both jacket and vinyl in good light before you describe the copy.'],
  ],
  rejoice: [
    ['joy', feeling, 'Can I begin a devotion with good news?',
      'You can start with the moment you almost called a friend to tell them about. Choose Joyful in Rejoice and read the passage with that small celebration in mind.',
      'Bring the good news, too.', 'What made you reach for the phone to tell someone? Begin with Joyful and let that moment sit beside today’s reading.'],
    ['return', notes, 'How do I pick up Bible study after missing a week?',
      'You can begin with one passage today. Leave yourself a question in Your notes, even if you only have a minute. What would you like to come back to tomorrow?',
      'Leave a question for tomorrow.', 'A place to begin again. Read one passage and finish this thought in Your notes. “I’m still curious about…”'],
    ['context', study, 'What if a verse feels hard to understand on its own?',
      'It’s okay to stay curious. Try the context section in Rejoice and look for who is speaking and who is listening. What changes when you picture both people?',
      'Who is listening?', 'Before deciding what a line means for you, look at the context. Who first heard these words? What might they have been wondering?'],
    ['thankyou', prayer, 'How can I turn an ordinary thank-you into a prayer?',
      'Think back to a small kindness, maybe someone keeping a seat for you. In the prayer part of your study, name what they did and what it meant to you.',
      'Who saved you a seat?', 'Pause at the prayer prompt. Picture one small kindness in detail and put your gratitude into a sentence of your own.'],
    ['decision', notes, 'What can I take from a reading into a hard decision?',
      'You might use Carry it to choose one small action, like asking someone a question before deciding. What information would you like to have by this time tomorrow?',
      'One question before deciding.', 'At Carry it, name the conversation you still need. Write the first question you would like to ask.'],
    ['mix', feeling, 'How do I begin when I feel grateful and weary at once?',
      'Both can be true. Choose the feeling that needs a little more room in Rejoice today. You can still carry the other one into your reflection.',
      'Grateful and weary?', 'Choose one feeling to begin the study. Leave space for the second one when you reflect. You can bring both to the same page.'],
    ['memory', revisit, 'How can I remember what gave me hope last month?',
      'If you began a devotion with Hopeful, revisit it under that feeling. Read it slowly and notice which part you would like to carry into this week.',
      'What did hope look like then?', 'Return to a past devotion filed under Hopeful. Pick one detail you want to remember about that day.'],
    ['waiting', prayer, 'What can I pray while waiting for an answer?',
      'You can leave the outcome open. At the prayer prompt, name what you are waiting for and ask for what you need to get through this particular afternoon.',
      'A prayer for the waiting.', 'If the answer is still a long way off, try a shorter horizon. What would you like to ask for between now and dinner?'],
    ['table', study, 'How do I start a conversation about scripture at dinner?',
      'If everyone feels comfortable, read a short passage together. Borrow the reflection step from Rejoice and invite each person to name one detail they noticed. Passing is fine.',
      'What caught your attention?', 'A question for the table after a shared reading. Which detail would you like to hear again? Leave room for different answers.'],
    ['commute', notes, 'How can a morning reading come with me to work?',
      'Before you leave, choose one meeting or task. In Carry it, think of one way you might approach that moment differently. A small reminder on your desk can hold the thought.',
      'Take one thought to work.', 'Choose one ordinary moment on today’s calendar. What would it look like to practice what you read in that moment?'],
    ['anger', feeling, 'Can I come to scripture while I’m still angry?',
      'You can begin where you are. Rejoice includes Angry as a starting feeling. Read slowly and notice one question you would like to sit with before responding.',
      'Still angry? Start there.', 'You can choose Angry and leave the conversation unfinished for a while. What question deserves time before your reply?'],
    ['then', revisit, 'What if the same passage feels different this time?',
      'Find your earlier devotion under the feeling that began it. Think about what was happening then and what is happening now. Which part catches your attention today?',
      'The same words, a new day.', 'Revisit a familiar devotion. Try two short lines on paper, one about what you noticed then and one about what you notice now.'],
    ['begin', study, 'Where can I begin when a whole chapter feels like too much?',
      'Try just the main scripture in one Rejoice study. Read it twice if you like and choose a single word to wonder about. You can stop there today.',
      'One word to wonder about.', 'Read the main passage at your own pace. Which word would you circle? That can be the whole reflection today.'],
    ['friend', prayer, 'How can I pray for a friend who hasn’t shared the details?',
      'You can respect the parts of the story you don’t know. At the prayer prompt, think about one kind of support you could offer without asking for an explanation.',
      'Some details can stay private.', 'A quiet prompt for prayer. What care could you offer a friend today without needing the whole story?'],
    ['listening', notes, 'What would patience look like in my next conversation?',
      'If patience stood out in your reading, try using Carry it to choose a listening habit. Maybe you let the other person finish and ask one question before offering advice.',
      'Make room for the last word.', 'Try one listening practice today. Let the other person finish, take a breath and ask what you might have missed.'],
    ['calm', feeling, 'What if today feels quiet and ordinary?',
      'There is room for that in a devotion. If Peaceful fits, start there in Rejoice. Think about the most ordinary part of the day you would be glad to repeat.',
      'An ordinary day counts.', 'If Peaceful fits this morning, choose it. What familiar sound or small routine would you like to remember from today?'],
    ['questions', study, 'What do I do with a question my study didn’t answer?',
      'It can stay open. Read the context section and separate what the passage says from what you are wondering. Which part would you like to explore with someone you trust?',
      'An open question is welcome.', 'Try two columns after reading the context. In one, what you can see in the passage. In the other, what you’d like to ask.'],
    ['week', revisit, 'How can I look back on a week without keeping score?',
      'Pick one feeling you remember from the week. Revisit a devotion under that feeling and remember where you were when you read it. Which small moment would you like to keep?',
      'Remember a moment.', 'Browse an earlier devotion by feeling. Picture where you sat, who was nearby and what was on your mind. Choose one memory to keep.'],
    ['news', prayer, 'How can I celebrate a friend’s good news in prayer?',
      'If you like, pause at Pray and picture the work that led up to your friend’s news. Name one effort you noticed and one joy you hope they get to savor.',
      'Celebrate the work behind it.', 'Bring a friend’s good news to your prayer today. Think about one step along the way that few people got to see.'],
    ['notes', notes, 'What can go in my notes if writing a paragraph feels hard?',
      'A few words can be enough. Try a date, a feeling and a question in Your notes. What would you want to remember if you found that little entry next year?',
      'A date. A feeling. A question.', 'Try a tiny entry in Your notes. Put today’s date beside one feeling and add a question you want to remember.'],
    ['unclear', feeling, 'Where can I start when I don’t know how I feel?',
      'You can choose Uncertain in Rejoice if that feels closest. As you read, notice whether a person, a place or a question comes to mind first.',
      'Uncertain is a place to begin.', 'If a clear feeling hasn’t surfaced, try Uncertain. Read the passage and see which image stays with you.'],
  ],
};

const garden: CardPalette = { bg1: '#e7f5d5', bg2: '#c0dfaa', text: '#113d2b', muted: '#235340', accent: '#794508' };
const cream: CardPalette = { bg1: '#fff4dc', bg2: '#f4dcd9', text: '#472a3d', muted: '#6b4158', accent: '#8d4530' };
const violet: CardPalette = { bg1: '#fcf7fc', bg2: '#e6dbf9', text: '#382b50', muted: '#604975', accent: '#724a3a' };

// Use the same brand directions as Card Studio. Offline previews use local
// typefaces in place of the hosted serif, mono and sans-serif fonts.
function createCard(brand: Brand, id: string, evidence: Evidence, statement: string, caption: string): CardConcept {
  const style = getBrandCardStyle(brand);
  const policy = style?.palettePolicy;
  const palette = policy?.mode === 'locked'
    ? { bg1: policy.bg1, bg2: policy.bg2, text: policy.text, muted: policy.muted, accent: policy.accent }
    : brand === 'atlurbanfarms' ? garden : evidence === study || evidence === prayer ? violet : cream;
  const directionId = brand === 'rekkrd'
    ? (evidence === spin ? 'listening-room' : 'collection-detail')
    : (evidence === study ? 'curious-about-scripture' : 'everyday-wisdom');
  const direction = brand === 'atlurbanfarms' ? undefined : getBrandCreativeDirection(brand, directionId);
  return {
    id, template: 'statement', palette: { ...palette }, caption, statement,
    eyebrow: evidence.title, logoText: BRAND_NAMES[brand],
    ...(direction && { creativeDirectionId: direction.id }),
    fonts: { display: 'Georgia', label: style?.fontPairing?.label === 'JetBrains Mono' ? 'Consolas' : 'Segoe UI' },
  };
}

function adapt(brand: Brand, channel: Channel, [id, evidence, question, answer, headline, instagram]: Idea): Creative {
  const topicId = `topic_${brand}_${id}`;
  const caption = channel === 'facebook' ? `${question}\n\n${answer}` : instagram;
  return {
    brand, channel, topicId, question, caption, source: { ...evidence },
    card: createCard(brand, `${topicId}_${channel}`, evidence, headline, caption),
  };
}

// Editorial source material shared by the rehearsal and the server catalog.
// No simulation account, receipt, price, or route crosses this boundary.
export function editorialPairs(brand: Brand) {
  return ideas[brand].map(row => ({
    facebook: adapt(brand, 'facebook', row),
    instagram: adapt(brand, 'instagram', row),
    answer: row[3],
  }));
}

export function generate(brand: Brand, channel: Channel, day: string, slot: number): Creative {
  const timestamp = Date.parse(day);
  if (!BRANDS.includes(brand) || !CHANNELS.includes(channel) || ![0, 1, 2].includes(slot)
    || !Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== day) {
    throw new Error('Invalid brand, channel, date or daily slot.');
  }
  // One daily idea can rotate for three weeks. Extra slots start a week
  // apart, so even a full 18-output day has no repeats in a seven-day plan.
  const pool = ideas[brand];
  const index = (timestamp / 86_400_000 + slot * 7) % pool.length;
  return adapt(brand, channel, pool[(index + pool.length) % pool.length]);
}

export function similar(a: string, b: string) {
  const words = (value: string) => new Set(value.toLowerCase().match(/[\p{L}\p{N}]+/gu));
  const left = words(a);
  const right = words(b);
  const shared = [...left].filter(word => right.has(word)).length;
  return 2 * shared >= 0.8 * (left.size + right.size);
}

export function review(creative: Creative, previous: Creative[]): string[] {
  if (!BRANDS.includes(creative?.brand) || !CHANNELS.includes(creative.channel)) return ['Unknown brand or channel.'];
  const { brand, channel, topicId, caption } = creative;
  const row = ideas[brand].find(([id]) => topicId === `topic_${brand}_${id}`);
  if (!row) return ['Topic has no evidence for this brand.'];

  // Only exact fixture text, source, and graphic are eligible. Specific flags
  // help explain a hold, but the allowlist also blocks unrecognized edits.
  const expected = adapt(brand, channel, row);
  const issues: string[] = [];
  if (JSON.stringify(creative.source) !== JSON.stringify(expected.source)) issues.push('Source evidence missing or changed.');
  if (creative.question !== expected.question || caption !== expected.caption
    || JSON.stringify(creative.card) !== JSON.stringify(expected.card)) {
    const copy = [creative.question, caption, creative.card?.statement, creative.card?.caption].join(' ');
    if (/\b(news|breaking|announced|regulation|regulatory|law|legal|banned|approved|FDA|USDA)\b/i.test(copy)) {
      issues.push('Unverified regulatory or news claim.');
    }
    if (/\b(testimonial|customer|reviewer|says|said|stars)\b/i.test(copy)) issues.push('Unverified testimonial.');
    issues.push('Copy or artwork differs from the reviewed brand fixture.');
  }
  if (previous.some(item => item.brand === brand && item.channel === channel
    && (item.topicId === topicId || similar(item.caption, expected.caption) || similar(item.question, expected.question)))) {
    issues.push('Duplicate or near-duplicate content in this channel’s seven-day window.');
  }
  return issues;
}
