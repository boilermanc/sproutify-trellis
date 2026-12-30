// A subject needs at least two cues in the same draft. A sleeve, a parcel
// or a prayer alone says more about the audience than the point of the post.
// Labels double as safe "already covered" prompt hints, never excerpts.
type Subject = [label: string, subject: RegExp, angle: RegExp, qualifier?: RegExp];
const subjects = new Map<string, Subject[]>([
  ['atlurbanfarms', [
    ['mapping sun and shade', /\b(sun(light)?|sunny|shade|shadows?|light)\b/,
      /\b(map(ping)?|track(ing)?|hours?|enough|consistent|stakes?|direct|mark(ing)?|moves?|duration|exposure)\b/],
    ['checking pot moisture', /\b(pots?|containers?|soil|mix)\b/,
      /\b(moist(ure)?|dry|damp|feel the mix)\b/],
    ['showing leaf symptoms', /\b(leaf|leaves|foliage)\b/,
      /\b(symptoms?|leaf spots?|curl(ing)?|yellow(ing)?|discoloration|damage)\b/],
  ]],
  ['rekkrd', [
    ['breaking a listening rut', /\b(shel(f|ves)|sleeves?|records?|albums?|stack|spins?|vinyl|rotation|crate)\b/,
      /\b(same (old |few )?(stack|records?|albums?|ones?)|usual (picks?|rotation|spins?)|rut|refresh|fresh listening|forgotten|rediscover|neglected|(pick|choose|play|pull) (another|a different|my next|your next) (record|album)|play something different|play the one next door)\b/],
    ['following musician credits', /\b(credits?|credited|lineup|personnel)\b/,
      /\b(player|pianist|musician|guitarist|drummer|who played|other records?)\b/],
    ['transitions between tracks', /\b(tracks?|songs?|tunes?)\b/,
      /\b(transitions?|segues?|gap between|flows? into|fades? into|leads? into)\b/],
  ]],
  ['rejoice', [
    ['prayer at sunset', /\b(sunset|dusk|twilight|fading light|sun (goes down|sets?|sinks?)|last light)\b/,
      /\b(pray(er|ing|ers)?|god|lord|devotion|reflect(ion)?)\b/],
    ['rest in silence', /\b(silence|silent|stillness|quiet|wordless)\b/,
      /\b(rest(ing)?|peace|slow down|unwind|let go|year ends?)\b/],
    ['sharing joyful news', /\b(joy(ful)?|celebrat(e|ion|ing)|good news|happy news)\b/,
      /\b(shar(e|ing)|tell|call(ed)?|friend|someone|devotion|rejoice together)\b/],
    ['children leading prayers', /\b(child(ren)?|kids?|little one)\b/, /\b(pray(er|ing|ers)?|blessing)\b/,
      /\b(lead(s|ing)?|take a turn|their own words)\b/],
  ]],
  ['frontageiq', [
    ['parcel access and utilities', /\b(access|entrance|driveways?|frontage|easements?|road|curb cut|ingress)\b/,
      /\b(utilit(y|ies)|hookups?|water|power|electricity|sewer|septic|service lines?)\b/],
    ['builder restrictions', /\b(builders?|homebuilders?|contractors?)\b/,
      /\b(require(d|ment)?|restrictions?|choose|choice|mandatory|tied to|designated|must use|own builder)\b/],
    ['bid expiration', /\b(quotes?|bids?|estimates?)\b/,
      /\b(expir(e|es|ation|y)|valid (through|until|for)|honou?red|good for how long)\b/],
  ]],
  ['247-morning-brief', [
    ['commute disruptions', /\b(commut(e|ing|ers?)|traffic|roads?|lanes?|drive|driving|route home)\b/,
      /\b(closures?|clos(ed|ing)|delays?|slowdowns?|alerts?|construction|congestion|detours?|blocked|roadwork|backups?)\b/],
    ['speaking at a public meeting', /\b(council|hearings?|meetings?|commission)\b/,
      /\b(public comments?|sign up to speak|address the board|speaking time)\b/],
    ['last bus home', /\b(bus(es)?|transit|shuttle)\b/, /\b(last|final|return|ride home)\b/],
  ]],
  ['sweetwater-technology', [
    ['missing meeting details', /\b(meetings?|minutes|recap|action items?|call notes|transcript)\b/,
      /\b(missing|incomplete|blank|omitted|forgot(ten)?|left out|unassigned|no (owner|due date)|invent(ed)?|gaps?)\b/],
    ['lead intake handoff', /\b(leads?|inquir(y|ies)|intake|contact form|quote request|new prospects?)\b/,
      /\b(inbox(es)?|losing|slip through|lost|handoff|routed|receives?|notification|follow the message|falls? through)\b/],
    ['attachment quality', /\b(attachments?|upload(ed|ing|s)?|attached)\b/,
      /\b(image|photo|resolution|legible|blurry|readable|detail)\b/],
  ]],
  ['pera', [
    ['childhood games', /\b(games?|playground|recess|hide and seek|tag|hopscotch)\b/,
      /\b(rules?|played|friends?|childhood|kids?|children|growing up|teams?|turns?)\b/],
    ['stories beyond a photo', /\b(photos?|photographs?|family picture|picture was|snapshots?|shutter|camera)\b/,
      /\b(taken|before|after|outside the frame|off camera|happened|out of view|edge of the picture)\b/],
    ['remembering a dance', /\b(danc(e|ing)|two step|waltz)\b/,
      /\b(beat|rhythm|steps?|tap(ping)?|feet|moves?)\b/],
  ]],
]);

export function topicKeys(brand: string, text: string): string[] {
  const copy = text.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  return (subjects.get(brand) ?? [])
    .filter(([, subject, angle, qualifier]) => subject.test(copy) && angle.test(copy) && (!qualifier || qualifier.test(copy)))
    .map(([label]) => label);
}

// Keep each historical draft intact. Combining the whole archive could
// mistake cues from unrelated days for one previously covered subject.
export function repeatsTopic(brand: string, candidate: string, history: string[]): boolean {
  const keys = new Set(topicKeys(brand, candidate));
  return keys.size > 0 && history.some((prior) => topicKeys(brand, prior).some((key) => keys.has(key)));
}
