-- Public brand information only. Do not provision a spoke, contacts, campaigns or credentials.
do $morning_brief$
declare
  site constant text := 'https://247morningbrief.com';
  site_re constant text := '^(https?://)?(www\.)?247morningbrief\.com([/?#:]|$)';
  brand_key constant text := '247-morning-brief';
  display_name constant text := '24/7 Morning Brief';
  tagline_text constant text := 'Local news, every weekday';
  voice_text constant text := 'Warm, concise and practical. Write like a neighbor. Lead with what changed, where and when. Include the next step and link the source.';
  description_text constant text := 'A free five-minute weekday newsletter and website covering local news, weather, traffic, school sports and events in Cumming, Roswell and Alpharetta in Georgia and Chattanooga and Soddy-Daisy in Tennessee.';
  audience_text constant text := 'Neighbors, commuters, parents, school communities and local businesses who need a quick, reliable start to the day.';
  terms constant text[] := array['local news','weekday newsletter','weather','school sports','events','Community Partner','Cumming','Roswell','Alpharetta','Chattanooga','Soddy-Daisy'];
  branch_uuid uuid;
  identity_uuid uuid;
begin
  if exists (
    select 1 from public.branches where
      (btrim(website_url) ~* site_re or lower(btrim(name)) = lower(display_name))
      and slug is distinct from brand_key
  ) or exists (
    select 1 from public.brand_identities where status = 'active' and
      (btrim(website_url) ~* site_re or lower(btrim(name)) = lower(display_name))
      and branch_id is distinct from brand_key
  ) or exists (
    select 1 from public.brand_profiles where
      (btrim(website_url) ~* site_re or lower(btrim(brand_name)) = lower(display_name))
      and branch is distinct from '247morningbrief.com'
  ) then
    raise exception 'Morning Brief already uses a different branch or brand key';
  end if;

  insert into public.branches (
    name,slug,type,logo_url,primary_color,secondary_color,accent_color,font_family,
    tagline,tone,brand_keywords,website_url,description,is_active,default_cta
  ) values (
    display_name,brand_key,'internal',site || '/icon.png','#B0452C','#17140F','#8C3520','Inter',
    tagline_text,voice_text,terms,site,description_text,true,'Choose your edition and sign up free.'
  ) on conflict (slug) do nothing;

  select id into strict branch_uuid from public.branches
    where slug = brand_key and name = display_name and type = 'internal' and is_active
      and lower(rtrim(website_url, '/')) = site and spoke_connection_id is null;

  insert into public.brand_identities (
    branch_id,name,tagline,mission,values,target_audience,voice,website_url,color_palette,
    typography,image_prompt,marketing_hooks,site_preview_description,extracted_images,status
  ) values (
    brand_key,display_name,tagline_text,'Give neighbors the local information they need to plan their day in five minutes.',
    '["Local relevance","Useful details","Clear sourcing","Editorial independence","Privacy"]'::jsonb,
    audience_text,voice_text || ' Label examples as samples. Label paid placements “Presented by”. Keep sponsors out of editorial decisions. Never promise approval or earnings to Community Partners.',site,
    '{"primary":"#B0452C","secondary":"#17140F","accent":"#8C3520","neutral":"#FAF8F4","extra":["#6B645A","#F1EDE4","#E6E0D4"]}'::jsonb,
    '{"heading":"Fraunces","body":"Inter"}'::jsonb,
    'Use original illustrations of a local morning. Set a clear Fraunces headline on warm paper with clay accents and generous margins. Match landmarks and emblems to the edition. Only use artwork cleared for publication.',
    '["Local news, every weekday","Your town in five minutes","Choose your edition","Bring the Morning Brief to your town"]'::jsonb,
    'The hub lists five editions and invites readers to request another town. Each edition has a local brief, a signup page and source links.',
    jsonb_build_array(site || '/icon.png'),'active'
  ) on conflict (branch_id) where status = 'active' do nothing;

  select id into strict identity_uuid from public.brand_identities
    where branch_id = brand_key and status = 'active' and name = display_name
      and lower(rtrim(website_url,'/')) = site;

  if exists (
    select 1 from public.marketing_brands where
      (btrim(website_url) ~* site_re or lower(btrim(name)) = lower(display_name) or brand_identity_id = identity_uuid)
      and branch_id is distinct from branch_uuid
  ) then
    raise exception 'Morning Brief marketing brand is linked elsewhere';
  end if;

  insert into public.marketing_brands (
    branch_id,brand_identity_id,name,industry,description,target_audience,tone,
    value_proposition,primary_color,logo_url,website_url,keywords,competitors,metadata
  ) values (
    branch_uuid,identity_uuid,display_name,'Local news and newsletters',description_text,audience_text,voice_text,
    'Start each weekday with a five-minute local brief, free by email or on the web.',
    '#B0452C',site || '/icon.png',site,to_jsonb(terms),'[]'::jsonb,
    jsonb_build_object(
      'cta_url',site || '/', 'about_url',site || '/about', 'privacy_url',site || '/privacy',
      'terms_url',site || '/terms','sitemap_url',site || '/sitemap.xml',
      'editions',jsonb_build_array('cumming','roswell','alpharetta','chattanooga','soddy-daisy'),
      'design_guide','docs/brand-profiles/247-morning-brief.md',
      'production_prospect_outreach_enabled',false
    )
  ) on conflict do nothing;

  insert into public.brand_profiles (
    branch,brand_name,default_tone,default_actor_style,tagline,brand_colors,logo_url,website_url,industry
  ) values (
    '247morningbrief.com',display_name,voice_text,'Clear and conversational, like a neighbor sharing the morning news.',
    tagline_text,'["#B0452C","#17140F","#8C3520","#FAF8F4","#6B645A"]'::jsonb,
    site || '/icon.png',site,'Local news and newsletters'
  ) on conflict (branch) do nothing;

  if (select count(*) from public.marketing_brands where branch_id = branch_uuid) <> 1
    or not exists (select 1 from public.marketing_brands where branch_id = branch_uuid
      and brand_identity_id = identity_uuid and lower(rtrim(website_url,'/')) = site
      and name = display_name and metadata->'production_prospect_outreach_enabled' = 'false'::jsonb)
    or not exists (select 1 from public.brand_profiles where branch = '247morningbrief.com'
      and brand_name = display_name and lower(rtrim(website_url,'/')) = site) then
    raise exception 'Inconsistent Morning Brief brand links';
  end if;
end;
$morning_brief$;
