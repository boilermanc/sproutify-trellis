-- Initialize Pera Home using its existing product and visual identity.
-- The signup spoke is linked independently after its credential is configured.
do $pera_home$
declare
  pera_branch_id uuid;
  pera_identity_id uuid;
  pera_operator_id uuid;
begin
  if exists (
    select 1 from public.branches
    where rtrim(website_url, '/') = 'https://perahome.app' and slug <> 'pera-home'
  ) then
    raise exception 'Pera Home already has a branch under a different slug';
  end if;

  insert into public.branches (
    name, slug, type, primary_color, secondary_color, accent_color,
    font_family, tagline, tone, brand_keywords, website_url, contact_email,
    description, is_active, default_from_name, default_cta
  ) values (
    'Pera Home', 'pera-home', 'internal', '#5E3F7E', '#302638', '#F1EAF4',
    'Source Sans 3', 'Family plans, made lighter.',
    'Warm, calm and practical. Use everyday household examples and a low-pressure invitation.',
    array['family schedules','household planning','school and sports','pickup coordination','meal planning','voice-friendly planning'],
    'https://perahome.app', 'team@sweetwater.technology',
    'A voice-friendly household planning app for shared schedules, pickup handoffs, practice updates, deadlines and meal plans.',
    true, 'Pera Home', 'Join the early list'
  )
  on conflict (slug) do nothing;

  select id into strict pera_branch_id from public.branches
    where slug = 'pera-home' and rtrim(website_url, '/') = 'https://perahome.app';

  insert into public.brand_identities (
    branch_id, name, tagline, mission, values, target_audience, voice,
    website_url, color_palette, typography, image_prompt, marketing_hooks,
    site_preview_description, extracted_images, status
  ) values (
    'pera-home', 'Pera Home', 'Family plans, made lighter.',
    'Help households stay coordinated as everyday plans change, from school pickup and practice to dinner.',
    '["Practical help","Shared responsibility","Care for family privacy","Room for everyday changes"]'::jsonb,
    'Parents, caregivers and other household members who coordinate school schedules, practices, pickups, chores and meals.',
    'Warm, calm and concrete. Start with an ordinary situation, such as a coach changing venues or a school moving pickup. Explain the specific next step. Use fictional family details in examples.',
    'https://perahome.app',
    '{"primary":"#5E3F7E","secondary":"#302638","accent":"#F1EAF4","neutral":"#FAF7F0","extra":["#FFFDF8","#6A606C","#DFD7CC","#7A56A2"]}'::jsonb,
    '{"heading":"Iowan Old Style","body":"Source Sans 3"}'::jsonb,
    'Use Pera Home’s layered paper-cut garden and household illustration style. Work with warm paper, deep plum ink, lavender cards, quiet tactile textures, restrained outlines, and readable serif display text. Illustrate familiar household details with fictional information. Use the supplied garden scene, swallow, and feature-tour artwork as references.',
    '["Family plans, made lighter.","Keep practice updates and pickup plans together.","Try the sample household.","Join the early list."]'::jsonb,
    'The Pera Home site introduces the family planner with a paper-cut garden, a practice-change example, the feature tour, and an early-access form.',
    '["/brands/pera-home/garden.webp","/brands/pera-home/swallow.webp","/brands/pera-home/feature-tour.webp"]'::jsonb,
    'active'
  )
  on conflict (branch_id) where status = 'active' do nothing;

  select id into strict pera_identity_id from public.brand_identities
    where branch_id = 'pera-home' and status = 'active';

  insert into public.marketing_brands (
    branch_id, brand_identity_id, name, industry, description, target_audience,
    tone, value_proposition, primary_color, website_url, keywords, competitors,
    metadata, legal_name, contact_email
  ) values (
    pera_branch_id, pera_identity_id, 'Pera Home', 'Household Planning Software',
    'Pera Home helps families keep practices, pickups, deadlines and dinners in a shared plan they can ask about.',
    'Parents, caregivers and households coordinating shared plans.',
    'Warm, calm and practical. Show everyday examples with specific next steps.',
    'One shared plan for everyday family logistics, with voice-friendly access and the latest confirmed updates.',
    '#5E3F7E', 'https://perahome.app',
    '["family calendar","household planner","practice changes","school pickup","shared schedules","meal planning"]'::jsonb,
    '[]'::jsonb,
    '{"stage":"early access","app_url":"https://perahome.app/app","sample_url":"https://perahome.app/app?view=sample","early_access_url":"https://perahome.app/#early-access","privacy_url":"https://perahome.app/privacy","terms_url":"https://perahome.app/terms","feature_tour_url":"https://perahome.app/#feature-tour","signup_definition":"First email confirmation of a permanent Pera Home Auth account","early_access_is_app_signup":false,"design_guide":"docs/brand-profiles/pera-home.md"}'::jsonb,
    'Sweetwater Technology LP', 'team@sweetwater.technology'
  )
  on conflict (branch_id) do nothing;

  insert into public.brand_profiles (
    branch, brand_name, default_tone, default_actor_style, tagline, brand_colors, website_url, industry
  ) values (
    'perahome.app', 'Pera Home',
    'Warm, calm and practical. Use plain language and one familiar household moment at a time.',
    'Natural, reassuring and unhurried',
    'Family plans, made lighter.',
    '["#5E3F7E","#302638","#F1EAF4","#FAF7F0","#FFFDF8","#6A606C","#DFD7CC","#7A56A2"]'::jsonb,
    'https://perahome.app', 'Household Planning Software'
  )
  on conflict (branch) do nothing;

  select id into strict pera_operator_id from public.trellis_users
    where lower(email) = 'clint@sproutify.app' and role in ('owner', 'admin');
  insert into public.trellis_user_branches (trellis_user_id, branch_id, branch_role)
    values (pera_operator_id, pera_branch_id, 'lead')
    on conflict (trellis_user_id, branch_id) do nothing;
end;
$pera_home$;
