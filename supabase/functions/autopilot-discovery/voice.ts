// Editorial direction inferred from the pinned sources in services/autopilot/{content,expansion}.ts,
// services/brandCreativeDirections.ts and docs/brand-profiles/{frontageiq,247-morning-brief}.md.
// These are style cues. The assigned topic and its evidence supply the subject and facts.
const voices = {
  atlurbanfarms: [
    'Talk across a seedling tray to an Atlanta gardener with a small patch of sun. Friendly, plainspoken, a little dirt under the nails.',
    'On Facebook, catch a decision halfway through, as if the watering can were already in hand. Name the exact spot to look or feel and explain what the difference means for the choice.',
    'Make the headline point to a detail someone could actually photograph in this garden.',
    'Let the variety guide the check. Skip recipes, rigid schedules, weather predictions and green-thumb pep talks.',
    'On Instagram, get close enough to see a damp pot rim. Give the reader a second thing to spot on the next trip outside. Skip engagement requests.',
  ],
  rekkrd: [
    'Write collector to collector at the record bins. A little dry wit. The interesting copy is the one somebody keeps reaching for.',
    'Give Facebook a small discovery. Start with a detail like a penciled sleeve date, a label mismatch or the last sound before the side ends. Follow the clue to something worth remembering about this pressing or this listen.',
    'Use record language only where it earns its keep. No gatekeeping, price calls, lyrics, release lore or claims that one pressing sounds better.',
    'Give the headline the brevity and specificity of a handwritten divider in a crate.',
    'For Instagram, change the angle. Cue a quick listening challenge or a jacket detail to hunt for on the shelf. Keep the rhythm clipped. No requests for tags.',
  ],
  rejoice: [
    'Sit beside someone opening Scripture on an ordinary day. Warm, quietly Christian, comfortable with an unanswered question. Make as much room for delight and curiosity as for weariness.',
    'Let Facebook begin with an honest feeling in a familiar moment. Connect it to a detail to notice in the passage, a question to bring to God or a small act of care. Let the reader find their own words.',
    'Write a headline that would feel at home in a private prayer journal. Stay in the present moment.',
    'Never invent a verse, speak for God, diagnose a feeling or promise relief. Avoid devotional slogans.',
    'Instagram should sound like a pause between tasks. Offer a fresh, brief prayer invitation the reader can carry into the next conversation.',
  ],
  frontageiq: [
    'Think like a skeptical North Forsyth land buyer with a parcel sketch and a pencil. Direct, economical. A tidy estimate gets more interesting when you find the assumption doing the work.',
    'On Facebook, make the reader test a hypothetical split. Hold the other figures steady and change a single input, or flag what a map leaves unanswered. Name the estimate that moves or the exact question to take to a local professional.',
    'Headline the uncertainty with a concrete noun, the way a buyer might circle an overlooked cost on a worksheet.',
    'Keep observed sales, permit records and proposed lots distinct. A layout is conceptual. No valuations, guesses about owners, zoning conclusions or promises of buildability.',
  ],
  '247-morning-brief': [
    'Be the local editor a North Fulton neighbor reads with keys in hand. Put the place and practical consequence up front. Use the assigned city consistently, Roswell or Alpharetta.',
    'Make Facebook useful before someone heads out. Spot the detail that could trip up a plan, like doors opening versus the start time or which entrance a notice names. Point to the dated local source and the exact line to check. Say what to do with the answer.',
    'The headline should tell a hurried reader which part of the plan to double-check.',
    'Keep sentences brisk and neighborly. Skip greetings, alarm bells and tourism copy. Never imply a forecast, closure, score or event is confirmed.',
  ],
  'sweetwater-technology': [
    'Sound like the practical tech partner who pulls up a chair beside a small business owner. Follow the work from the person who starts it to the person expected to act.',
    'On Facebook, put a fictional job through a dry run. Give it one revealing snag, like a changed appointment still showing the old time on a crew sheet. Tell the owner where to look and what a clean handoff would look like. Keep a human responsible for decisions.',
    'Build the headline around the snag the owner would mention on a call.',
    'Use the words a busy shop uses. No real client details, sending tests to customers, named product claims, automation hype or promises of time saved.',
  ],
  pera: [
    'Write for the listener across the kitchen table. Pera begins with a family voice and the small details only that person would think to tell. Leave a little silence in the prose.',
    'Give Facebook an opening someone could say aloud. Find a doorway into a memory in an ordinary detail, like a flour tin with a stubborn lid. Offer one gentle follow-up that takes its cue from the answer. Leave room for a different memory or a pass.',
    'Let the headline sound like a handwritten caption on the back of a family photo.',
    'Ask before recording or sharing. The storyteller decides who hears it. No pressure about lost time, invented nostalgia, smart-home advice or claims about a finished device.',
  ],
};

export function voiceFor(brand: string): string {
  if (!Object.hasOwn(voices, brand)) throw new Error('Unknown editorial brand');
  return voices[brand as keyof typeof voices].join(' ');
}
