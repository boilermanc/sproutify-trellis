// Keep the source signal separate from legacy defaults used by campaign code.
export function reportedSpokePreference(table, mapping, row) {
  // Home's view infers membership from a MailerLite group, not a user setting.
  if (table === 'trellis_home_customers' && mapping.subscribed === 'newsletter_subscribed') return null;
  const toggles = [mapping.email_digest_optin, mapping.email_updates_optin].filter(Boolean);
  const fields = toggles.length ? toggles : [mapping.subscribed];
  const values = fields.map(field => field ? row[field] : null);
  if (values.some(value => [true, 1, 'true', '1'].includes(value))) return true;
  if (values.every(value => [false, 0, 'false', '0'].includes(value))) return false;
  return null;
}

export function reportedHubPreference(row, slug) {
  const branch = row.branch_consent?.[slug]?.subscribed;
  if (branch === false || row.is_subscribed === false) return false;
  return branch === true && row.is_subscribed === true ? true : null;
}

// Display only. A disabled preference cannot tell us whether it was ever on.
// undefined = lookup pending, null = unavailable, empty Set = checked, no matches.
export function profileEmailConsent(profile, unsubscribedEmails) {
  if (unsubscribedEmails === undefined) return 'checking';
  const email = profile.email?.trim().toLowerCase();
  if (!email || !unsubscribedEmails) return 'unverified';
  if (unsubscribedEmails.has(email)) return 'unsubscribed';
  const preference = profile.reported_email_preference === undefined
    ? profile.subscribed : profile.reported_email_preference;
  if (preference === true) return 'subscribed';
  if (preference === false) return 'not_opted_in';
  return 'unverified';
}
