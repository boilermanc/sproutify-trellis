// Synthetic PostgreSQL only. Accept a local PGlite entry point without a runtime dependency.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const { PGlite } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : '@electric-sql/pglite');
const db = new PGlite();
const sql = readFileSync(new URL('../supabase/migrations/20261222132000_configure_morning_brief_branch.sql', import.meta.url), 'utf8');
const rows = async query => (await db.query(query)).rows;
try {
  await db.exec(`
    create table branches (
      id uuid primary key default gen_random_uuid(), slug text unique, name text, type text,
      logo_url text, primary_color text, secondary_color text, accent_color text, font_family text,
      tagline text, tone text, brand_keywords text[], website_url text, description text,
      is_active boolean, default_cta text, spoke_connection_id uuid
    );
    create table brand_identities (
      id uuid primary key default gen_random_uuid(), branch_id text, name text, tagline text, mission text,
      values jsonb, target_audience text, voice text, website_url text, color_palette jsonb, typography jsonb,
      image_prompt text, marketing_hooks jsonb, site_preview_description text, extracted_images jsonb, status text
    );
    create unique index active_identity on brand_identities(branch_id) where status='active';
    create table marketing_brands (
      branch_id uuid unique references branches(id), brand_identity_id uuid references brand_identities(id),
      name text, industry text, description text, target_audience text, tone text, value_proposition text,
      primary_color text, logo_url text, website_url text, keywords jsonb, competitors jsonb, metadata jsonb
    );
    create table brand_profiles (
      branch text unique, brand_name text, default_tone text, default_actor_style text, tagline text,
      brand_colors jsonb, logo_url text, website_url text, industry text
    );
    insert into branches(name,slug,website_url) values('Example','example','https://example.test');
    insert into marketing_brands(name,website_url) values('Existing','http://www.247morningbrief.com/path');
  `);
  await assert.rejects(db.exec(sql), /linked elsewhere/);
  assert.equal((await rows('select id from branches')).length, 1);
  assert.deepEqual(await rows('select id from brand_identities'), []);
  await db.exec("delete from marketing_brands where name='Existing'");
  await db.exec(sql);
  await db.exec("update branches set tagline='Edited' where slug='247-morning-brief'");
  const before = await rows('select * from branches order by slug');
  await db.exec(sql);
  assert.deepEqual(await rows('select * from branches order by slug'), before);
  assert.equal(before.length, 2);
  assert.equal(before[0].type, 'internal');
  assert.equal(before[0].spoke_connection_id, null);
  const linked = await rows(`
    select m.metadata,i.typography from branches b
    join marketing_brands m on b.id=m.branch_id
    join brand_identities i on m.brand_identity_id=i.id and i.branch_id=b.slug
    join brand_profiles p on p.website_url=b.website_url
    where i.status='active' and p.branch='247morningbrief.com'`);
  assert.equal(linked.length, 1);
  assert.equal(linked[0].metadata.production_prospect_outreach_enabled, false);
  assert.equal(linked[0].metadata.editions.length, 5);
  assert.deepEqual(linked[0].typography, {heading:'Fraunces',body:'Inter'});
  await db.exec(`update marketing_brands set metadata='{"production_prospect_outreach_enabled":"false"}'::jsonb`);
  await assert.rejects(db.exec(sql), /Inconsistent Morning Brief/);
  await db.exec("update branches set is_active=false where slug='247-morning-brief'");
  await assert.rejects(db.exec(sql), /no rows/);
  console.log('Morning Brief brand checks passed');
} finally {
  await db.close();
}
