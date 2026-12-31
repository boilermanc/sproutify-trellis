// Only the master schema replays these historical migrations over live approvals.
// Keep the old checks for new rows during replay. The final Trellis Rejoice
// migration replaces both and validates all rows against the current Page list.
export function deferLegacyMetaCheck(sql: string): string {
  const check = /(ADD CONSTRAINT (?:meta_app_source|trellis_meta_page_approvals_app_id_check) CHECK \([^;]*\));/;
  if (!check.test(sql)) throw new Error('Unexpected historical Meta constraint');
  return sql.replace(check, '$1 NOT VALID;');
}
