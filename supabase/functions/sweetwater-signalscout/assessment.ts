export type Evidence = {
  label: string;
  detail: string;
  type: "gap" | "strength" | "neutral";
  source: "Website" | "Directory" | "Assessment";
};

export type CompanyFit = {
  kind: "candidate" | "review" | "exclude";
  label: string;
  detail: string;
};

export type Assessment = {
  scanned: boolean;
  title: string | null;
  summary: string;
  scoreBreakdown: { customerExperience: number; consultingFit: number; evidenceQuality: number; outreachReadiness: number };
  engagements: string[];
  outreachAngle: string;
  confidence: "Low" | "Medium" | "High";
  companyFit: CompanyFit;
  checkedAt: string;
};

export type DiscoveryFilters = {
  requireWebsite: boolean;
  minRating: number;
  excludeLargeCompanies: boolean;
};

type WebsiteSignals = {
  scanned: boolean;
  title: string | null;
  hasChat: boolean;
  hasContact: boolean;
  hasFaq: boolean;
  hasCatalog: boolean;
  hasForms: boolean;
  hasWorkflow: boolean;
  hasPortal: boolean;
  hasKnowledgeContent: boolean;
  error?: string;
};

type ScoredProspect = {
  placeId: string;
  name: string;
  address: string;
  website: string | null;
  phone: string | null;
  category: string;
  searchLocation: string;
  ratingTenths: number | null;
  ratingCount: number | null;
  score: number;
  websiteTitle: string | null;
  evidence: Evidence[];
  assessment: Assessment;
};

const ENTERPRISE_OR_FRANCHISE_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\bwalmart\b/i, label: "Walmart" },
  { pattern: /\bhome depot\b/i, label: "The Home Depot" },
  { pattern: /\blowe'?s\b/i, label: "Lowe's" },
  { pattern: /\btarget\b/i, label: "Target" },
  { pattern: /\bcostco\b/i, label: "Costco" },
  { pattern: /\bbest buy\b/i, label: "Best Buy" },
  { pattern: /\bhomewatch caregivers\b/i, label: "Homewatch CareGivers" },
  { pattern: /\bcomfort keepers\b/i, label: "Comfort Keepers" },
  { pattern: /\bamedisys\b/i, label: "Amedisys" },
  { pattern: /\bpruitthealth\b/i, label: "PruittHealth" },
  { pattern: /\bassisting hands\b/i, label: "Assisting Hands" },
  { pattern: /\bhome helpers\b/i, label: "Home Helpers" },
  { pattern: /\bspectrum\b/i, label: "Spectrum" },
];
const RETAIL_DESTINATION_PATTERN = /\b(mall|outlet|shopping center|collection at)\b/i;

function hostnameFromUrl(website: string | null) {
  if (!website) return "";
  try { return new URL(website).hostname.replace(/^www\./i, ""); } catch { return ""; }
}

/**
 * This is a target-fit heuristic, not a private-company revenue estimate. The app
 * shows the outcome as a screening cue and leaves annual-revenue verification to
 * the operator before outreach.
 */
export function inferCompanySizeFit(name: string, website: string | null, ratingCount: number | null): CompanyFit {
  const identity = `${name} ${hostnameFromUrl(website)}`;
  const matchedBrand = ENTERPRISE_OR_FRANCHISE_PATTERNS.find(entry => entry.pattern.test(identity));
  if (matchedBrand) {
    return {
      kind: "exclude",
      label: "National or franchise brand",
      detail: `${matchedBrand.label} is a recognized national, enterprise, or franchise-network signal. It is outside the default $20M-or-under local-SMB target.`,
    };
  }
  if (RETAIL_DESTINATION_PATTERN.test(name)) {
    return {
      kind: "exclude",
      label: "Retail destination / property",
      detail: "The business name reads as a retail destination or property rather than an operating small-to-mid-size company.",
    };
  }
  if ((ratingCount ?? 0) >= 1_200) {
    return {
      kind: "review",
      label: "Scale needs verification",
      detail: "High directory review volume can indicate a larger footprint. Keep it only after validating annual revenue and decision-maker access.",
    };
  }
  return {
    kind: "candidate",
    label: "Local SMB candidate",
    detail: "No obvious national, franchise-network, or retail-destination signal surfaced. Annual revenue is still unverified; qualify it before outreach.",
  };
}

function businessFit(category: string) {
  return /retail|restaurant|dining|hotel|hospitality|home|contractor|dental|medical|clinic|legal|real estate|automotive|salon|fitness|accounting|insurance|manufactur|dealer|store|shop/i.test(category);
}

export function buildAssessment(input: Omit<ScoredProspect, "score" | "evidence" | "assessment" | "websiteTitle">, signals: WebsiteSignals): Pick<ScoredProspect, "score" | "evidence" | "assessment" | "websiteTitle"> {
  const evidence: Evidence[] = [];
  const companyFit = inferCompanySizeFit(input.name, input.website, input.ratingCount);

  if (!input.website) {
    evidence.push({ label: "No website listed", detail: "The directory record does not include a public website, limiting digital support discovery and creating a possible digital-front-door conversation.", type: "gap", source: "Directory" });
  } else if (!signals.scanned) {
    evidence.push({ label: "Website scan unavailable", detail: signals.error || "The public home page could not be assessed automatically. Treat recommendations as research prompts, not conclusions.", type: "neutral", source: "Website" });
  } else {
    evidence.push({ label: signals.hasChat ? "Chat support marker detected" : "No common chat marker surfaced", detail: signals.hasChat ? "Common live-chat or conversational-widget markers appear in the home-page markup." : "The home-page review did not surface common live-chat or conversational-widget markers. Verify visually before outreach.", type: signals.hasChat ? "strength" : "gap", source: "Website" });
    evidence.push({ label: signals.hasContact ? "Support/contact route surfaced" : "Support/contact route unclear", detail: signals.hasContact ? "The reviewed page contains contact, support, or help language or a related navigation link." : "The reviewed home page did not surface an obvious contact, support, or help route.", type: signals.hasContact ? "strength" : "gap", source: "Website" });
    evidence.push({ label: signals.hasFaq ? "Self-service knowledge content surfaced" : "Self-service knowledge content unclear", detail: signals.hasFaq ? "FAQ, help-center, or knowledge-base language appears on the reviewed page." : "The reviewed home page did not surface obvious FAQ or self-service knowledge content.", type: signals.hasFaq ? "strength" : "gap", source: "Website" });
    evidence.push({ label: signals.hasCatalog ? "Service or catalog content surfaced" : "Service/catalog depth needs review", detail: signals.hasCatalog ? "Product, service, menu, catalog, or solution language appears on the reviewed page—useful source material for a grounded answer experience." : "No obvious product, service, menu, or catalog language surfaced on the reviewed home page.", type: signals.hasCatalog ? "strength" : "neutral", source: "Website" });
    evidence.push({ label: signals.hasWorkflow ? "Digital workflow or handoff surfaced" : "No public self-service workflow surfaced", detail: signals.hasWorkflow ? "The reviewed page contains booking, appointment, quote, service-request, order, or tracking language—possible handoff points to map with the team." : "The public home-page review did not surface an obvious booking, intake, quote, order, or status workflow. Internal workflows cannot be inferred from this result.", type: signals.hasWorkflow ? "strength" : "neutral", source: "Website" });
    evidence.push({ label: signals.hasPortal ? "Portal or account path surfaced" : "No portal/account signal surfaced", detail: signals.hasPortal ? "The reviewed page contains customer, client, patient, account, or login language that may be relevant to data-connectivity discovery." : "No public portal/account signal was detected; this does not establish whether internal systems exist.", type: signals.hasPortal ? "strength" : "neutral", source: "Website" });
    evidence.push({ label: signals.hasKnowledgeContent ? "Reusable knowledge content surfaced" : "Knowledge sources need discovery", detail: signals.hasKnowledgeContent ? "Public resources, guides, documentation, training, or help content may provide a safe starting point for a knowledge-assistant pilot." : "Public resources or documentation were not obvious on the reviewed page. Ask about staff FAQs, policies, and approved source material before proposing a knowledge assistant.", type: signals.hasKnowledgeContent ? "strength" : "neutral", source: "Website" });
  }
  evidence.push({ label: companyFit.label, detail: companyFit.detail, type: companyFit.kind === "exclude" ? "gap" : "neutral", source: "Assessment" });
  if (businessFit(input.category)) evidence.push({ label: "Industry pattern flagged", detail: `${input.category} is commonly appointment-, inquiry-, or coordination-heavy. This is a category signal, not evidence of this business's internal process.`, type: "neutral", source: "Assessment" });
  if (input.phone) evidence.push({ label: "Phone channel available", detail: "A published phone number offers a direct, practical outreach path.", type: "strength", source: "Directory" });

  const customerExperience = Math.min(48, (!input.website ? 16 : 5) + (signals.scanned && !signals.hasChat ? 18 : 0) + (signals.scanned && !signals.hasContact ? 13 : 0) + (signals.scanned && !signals.hasFaq ? 12 : 0));
  const consultingFit = Math.min(24, (businessFit(input.category) ? 9 : 6) + (signals.hasCatalog ? 4 : 0) + (signals.hasForms ? 2 : 0) + (signals.hasWorkflow ? 5 : 0) + (signals.hasPortal ? 2 : 0) + (signals.hasKnowledgeContent ? 2 : 0));
  const evidenceQuality = signals.scanned ? 18 : input.website ? 6 : 3;
  const outreachReadiness = Math.min(10, (input.website ? 3 : 0) + (input.phone ? 4 : 0) + (input.ratingTenths ? 3 : 0));
  const score = Math.min(100, customerExperience + consultingFit + evidenceQuality + outreachReadiness);

  const engagements: string[] = [];
  if (!signals.hasChat) engagements.push("Customer-support concierge discovery for common questions, lead capture, and human handoff");
  if (!signals.hasFaq || signals.hasCatalog) engagements.push("Grounded catalog / service knowledge assistant using approved business content");
  if (signals.hasWorkflow) engagements.push("Workflow-agent discovery around the public intake, booking, quote, or order handoff surfaced");
  if (signals.hasPortal) engagements.push("Portal and system-connectivity discovery around the public account path surfaced");
  if (signals.hasKnowledgeContent) engagements.push("Employee knowledge-pilot discovery using existing resource or guide content");
  if (!signals.hasWorkflow && !signals.hasPortal && !signals.hasKnowledgeContent) engagements.push("Discovery workshop: map staff questions, handoffs, and approved data sources before proposing an internal agent");

  const supportObservation = !input.website ? "no clear public website was listed" : !signals.scanned ? "the public website needs a quick human review" : !signals.hasChat ? "the home page did not show common chat-support markers" : "a support widget appears to be present";
  const workflowObservation = signals.hasWorkflow ? "a public booking, quote, request, or order handoff appears worth mapping" : "we would start by asking where customer questions and staff handoffs currently slow down";
  const outreachAngle = `A concise opener: “We took a quick look at ${input.name}'s public presence and noticed ${supportObservation}. For ${input.category}, ${workflowObservation}. We help teams turn those conversations into a practical support and employee-assistance roadmap without replacing the people who know the business.”`;

  return {
    score,
    evidence,
    websiteTitle: signals.title,
    assessment: {
      scanned: signals.scanned,
      title: signals.title,
      summary: `${input.name} has a ${score >= 75 ? "high-priority" : score >= 55 ? "promising" : "research-worthy"} AI-consulting signal based on public directory details and ${signals.scanned ? "a home-page review" : "limited web evidence"}.`,
      scoreBreakdown: { customerExperience, consultingFit, evidenceQuality, outreachReadiness },
      engagements: Array.from(new Set(engagements)).slice(0, 4),
      outreachAngle,
      confidence: signals.scanned && input.website ? "High" : input.website ? "Medium" : "Low",
      companyFit,
      checkedAt: new Date().toISOString(),
    },
  };
}
