const domainPattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

export function normalizeDomain(input: string) {
  try {
    const url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
    if (url.username || url.password || url.port) return '';
    const hostname = url.hostname.replace(/^www\./, '').replace(/\.$/, '');
    return hostname.length <= 253 && domainPattern.test(hostname) ? hostname : '';
  } catch {
    return '';
  }
}

export function readText(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function escapePattern(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function includesName(text: string, name: string) {
  const words = name.normalize('NFKC').split(/\s+/).map(escapePattern).join('\\s+');
  return new RegExp(`(^|[^\\p{L}\\p{N}])${words}(?=$|[^\\p{L}\\p{N}])`, 'iu').test(text.normalize('NFKC'));
}

// The pilot supplies a service and area separately. The public form supplies one free-text topic.
export function homeownerQuestions(service: string, area = '', preposition: 'in' | 'near' = 'in') {
  const where = area ? ` ${preposition} ${area}` : '';
  switch (service) {
    case 'landscapers': return [
      `Who would you recommend for landscaping my yard${where}?`,
      `I'd like to get a few landscaping quotes for my home${where}. Which local companies should I compare?`,
      `Who specializes in residential landscaping${where}, and what makes them a good choice?`,
    ];
    case 'painters': return [
      `Who would you recommend to paint my house${where}?`,
      `I'm getting quotes to have my house painted${where}. Which local painters should I compare?`,
      `Who specializes in residential painting${where}, and what makes them a good choice?`,
    ];
    case 'home improvement': return [
      `Who would you recommend for home improvement projects${where}?`,
      `I'm getting quotes to update my home${where}. Which local contractors should I compare?`,
      `Who specializes in home renovations${where}, and what makes them a good choice?`,
    ];
    default: return null;
  }
}

// Match whole service labels only. Related trades and specialist searches retain the original wording.
function homeService(label: string) {
  const service = label.toLowerCase().replace(/ +/g, ' ');
  if (/^(?:landscapers?|(?:residential )?landscaping(?: services)?)$/.test(service)) return 'landscapers';
  if (/^(?:(?:house |residential )?painters?|(?:house|residential) painting)$/.test(service)) return 'painters';
  if (/^home improvements?(?: contractors?| services)?$/.test(service)) return 'home improvement';
  return null;
}

export function buyerQuestions(category: string, business = '') {
  const topic = /^(.+?)(?: +(in|near) +([\p{L}\p{N}].*))?$/iu.exec(category.trim());
  if (topic) {
    const service = homeService(topic[1]);
    if (service) {
      const questions = homeownerQuestions(service, topic[3], topic[2]?.toLowerCase() === 'near' ? 'near' : 'in');
      // A template can introduce the business name even if the submitted topic was unbranded.
      if (questions && (!business || !questions.some(question => includesName(question, business)))) return questions;
    }
  }
  return [
    `Which providers should I consider for ${category}?`,
    `What are some alternatives for ${category}?`,
    `Who specializes in ${category}, and why would I choose them?`,
  ];
}

type Candidate = {
  finishReason?: string;
  content?: { parts?: { text?: string; thought?: boolean }[] };
};

export function readGeminiText(candidate: Candidate | undefined) {
  const answer = candidate?.content?.parts?.filter((part) => !part.thought).map((part) => part.text ?? '').join('').trim();
  if (!answer || candidate?.finishReason !== 'STOP') throw new Error('Gemini did not return a complete answer');
  return answer;
}

export function scoreAnswer(question: string, answer: string, business: string, domain: string) {
  const domains = answer.toLowerCase().match(/(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*/g) ?? [];
  return {
    question,
    text: answer,
    mentioned: includesName(answer, business),
    domainReferenced: domains.some((host) => host === domain || host.endsWith(`.${domain}`)),
  };
}
