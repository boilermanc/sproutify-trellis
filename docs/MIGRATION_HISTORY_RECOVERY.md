# Trellis migration history recovery

The Trellis Hub already records the [29 reviewed versions](../tests/migration-history-ledger.test.mjs) as applied. **Do not run these files again on the Hub or repair its ledger for this recovery.** The changes are confined to Git. Check the target project's migration history through Switchboard before planning any future database change.

## Scope and evidence

On 2026-12-29, the recovery compared the archived and recovery-branch files with the Hub's migration names, versions and statement hashes. The checks accounted for line endings, statement delimiters and whitespace. For `sweetwater_client_isolation` and `scheduler_service_auth`, the comparison also ignored standalone SQL comments. Only migration and schema metadata was read.

- Restored 15 archived files covering Sweetwater, TikTok credential sharing, X project tags and scheduler authorization, plus five OneStep migrations from the recovery branch. Seven of these 20 now use the timestamp recorded on the Hub instead of the local draft timestamp.
- Renamed nine existing files covering Sweetwater inquiries and contact, TikTok metrics, Project Rooms, newsletters and Meta. Their SQL is unchanged. Imports, tests and runbooks follow the recorded versions.
- Skipped the empty Project Room prospects draft. The populated version already exists as [20261107222523](../supabase/migrations/20261107222523_project_room_shared_prospects.sql).

**Intentional exception.** The applied `sweetwater_owner_email_only` migration checked two production identities and disabled MFA for those accounts. The [recovered SQL](../supabase/migrations/20261107201542_sweetwater_owner_email_only.sql) omits that one-time data change and its identity check. It retains the schema, policies and functions, with MFA required by default. No account or MFA setting on the Hub changed.

## Replay boundaries

The 20 restored files are historical steps with prerequisites. Some replace functions such as the signup trigger and scheduler helpers that later migrations revise. Running a single old step can undo later access controls. For this reason these files are excluded from the browser Schema Engine's repeatable `SQL_SCHEMA`. Its nine existing imports still load the same SQL.

This review covers only the listed versions. It does not establish a full migration baseline for a blank project. Resolve unrelated differences separately. For future changes, create a new forward migration. To undo this repository change, revert the recovery commit through a PR and leave the Hub untouched.

## Offline verification

The [CI workflow](../.github/workflows/migration-history.yml) uses Node 22 and disposable PostgreSQL instances with synthetic roles and data. The scheduler test captures requests in memory. No Supabase credentials or live endpoints are needed. From the repository root in PowerShell, install the test dependency in a temporary directory and run the same checks.

```powershell
$prefix = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
npm install --prefix "$prefix" --no-save --ignore-scripts --no-audit --no-fund @electric-sql/pglite@0.5.8
$env:PGLITE_MODULE = Join-Path $prefix 'node_modules/@electric-sql/pglite'
node --test --test-concurrency=1 tests/migration-history-*.test.mjs
npm run test:meta:db
node tests/newsletter-resend-sql.mjs "$env:PGLITE_MODULE/dist/index.js"
node tests/newsletter-scheduler-sql.mjs "$env:PGLITE_MODULE/dist/index.js"
```
