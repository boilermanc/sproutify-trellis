-- Only initialize FrontageIQ and its brand records. Connection credentials,
-- operator assignments and campaign settings have separate authorization.
do $frontageiq$
declare
  fiq_branch_id uuid;
  fiq_identity_id uuid;
  site constant text := 'https://frontageiq.com';
  site_pattern constant text := '^(https?://)?(www\.)?frontageiq\.com([/?#:]|$)';
  tagline_text constant text := 'Find land worth splitting.';
  voice_text constant text := 'Practical, direct and clear about uncertainty. Explain one assumption at a time and show how it affects the offer.';
  description_text constant text := 'A free parcel map and land split calculator for 234 selected parcels in Forsyth County, Georgia. Compare possible lot layouts, change prices and costs, and estimate pretax profit and a maximum offer.';
  audience_text constant text := 'People evaluating land purchases and possible lot splits in Forsyth County, Georgia.';
  keywords_list constant text[] := array['Forsyth County Georgia', 'land split calculator', 'parcel map', 'road frontage', 'lot sales', 'development costs', 'pretax margin', 'maximum land offer'];
begin
  -- An existing domain under a different key requires a human reconciliation.
  if exists (
    select 1 from public.branches
    where (btrim(website_url) ~* site_pattern or lower(btrim(name)) = 'frontageiq')
      and slug is distinct from 'frontageiq'
  ) or exists (
    select 1 from public.brand_identities
    where status = 'active' and (btrim(website_url) ~* site_pattern or lower(btrim(name)) = 'frontageiq')
      and branch_id is distinct from 'frontageiq'
  ) or exists (
    select 1 from public.brand_profiles
    where (btrim(website_url) ~* site_pattern or lower(btrim(brand_name)) = 'frontageiq')
      and branch is distinct from 'frontageiq.com'
  ) then
    raise exception 'FrontageIQ already uses a different branch or brand key';
  end if;

  insert into public.branches as b (
    name, slug, type, logo_url, primary_color, secondary_color, accent_color,
    font_family, tagline, tone, brand_keywords, website_url, contact_email,
    description, is_active, default_from_name, default_cta
  ) values (
    'FrontageIQ', 'frontageiq', 'internal', 'https://frontageiq.com/favicon.svg',
    '#0C4033', '#112F26', '#CCFA82', 'Segoe UI',
    tagline_text, voice_text, keywords_list, site, 'team@frontageiq.com',
    description_text, true, 'FrontageIQ', 'Explore 234 parcels'
  )
  -- Add Branch in BranchCommandCenter only asks for name, type, tagline
  -- and primary color. Complete that exact setup, preserving any edits
  -- and leaving connections, sender settings and permissions alone.
  on conflict (slug) do update set
    website_url = excluded.website_url,
    logo_url = case when nullif(btrim(b.logo_url), '') is null then excluded.logo_url else b.logo_url end,
    secondary_color = case when lower(coalesce(btrim(b.secondary_color), '')) in ('', '#1e293b')
      then excluded.secondary_color else b.secondary_color end,
    accent_color = case when lower(coalesce(btrim(b.accent_color), '')) in ('', '#f59e0b')
      then excluded.accent_color else b.accent_color end,
    font_family = case when coalesce(btrim(b.font_family), '') in ('', 'Inter')
      then excluded.font_family else b.font_family end,
    tone = case when coalesce(btrim(b.tone), '') in ('', 'friendly')
      then excluded.tone else b.tone end,
    brand_keywords = case when coalesce(cardinality(b.brand_keywords), 0) = 0
      then excluded.brand_keywords else b.brand_keywords end,
    contact_email = case when nullif(btrim(b.contact_email), '') is null
      then excluded.contact_email else b.contact_email end,
    description = case when nullif(btrim(b.description), '') is null
      then excluded.description else b.description end,
    default_from_name = case when nullif(btrim(b.default_from_name), '') is null
      then excluded.default_from_name else b.default_from_name end,
    default_cta = case when nullif(btrim(b.default_cta), '') is null
      then excluded.default_cta else b.default_cta end,
    updated_at = now()
  where b.slug = 'frontageiq' and b.name = excluded.name
    and b.type = 'internal' and b.is_active and b.tagline = excluded.tagline
    and lower(b.primary_color) = lower(excluded.primary_color)
    and nullif(btrim(b.website_url), '') is null;

  select id into strict fiq_branch_id from public.branches
    where slug = 'frontageiq' and lower(rtrim(website_url, '/')) = site
      and type = 'internal' and is_active;

  insert into public.brand_identities (
    branch_id, name, tagline, mission, values, target_audience, voice,
    website_url, color_palette, typography, image_prompt, marketing_hooks,
    site_preview_description, extracted_images, status
  ) values (
    'frontageiq', 'FrontageIQ', tagline_text,
    'Help people test whether a possible land split can meet their target margin and identify what to verify before making an offer.',
    '["Clear assumptions","Local context","Practical comparisons","Independent verification","Control over shared information"]'::jsonb,
    audience_text,
    voice_text || ' Ask concrete questions such as “What would you offer?” Describe layouts as concepts and returns as estimates. State the county, sample size and snapshot date. Owners may have no plans to sell. Avoid claims of guaranteed profits, seller interest, buildability or county approval.',
    site,
    '{"primary":"#0C4033","secondary":"#112F26","accent":"#CCFA82","neutral":"#FFFFFF","extra":["#092C23","#158454","#53665D","#D9E3DC","#106449","#2C99E0"]}'::jsonb,
    '{"heading":"Segoe UI","body":"Segoe UI"}'::jsonb,
    'Show a fictional parcel beside a road, a simple conceptual split and a legible offer calculation. Label possible lots “Concept only.” Use forest green, white, and lime with a restrained italic Georgia accent and the original FrontageIQ mark. Keep figures illustrative. Omit owner details and real parcel identifiers. Use only artwork cleared for promotional use.',
    '["Find land worth splitting.","What would you offer?","How much can you offer?","Test a split","Set your offer limit"]'::jsonb,
    'The homepage introduces the Forsyth County map, a 42-second demo and a four-lot example on Dr Bramblett Road. Adjust the purchase price to see estimated profit and margin, then open the calculator to test other assumptions.',
    '["https://frontageiq.com/favicon.svg","https://frontageiq.com/apple-touch-icon.png"]'::jsonb,
    'active'
  )
  on conflict (branch_id) where status = 'active' do nothing;

  -- Brand Intelligence uses a slug. Marketing uses the actual branch and identity UUIDs.
  select id into strict fiq_identity_id from public.brand_identities
    where branch_id = 'frontageiq' and status = 'active'
      and lower(rtrim(website_url, '/')) = site;

  if exists (
    select 1 from public.marketing_brands
    where (btrim(website_url) ~* site_pattern or lower(btrim(name)) = 'frontageiq'
      or brand_identity_id = fiq_identity_id)
      and branch_id is distinct from fiq_branch_id
  ) then
    raise exception 'FrontageIQ marketing data is linked to another branch';
  end if;

  insert into public.marketing_brands (
    branch_id, brand_identity_id, name, industry, description, target_audience,
    tone, value_proposition, primary_color, logo_url, website_url, keywords,
    competitors, metadata, contact_email
  ) values (
    fiq_branch_id, fiq_identity_id, 'FrontageIQ', 'Land development feasibility software',
    description_text, audience_text, voice_text,
    'Work back from projected lot sales, development costs and a target margin to estimate how much you could offer for land.',
    '#0C4033', 'https://frontageiq.com/apple-touch-icon.png', site, to_jsonb(keywords_list),
    '[]'::jsonb,
    '{
      "stage": "Free demo",
      "app_url": "https://frontageiq.com/explore/",
      "cta_url": "https://frontageiq.com/explore/#county",
      "offer_guide_url": "https://frontageiq.com/land-split-guide/",
      "demo_url": "https://frontageiq.com/media/frontageiq-demo.mp4",
      "demo_cover_url": "https://frontageiq.com/media/frontageiq-cover.webp",
      "support_url": "https://frontageiq.com/support/",
      "privacy_url": "https://frontageiq.com/privacy/",
      "terms_url": "https://frontageiq.com/terms/",
      "snapshot_date": "2026-12-16",
      "coverage": "234 selected parcels in Forsyth County, Georgia",
      "limitations": [
        "14 preliminary concepts on the review list, 22 on hold and 198 acreage estimates only.",
        "The county’s 2027 land value is a hypothetical starting purchase price. Seller interest and asking prices are unknown.",
        "Confirm surveys, access, zoning, utilities, septic suitability and costs independently.",
        "Check rights before reusing third-party maps, imagery or records."
      ],
      "production_prospect_outreach_enabled": false,
      "design_guide": "docs/brand-profiles/frontageiq.md",
      "signup_definition": "First email confirmation of a permanent non-admin account"
    }'::jsonb,
    'team@frontageiq.com'
  )
  on conflict (branch_id) do nothing;

  insert into public.brand_profiles (
    branch, brand_name, default_tone, default_actor_style, tagline,
    brand_colors, logo_url, website_url, industry
  ) values (
    'frontageiq.com', 'FrontageIQ', voice_text,
    'Calm, conversational walkthrough with time to read each number', tagline_text,
    '["#0C4033","#112F26","#CCFA82","#FFFFFF","#092C23","#158454","#53665D","#D9E3DC","#106449","#2C99E0"]'::jsonb,
    'https://frontageiq.com/favicon.svg', site, 'Land development feasibility software'
  )
  on conflict (branch) do nothing;

  if not exists (
    select 1 from public.marketing_brands
    where branch_id = fiq_branch_id and brand_identity_id = fiq_identity_id
      and lower(rtrim(website_url, '/')) = site
  ) or not exists (
    select 1 from public.brand_profiles
    where branch = 'frontageiq.com' and lower(rtrim(website_url, '/')) = site
  ) then
    raise exception 'Existing FrontageIQ brand links are inconsistent';
  end if;
end;
$frontageiq$;
