import { createRequire } from 'node:module';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const require = createRequire(process.env.PGLITE_MODULE
  ? resolve(process.env.PGLITE_MODULE, 'package.json') : import.meta.url);
const { PGlite } = require('@electric-sql/pglite');
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto');
const { uuid_ossp } = require('@electric-sql/pglite/contrib/uuid_ossp');
const migrations = new URL('../../supabase/migrations/', import.meta.url);

// Never use a connection string. Every test runs against a new in-memory database.
export async function database(t) {
  const db = new PGlite({ extensions: { pgcrypto, uuid_ossp } });
  t.after(() => db.close());
  await exec(db, `
    CREATE EXTENSION IF NOT EXISTS pgcrypto;
    CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE ROLE authenticator NOLOGIN NOINHERIT;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (
      id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz,
      raw_user_meta_data jsonb DEFAULT '{}', role text DEFAULT 'authenticated'
    );
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
      SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb
    $$;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),auth.jwt()->>'sub')::uuid
    $$;
    GRANT USAGE ON SCHEMA auth, public TO anon, authenticated, service_role;
  `);
  return db;
}

export async function exec(db, sql) {
  try {
    return await db.exec(sql);
  } catch (err) {
    // Avoid printing SQL text, data or connection values in CI.
    throw Object.assign(new Error(`Postgres ${err.code ?? 'error'} at ${err.position ?? 'unknown position'}`),
      { code: err.code });
  }
}

export async function scalar(db, expression) {
  const [result] = await exec(db, `SELECT ${expression} AS value`);
  return result.rows[0].value;
}

export async function apply(db, ...names) {
  const files = await readdir(migrations);
  for (const name of names) {
    const matches = files.filter(file => file.replace(/^\d+_/, '') === name + '.sql');
    if (matches.length !== 1) throw new Error(`Expected one migration for ${name}, found ${matches.length}`);
    try {
      await exec(db, await readFile(new URL(matches[0], migrations), 'utf8'));
    } catch (err) {
      throw new Error(`${matches[0]} — ${err.message}`);
    }
  }
}
