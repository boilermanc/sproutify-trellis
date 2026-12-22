// In-memory PostgreSQL only. The optional argument points to an installed PGlite module.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const { PGlite } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : '@electric-sql/pglite');
const db = new PGlite();
const sql = readFileSync(new URL('../supabase/migrations/20261222112646_configure_frontageiq_branch.sql', import.meta.url), 'utf8');

async function counts() {
  return (await db.query(`
    select (select count(*)::int from branches) branches,
           (select count(*)::int from brand_identities) identities,
           (select count(*)::int from marketing_brands) marketing,
           (select count(*)::int from brand_profiles) creative
  `)).rows[0];
}

try {
  await db.exec(`
    create table branches (
      id uuid primary key default gen_random_uuid(), name text, slug text unique, type text,
      logo_url text, primary_color text, secondary_color text, accent_color text,
      font_family text, tagline text, tone text, brand_keywords text[], website_url text,
      contact_email text, description text, is_active boolean, default_from_name text, default_cta text,
      updated_at timestamptz, spoke_connection_id uuid
    );
    create table brand_identities (
      id uuid primary key default gen_random_uuid(), branch_id text, name text, tagline text,
      mission text, values jsonb, target_audience text, voice text, website_url text, color_palette jsonb,
      typography jsonb, image_prompt text, marketing_hooks jsonb, site_preview_description text,
      extracted_images jsonb, status text
    );
    create unique index active_identity on brand_identities (branch_id) where status = 'active';
    create table marketing_brands (
      branch_id uuid unique references branches(id), brand_identity_id uuid references brand_identities(id),
      name text, industry text, description text, target_audience text, tone text, value_proposition text,
      primary_color text, logo_url text, website_url text, keywords jsonb, competitors jsonb,
      metadata jsonb, contact_email text
    );
    create table brand_profiles (
      branch text unique, brand_name text, default_tone text, default_actor_style text, tagline text,
      brand_colors jsonb, logo_url text, website_url text, industry text
    );
    insert into branches (name, slug, website_url) values ('Example', 'example', 'https://example.org');
    insert into brand_identities (name, branch_id, status) values ('Earlier draft', 'frontageiq', 'draft');
  `);

  const fromForm = `
    insert into branches (
      slug, name, type, is_active, tagline, primary_color, secondary_color, accent_color, font_family, tone
    ) values (
      'frontageiq', 'FrontageIQ', 'internal', true, 'Find land worth splitting.',
      '#0c4033', '#1e293b', '#f59e0b', 'Inter', 'friendly'
    )`;
  const branch = async () => (await db.query("select * from branches where slug = 'frontageiq'")).rows[0];
  // A branch just created by the operator can already have its spoke attached.
  for (const customised of [false, true]) {
    await db.exec('begin');
    try {
      await db.exec(fromForm);
      await db.exec("update branches set spoke_connection_id = gen_random_uuid() where slug = 'frontageiq'");
      if (customised) {
        await db.exec(`
          update branches set website_url = '  ', logo_url = '/custom.svg',
            secondary_color = '#654321', accent_color = '#012345', font_family = 'Georgia',
            tone = 'custom', brand_keywords = array['original'], contact_email = 'ops@example.org',
            description = 'Custom description', default_from_name = 'Team', default_cta = 'Read more'
          where slug = 'frontageiq'
        `);
      }
      const before = await branch();
      await db.exec(sql);
      const after = await branch();
      assert.equal(after.website_url, 'https://frontageiq.com');
      assert.equal(after.id, before.id);
      assert.equal(after.spoke_connection_id, before.spoke_connection_id);
      if (customised) {
        assert.deepEqual(after, { ...before, website_url: after.website_url, updated_at: after.updated_at });
      } else {
        assert.equal(after.secondary_color, '#112F26');
        assert.equal(after.accent_color, '#CCFA82');
        assert.equal(after.font_family, 'Segoe UI');
        assert.match(after.tone, /assumption/);
        assert.equal(after.logo_url, 'https://frontageiq.com/favicon.svg');
        assert.equal(after.contact_email, 'team@frontageiq.com');
        assert.equal(after.default_cta, 'Explore 234 parcels');
        assert.ok(after.brand_keywords.includes('parcel map'));
      }
      await db.exec(sql);
      assert.deepEqual(await branch(), after);
    } finally {
      await db.exec('rollback');
    }
  }

  // An unrelated branch or a late profile collision must leave no partial setup.
  for (const [statement, reason] of [
    ...["name = 'Other'", "tagline = 'Other'", "type = 'external'", 'is_active = false',
      "primary_color = '#112233'", "website_url = 'https://example.net'"].map(change =>
        [`${fromForm}; update branches set ${change} where slug = 'frontageiq'`, /query returned no rows/]),
    [`insert into branches (slug, website_url) values ('earlier', 'https://www.frontageiq.com/')`,
      /different branch or brand key/],
    [`insert into branches (slug, website_url, type, is_active)
      values ('frontageiq', 'https://example.net', 'internal', true)`, /query returned no rows/],
    [`insert into brand_identities (branch_id, website_url, status)
      values ('frontageiq', 'https://example.net', 'active')`, /query returned no rows/],
    [`insert into marketing_brands (branch_id, website_url)
      select id, 'https://frontageiq.com' from branches where slug = 'example'`,
      /marketing data is linked to another branch/],
    [`${fromForm}; insert into brand_profiles (branch, website_url) values ('frontageiq.com', 'https://example.net')`,
      /brand links are inconsistent/],
  ]) {
    await db.exec('begin');
    try {
      await db.exec(statement);
      const before = await counts();
      const originalBranch = await branch();
      await db.exec('savepoint seed');
      await assert.rejects(db.exec(sql), reason);
      await db.exec('rollback to savepoint seed');
      assert.deepEqual(await counts(), before);
      assert.deepEqual(await branch(), originalBranch);
    } finally {
      await db.exec('rollback');
    }
  }

  await db.exec(sql);
  const expected = { branches: 2, identities: 2, marketing: 1, creative: 1 };
  assert.deepEqual(await counts(), expected);
  const readLinks = async () => (await db.query(`
    select b.id, i.id as identity_id, b.website_url, b.tagline, b.default_cta,
           i.color_palette, i.typography, m.metadata, m.contact_email, c.brand_colors, c.brand_name
    from branches b
    join brand_identities i on i.branch_id = b.slug and i.status = 'active'
    join marketing_brands m on m.branch_id = b.id and m.brand_identity_id = i.id
    join brand_profiles c on 'https://' || c.branch = b.website_url
    where b.slug = 'frontageiq' and b.is_active and b.type = 'internal'
  `)).rows;
  const [brand] = await readLinks();
  assert.equal(brand.website_url, 'https://frontageiq.com');
  assert.equal(brand.brand_name, 'FrontageIQ');
  assert.equal(brand.tagline, 'Find land worth splitting.');
  assert.equal(brand.default_cta, 'Explore 234 parcels');
  assert.equal(brand.color_palette.primary, '#0C4033');
  assert.equal(brand.brand_colors[2], brand.color_palette.accent);
  assert.equal(brand.typography.heading, 'Segoe UI');
  assert.equal(brand.contact_email, 'team@frontageiq.com');
  assert.equal(brand.metadata.production_prospect_outreach_enabled, false);
  assert.equal(brand.metadata.cta_url, 'https://frontageiq.com/explore/#county');

  await db.exec(`
    update branches set tagline = 'Custom tagline' where slug = 'frontageiq';
    update marketing_brands set metadata = '{"reviewed":true}' where branch_id = (
      select id from branches where slug = 'frontageiq'
    );
  `);
  const edited = await readLinks();
  await db.exec(sql);
  assert.deepEqual(await counts(), expected);
  assert.deepEqual(await readLinks(), edited);
  assert.equal(edited[0].id, brand.id);
  assert.equal(edited[0].identity_id, brand.identity_id);
  await db.exec('update marketing_brands set brand_identity_id = null');
  await assert.rejects(db.exec(sql), /brand links are inconsistent/);
  assert.deepEqual(await readLinks(), []);
  console.log('FrontageIQ branch, brand links, rerun, preservation and conflict checks passed.');
} finally {
  await db.close();
}
