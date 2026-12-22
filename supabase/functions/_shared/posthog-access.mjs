// Check both sides so a renamed or misconfigured branch cannot expose FrontageIQ.
export function matchesPosthogProject(slug, host, project) {
  const frontageProject = host === 'https://us.posthog.com' && project === '835113';
  return (slug === 'frontageiq') === frontageProject;
}

export async function canReadPosthogConnection(connection, operator, findBranch) {
  const branch = connection.branches;
  if (!matchesPosthogProject(branch?.slug, connection.host_url, connection.project_id)) return false;
  if (branch?.slug !== 'frontageiq') return true;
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
