import { buildAssessment } from './assessment.ts';

export type SearchInput = { locations: string[]; categories: string[]; requireWebsite: boolean; minRating: number; excludeLargeCompanies: boolean };
export function parseInput(raw: Record<string, unknown>): SearchInput {
  function terms(value: unknown, max: number): string[] {
    if (!Array.isArray(value) || !value.length || value.length > 4 || value.some(s => typeof s !== 'string' || s.trim().length < 2 || s.length > max)) throw new Error('Enter 1–4 valid locations and business categories.');
    return [...new Set(value.map(s => (s as string).trim()))];
  }
  const locations = terms(raw.locations, 200), categories = terms(raw.categories, 100);
  if (locations.length * categories.length > 8) throw new Error('Use at most eight location/category combinations.');
  if (typeof raw.requireWebsite !== 'boolean' || typeof raw.excludeLargeCompanies !== 'boolean' || typeof raw.minRating !== 'number' || !Number.isFinite(raw.minRating) || raw.minRating < 0 || raw.minRating > 5) throw new Error('Invalid search filters.');
  return { locations, categories, requireWebsite: raw.requireWebsite, excludeLargeCompanies: raw.excludeLargeCompanies, minRating: raw.minRating };
}
type Place = { id?: string; displayName?: { text?: string }; formattedAddress?: string; websiteUri?: string; nationalPhoneNumber?: string; rating?: number; userRatingCount?: number; googleMapsUri?: string; attributions?: { displayName?: string; uri?: string }[] };
export async function searchPlaces(input: SearchInput, key: string, fetcher: typeof fetch = fetch) {
  const pairs = input.locations.flatMap(location => input.categories.map(category => ({ location, category })));
  const warnings: string[] = [];
  const batches = await Promise.all(pairs.map(async ({ location, category }) => {
    try {
      const response = await fetcher('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST', signal: AbortSignal.timeout(8000),
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.websiteUri,places.nationalPhoneNumber,places.rating,places.userRatingCount,places.googleMapsUri,places.attributions' },
        body: JSON.stringify({ textQuery: `${category} in ${location}`, pageSize: 10, languageCode: 'en', ...(input.minRating ? { minRating: input.minRating } : {}) }),
      });
      if (!response.ok) throw new Error('Provider unavailable');
      const body = await response.json();
      if (!Array.isArray(body.places) && body.places !== undefined) throw new Error('Unexpected response');
      return (body.places || []).map((place: Place) => ({ place, location, category }));
    } catch { warnings.push(`Search unavailable for ${category} in ${location}. Try again later.`); return []; }
  }));
  if (warnings.length === pairs.length) throw new Error('Google Places could not complete this search. Check the key, enabled API and billing, then try again.');
  const seen = new Set<string>();
  const candidates = [];
  for (const { place, location, category } of batches.flat() as { place: Place; location: string; category: string }[]) {
    if (!place.id || !place.displayName?.text || seen.has(place.id)) continue;
    seen.add(place.id);
    const base = { placeId: place.id, name: place.displayName.text, address: place.formattedAddress || '', website: place.websiteUri || null, phone: place.nationalPhoneNumber || null, category, searchLocation: location, ratingTenths: typeof place.rating === 'number' ? Math.round(place.rating * 10) : null, ratingCount: place.userRatingCount ?? null };
    // This integration uses directory evidence only. Do not imply that an absent
    // website feature was observed when no safe website scan was performed.
    const result = buildAssessment(base, { scanned: false, title: null, hasChat: false, hasContact: false, hasFaq: false, hasCatalog: false, hasForms: false, hasWorkflow: false, hasPortal: false, hasKnowledgeContent: false, error: 'Website has not been scanned. Review it manually before outreach.' });
    if (input.requireWebsite && !base.website || input.minRating > (place.rating || 0) || input.excludeLargeCompanies && result.assessment.companyFit.kind === 'exclude') continue;
    candidates.push({ name: base.name, address: base.address, website: base.website || '', phone: base.phone || '', category, location, place_id: place.id, status: 'new', owner: 'Unassigned', notes: '', next_action: '', tags: [], score: result.score, score_adjustment: 0, revenue_band: 'unverified', evidence: result.evidence, assessment: { ...result.assessment, confidence: 'Low', summary: 'Directory signals only. Review the website, company size and internal workflow with the business before proposing work.', engagements: ['Review the public website and verify the decision-maker before outreach.'], outreachAngle: 'Ask which customer questions or coordination tasks take the team the most time.' }, rating: place.rating ?? null, maps_url: place.googleMapsUri || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(base.name)}&query_place_id=${encodeURIComponent(place.id)}`, attributions: place.attributions || [] });
    if (candidates.length >= 40) break;
  }
  return { candidates: candidates.sort((a, b) => b.score - a.score), warnings };
}
