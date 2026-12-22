import { BRIEF_HOST, BRIEF_PROJECT, BRIEF_SLUG } from './posthog-morning-brief.mjs';

export const hasFixedPosthogProject = slug => slug === 'frontageiq' || slug === BRIEF_SLUG;

// Check both sides so a renamed or misconfigured branch cannot expose a protected project.
export function matchesPosthogProject(slug, host, project) {
  const projectId = String(project).replace(/^0+/, '');
  if (slug === BRIEF_SLUG || (host === BRIEF_HOST && projectId === BRIEF_PROJECT)) {
    return slug === BRIEF_SLUG && host === BRIEF_HOST && project === BRIEF_PROJECT;
  }
  const frontageProject = host === 'https://us.posthog.com' && project === '835113';
  return (slug === 'frontageiq') === frontageProject;
}

// Both webhook setup and ingestion require a known branch that accepts events.
export function posthogWebhookBranch(connection) {
  const branch = connection?.branches;
  const slug = branch?.slug;
  if (!slug || slug === BRIEF_SLUG || !matchesPosthogProject(slug, connection.host_url, connection.project_id)) {
    return null;
  }
  return slug;
}

export async function canReadPosthogConnection(connection, operator, findBranch) {
  const branch = connection.branches;
  if (!matchesPosthogProject(branch?.slug, connection.host_url, connection.project_id)) return false;
  if (!hasFixedPosthogProject(branch?.slug)) return true;
  if (branch.is_active !== true || !connection.branch_id) return false;
  // Only the signed internal refresh has no operator. It still requires an active branch.
  if (operator === 'scheduler') return true;
  if (!operator) return false;
  try {
    const permitted = await findBranch(operator, connection.branch_id);
    return permitted?.id === connection.branch_id && permitted.slug === branch.slug;
  } catch {
    // A failed assignment check hides this row without blocking other projects.
    return false;
  }
}
