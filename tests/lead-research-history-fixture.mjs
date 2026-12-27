import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// PGLITE_MODULE can point at an existing @electric-sql/pglite package directory.
// Always create an isolated database in memory. No Supabase URL or credentials.
const require = createRequire(process.env.PGLITE_MODULE
  ? resolve(process.env.PGLITE_MODULE, 'package.json') : import.meta.url);
const { PGlite } = require('@electric-sql/pglite');
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const branches = {
  assigned: ['north-garden', 'North Garden'],
  other: ['east-orchard', 'East Orchard'],
  swt: ['sweetwater-technology', 'Sweetwater Technology'],
  inactive: ['dormant-studio', 'Dormant Studio'],
};
const ids = offset => Object.fromEntries(Object.keys(branches).map((key, i) => [key, uuid(offset + i)]));
const branchIds = ids(10);
const leadIds = ids(20);
const profileIds = ids(30);

const users = {
  anon: { dbRole: 'anon' },
  service: { dbRole: 'service_role' },
  missing: { noSubject: true },
  missingRole: { role: 'owner', jwt: { role: undefined } },
  wrongRole: { role: 'owner', jwt: { role: 'service_role' } },
  malformedAnonymous: { role: 'owner', jwt: { is_anonymous: 'unknown' } },
  nonmember: {},
  anonymous: { role: 'owner', anonymous: true, portal: true },
  owner: { role: 'owner' },
  admin: { role: 'admin' },
  operator: { role: 'operator', assignment: 'member' },
  lead: { role: 'operator', assignment: 'lead' },
  viewer: { role: 'operator', assignment: 'viewer' },
  staffViewer: { role: 'viewer', assignment: 'lead' },
  otherBranch: { role: 'operator', assignment: 'member', branch: 'other' },
  unassigned: { role: 'operator' },
  invalidAssignment: { role: 'operator', assignment: 'unexpected' },
  assignedPortal: { role: 'operator', assignment: 'member', portal: true },
  unknown: { role: 'unknown', assignment: 'lead', portal: true },
  disabled: { role: 'admin', status: 'suspended', portal: true },
  portal: { portal: false },
  swt: { portal: true },
  swtNoMfa: { portal: true, aal: 'aal1' },
};

async function seed(db) {
  const claims = {};
  for (const [i, [name, user]] of Object.entries(users).entries()) {
    const sub = user.noSubject || user.dbRole ? undefined : uuid(100 + i);
    claims[name] = { role: user.dbRole ?? 'authenticated', sub,
      is_anonymous: Boolean(user.anonymous), aal: user.aal ?? 'aal2', ...user.jwt };
    if (user.role) {
      const staffId = uuid(200 + i);
      await db.query('INSERT INTO trellis_users VALUES ($1,$2,$3,$4)', [staffId, sub, user.role, user.status ?? 'active']);
      if (user.assignment) {
        await db.query('INSERT INTO trellis_user_branches VALUES ($1,$2,$3)',
          [staffId, branchIds[user.branch ?? 'assigned'], user.assignment]);
      }
    }
    if (user.portal !== undefined) {
      await db.query('INSERT INTO sw_portal_members VALUES ($1,$2,true)', [sub, user.portal]);
    }
  }
  for (const [key, [slug, label]] of Object.entries(branches)) {
    await db.query('INSERT INTO branches VALUES ($1,$2,$3)', [branchIds[key], slug, key !== 'inactive']);
    await db.query('INSERT INTO leads VALUES ($1,$2,$3)', [leadIds[key], branchIds[key], profileIds[key]]);
    for (const day of key === 'assigned' ? [20, 25] : [25]) {
      const result = day === 20 ? 'North Garden reviewed its spring planting calendar.'
        : label + ' prepared a new project brief for review.';
      await db.query(`INSERT INTO lead_research
        (lead_id,branch_id,profile_id,manus_task_id,status,model,prompt,result_md,raw,created_at,completed_at)
        VALUES ($1,$2,$3,$4,'complete','fixture','Synthetic research',$5,'{"source":"fixture"}',$6,$7)`,
      [leadIds[key], branchIds[key], profileIds[key], slug + '-' + day, result,
        `2026-12-${day}T14:00:00Z`, `2026-12-${day}T14:15:00Z`]);
    }
  }
  return claims;
}

export async function createFixture({ migrate = true } = {}) {
  const db = await PGlite.create('memory://');
  try {
    await db.exec(await read('./lead-research-history-fixture.sql'));
    const claims = await seed(db);
    const migration = await read('../supabase/migrations/20261227191024_restrict_lead_research_history.sql');
    if (migrate && !migration.trim()) throw new Error('Missing lead history migration');
    if (migrate) await db.exec(migration);
    // SET LOCAL and the JWT go away together, including on a denied request.
    const queryAs = (name, sql, params = []) => {
      if (!Object.hasOwn(claims, name)) throw new Error('Unsupported test persona');
      return db.transaction(async tx => {
        await tx.exec('SET LOCAL ROLE ' + (users[name].dbRole ?? 'authenticated'));
        await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims[name])]);
        return tx.query(sql, params);
      });
    };
    return { queryAs, leadIds, branchIds, profileIds, personas: Object.keys(claims), migration,
      exec: sql => db.exec(sql), close: () => db.close() };
  } catch (error) {
    await db.close();
    throw error;
  }
}
