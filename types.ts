
export type Role = 'admin' | 'marketer' | 'developer' | 'viewer';
export type LlmProvider = 'gemini' | 'openai' | 'anthropic';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  avatar?: string;
  timezone: string;
}

export interface AuthUser {
  id: string;
  email: string;
}

export interface AuthContextType {
  user: AuthUser | null;
  loading: boolean;
  isPasswordRecovery: boolean;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<{ error: string | null }>;
  updatePassword: (password: string) => Promise<{ error: string | null }>;
}

export interface PromoCaptureRun {
  id: string;
  project_id: string;
  revision_id: string;
  scenario_id: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'stale';
  video_asset_id: string | null;
  still_asset_ids: string[];
  trace_asset_id: string | null;
  evidence: Record<string, unknown>;
  created_at: string;
}

// DEPRECATED: Use BrandIdentity instead. Keeping for backwards compatibility during migration.
export interface Brand {
  id: string;
  name: string;
  industry: string;
  tone: string;
  primaryColor: string;
  logoUrl?: string;
}

export interface BranchInfo {
  id: string;
  name: string;
  slug: string;
  type: 'internal' | 'external';
  is_active: boolean;
  primary_color: string;
  // Brand styling — used to render on-brand text overlays on generated creative.
  secondary_color?: string;
  accent_color?: string;
  font_family?: string;
  website_url?: string;
  logo_url?: string;
}

export interface BranchContext {
  allBranches: BranchInfo[];
  activeBranchSlugs: string[];
  setActiveBranchSlugs: (slugs: string[]) => void;
  isAllSelected: boolean;
}

export interface XTrackedPost {
  id: string;
  post_id: string;
  is_own: boolean;
  is_mention: boolean;
  text: string;
  published_at: string;
  project_tags: string[];
  mention_status: 'new' | 'done';
  metrics: Record<string, number | null>;
  last_synced_at: string;
  last_error: string | null;
}
export interface XDailySnapshot {
  snapshot_date: string;
  captured_at: string;
  metrics: Record<string, number | null>;
}
export interface XTrackingResult {
  account: { handle: string; connected: boolean; connected_at: string | null; last_synced_at: string | null; last_error: string | null };
  posts: XTrackedPost[];
  projects: { id: string; name: string }[];
  total: number;
  page: number;
}

export interface Integration {
  id: string;
  name: string;
  type: 'webhook' | 'api' | 'oauth' | 'custom';
  description?: string;
  credentials: {
    api_key?: string;
    webhook_url?: string;
    secret?: string;
    [key: string]: string | undefined;
  };
  status: 'active' | 'inactive';
  created_at: string;
  last_used_at?: string;
}

// Legacy alias for backwards compatibility
export type SpokeConfig = Integration;

// Field mapping interfaces for each table type
export interface CustomerFieldMapping {
  id?: string;           // Needed to link to orders
  email: string;
  first_name?: string;
  last_name?: string;
  phone?: string;
  subscribed?: string;
  created_at?: string;
}

export interface OrderFieldMapping {
  id?: string;
  order_number?: string;
  customer_id?: string;
  guest_email?: string;
  status?: string;
  total?: string;
  subtotal?: string;
  tax?: string;
  paid_at?: string;
  created_at?: string;
  shipped_at?: string;
  delivered_at?: string;
  // Address fields
  billing_address?: string;
  billing_city?: string;
  billing_state?: string;
  billing_zip?: string;
  shipping_address?: string;
  shipping_city?: string;
  shipping_state?: string;
  shipping_zip?: string;
}

export interface OrderItemFieldMapping {
  id: string;
  order_id: string;
  product_name?: string;
  product_price?: string;
  quantity?: string;
  line_total?: string;
}

export interface SubscriptionFieldMapping {
  id: string;
  customer_id?: string;
  email?: string;
  status?: string;
  plan?: string;
  started_at?: string;
  expires_at?: string;
  created_at?: string;
}

export interface SpokeTableConfig {
  id: string;
  table_type: 'customers' | 'orders' | 'order_items' | 'subscriptions';
  table_name: string;           // actual table name in the database
  field_mapping: Record<string, string>;  // our_field -> their_column
  enabled: boolean;
}

export interface SpokeConnection {
  id: string;
  name: string;                    // Display name: "ATL Urban Farms"
  supabase_url: string;            // https://xxxxx.supabase.co
  supabase_key: string;            // service_role key — only set in the wizard before save; '' for stored connections (decrypted server-side)
  key_preview?: string;            // masked first-chars preview of the stored key, for display only
  tables: SpokeTableConfig[];      // Multiple tables per connection
  status: 'active' | 'disconnected' | 'error';
  last_tested_at?: string;
  last_error?: string;
  branch_skipped?: boolean;
  created_at: string;
}

export interface PostHogConnection {
  id: string;
  organization_id: string;
  branch_id: string;
  branch_name?: string | null;
  branch_slug?: string | null;
  host_url: string;
  project_id: string;
  api_key_preview: string;
  allowed_events: string[];
  allowed_properties: string[];
  status: 'active' | 'error' | 'disconnected';
  last_successful_query_at?: string | null;
  last_event_at?: string | null;
  last_error?: string | null;
  created_at: string;
  updated_at: string;
}

export interface PostHogSearchTerm {
  term: string;
  searches: number;
  zero_results: number;
}

export type PostHogStorefrontSearch =
  | { status: 'unavailable' }
  | {
    status: 'ready' | 'stale';
    fetched_at: string;
    searches: number;
    zero_results: number;
    weeks: Array<{ week: string; searches: number; zero_results: number }>;
    top_searches: PostHogSearchTerm[];
    top_zero_results: PostHogSearchTerm[];
  };

export interface PostHogAnalyticsSummary {
  storefront_search?: PostHogStorefrontSearch;
  coverage?: { signup: boolean; paid: boolean; ordered_funnel: boolean; note: string; started_at?: string; activity_split?: boolean };
  paid_conversions?: number | null;
  window_days: 7 | 30 | 90;
  active_users: { daily: number; weekly: number; monthly: number };
  sessions: number;
  users: { total_in_window: number; new: number; returning: number };
  lifecycle_funnel: {
    labels?: { signed_up: string; onboarded: string; activated: string };
    conversion_labels?: { signup_to_onboarding: string; onboarding_to_activation: string };
    signed_up: number;
    onboarded: number;
    activated: number;
    signup_to_onboarding_pct: number;
    onboarding_to_activation_pct: number;
  };
  retention: {
    day_7_pct: number;
    day_30_pct: number;
    cohort_7: number;
    retained_7: number;
    cohort_30: number;
    retained_30: number;
  };
  feature_adoption: Array<{ event: string; users: number; events: number }>;
}

export interface PostHogEditionSummary {
  window_days: 7 | 30 | 90;
  brief_editions: Array<{ edition: string; visits: number; views: number; signups: number; applications: number }>;
}

export interface PostHogAnalyticsResult<Summary = PostHogAnalyticsSummary | PostHogEditionSummary> {
  connection_id: string;
  branch_id: string;
  branch_name?: string | null;
  data: Summary;
  fetched_at: string;
  cached: boolean;
  stale: boolean;
  warning?: string;
}

export interface ProfileAddress {
  address?: string;
  city?: string;
  state?: string;
  zip?: string;
  country?: string;
}

export interface FederatedEventRegistration {
  id: string;
  event_id: string;
  name: string;
  email: string;
  status: string;
  amount_paid: number | null;
  quantity: number;
  created_at: string;
  updated_at: string;
  event: {
    id: string;
    title: string;
    event_type?: string | null;
    start_date?: string | null;
    end_date?: string | null;
    start_time?: string | null;
    end_time?: string | null;
    location?: string | null;
    is_active?: boolean | null;
  } | null;
}

export interface NormalizedSpokeProfile {
  id?: string;           // Customer ID for linking to orders
  email: string;
  first_name?: string;
  last_name?: string;
  phone?: string;
  subscribed?: boolean;
  // Profiles only. Null marks a missing preference even when the legacy
  // audience mapper supplies a boolean default for subscribed.
  reported_email_preference?: boolean | null;
  // Rekkrd keeps these preferences separately. `subscribed` is their union for
  // Trellis targeting, while the originals remain available for audit/display.
  email_digest_optin?: boolean;
  email_updates_optin?: boolean;
  created_at?: string;
  referral_source?: string;
  email_notifications?: boolean;
  sms_notifications?: boolean;
  // Customer-auth timestamp when the spoke exposes one. This is deliberately
  // optional because commerce/newsletter-only profiles may have no login.
  last_login_at?: string;
  billing_address?: ProfileAddress;
  shipping_address?: ProfileAddress;
  // Per-subscriber token for the spoke's native newsletter unsubscribe link
  // (e.g. ATL's /functions/v1/newsletter-unsubscribe?token=...). Only present
  // for rows sourced from a spoke's newsletter_subscribers table.
  unsubscribe_token?: string;
  // Human-readable classification tag names carried from the spoke (e.g. ATL's
  // customer_tags: "School Partner", "Potential School Partner", "VIP"). Only
  // present when the connection's customers feed exposes a `tags` column.
  // Segmentable via the 'customer_tags' field (see segmentTypes.ts).
  tags?: string[];
  // ATL event intent remains spoke-owned. These fields are populated by the
  // read-only event_audience gateway and never written into the Hub database.
  event_notice_consent?: boolean;
  event_registrations?: FederatedEventRegistration[];
  event_titles?: string[];
  event_statuses?: string[];
  last_event_registration_at?: string;
  _spoke_id: string;
  _spoke_name: string;
}

export interface ProductPurchase {
  product_name: string;
  total_quantity: number;
  total_spent: number;
  last_purchased_at?: string;
}

export interface ProfileOrderStats {
  ltv: number;              // Lifetime value (sum of order totals)
  order_count: number;      // Number of orders
  last_purchase_at?: string; // Most recent order date
  first_purchase_at?: string; // First order date
  avg_order_value: number;  // LTV / order_count
  products_purchased?: ProductPurchase[];  // Products this customer has bought
}

export interface ProfileSubscription {
  trial_start?: string;
  trial_end?: string;
  provider?: string;
  iap_status?: string;
  iap_current_period_end?: string;
  id: string;
  customer_id?: string;
  email?: string;
  status?: string;
  plan?: string;
  started_at?: string;
  expires_at?: string;
  created_at?: string;
  _spoke_id: string;
  _spoke_name: string;
}

export interface EnrichedProfile extends NormalizedSpokeProfile {
  subscription_records?: ProfileSubscription[];
  collection_record_count?: number;
  collection_count_checked_at?: string;
  order_stats?: ProfileOrderStats;
  metadata?: Record<string, any>;
  _predicted_demographics?: {
    gender: {
      gender: 'male' | 'female' | 'unknown';
      confidence: 'high' | 'medium' | 'low';
      method: string;
      origin?: string;
    };
    age: {
      age_range: string;
      confidence: 'high' | 'medium' | 'low';
      method: string;
    };
  };
}

export interface QueuedTask {
  id: string;
  task_type: 'email_dispatch' | 'ai_generation' | 'social_push';
  payload: any;
  priority: number;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  created_at: string;
  processed_at?: string;
}

export interface FailedSync {
  id: string;
  event_id: string;
  source_site: string;
  raw_payload: any;
  error_message: string;
  retry_count: number;
  created_at: string;
}

export interface ProcessedEvent {
  event_id: string;
  processed_at: string;
}

export interface N8nWebhooks {
  chat: string;      // AI chat/Sage conversations
  workflow: string;  // General workflow automation
}

export interface ApiKeyConfig {
  /** Missing for read-only or unavailable settings. Null means no saved row yet. */
  revision?: string | null;
  active_llm: LlmProvider;
  /** Saved credentials and webhook URLs are represented by status markers only. */
  gemini_api_key: string;
  openai_api_key: string;
  anthropic_api_key: string;
  xai_api_key?: string;
  n8n_webhooks: N8nWebhooks;
  slack_webhook?: string;
  woo_consumer_key: string;
  woo_consumer_secret: string;
  resend_token: string;
  resend_from_address: string;
  twilio_sid: string;
  twilio_token: string;
  manus_api_key?: string;
  manus_model?: string;
}

export type CredentialField = Exclude<keyof ApiKeyConfig,
  'active_llm' | 'resend_from_address' | 'manus_model' | 'revision' | 'n8n_webhooks'
> | 'n8n_webhook_chat' | 'n8n_webhook_workflow';

export interface SettingsUpdate {
  expectedRevision: string | null;
  changes: Partial<Pick<ApiKeyConfig, 'active_llm' | 'resend_from_address' | 'manus_model'>>;
  replacements: Partial<Record<CredentialField, string>>;
}

export type SettingsSaveResult = boolean | 'conflict';

export type TicketStatus = 'open' | 'pending' | 'resolved' | 'closed';
export type TicketPriority = 'low' | 'medium' | 'high' | 'urgent';
export type TicketSource = 'email' | 'voice' | 'chat' | 'web' | 'app' | 'instagram' | 'x' | 'linkedin';
export type Sentiment = 'positive' | 'neutral' | 'negative' | 'frustrated';

export interface Ticket {
  id: string;
  profile_id: string; 
  subject: string;
  description: string;
  status: TicketStatus;
  priority: TicketPriority;
  source: TicketSource;
  sentiment: Sentiment;
  ai_draft?: string;
  ai_confidence?: number; // 0-100
  needs_human_review: boolean;
  transcript?: string;
  created_at: string;
}

export interface Toast {
  id: string;
  message: string;
  type: 'success' | 'error' | 'info';
}

export interface DailyBriefing {
  short_summary: string;
  detailed_analysis: {
    audience_growth: { total: number; trend: string; insight: string };
    campaign_velocity: { active: number; avg_ctr: string; insight: string };
    social_sentiment: { score: number; mood: string; intent_count: number };
    support_load: { open_tickets: number; urgent_count: number; avg_response_time: string };
  };
  last_updated: string;
}

export interface ChatMessage {
  role: 'user' | 'sage';
  content: string;
  timestamp: string;
}

export interface BranchConsentEntry {
  subscribed: boolean;
  paused: boolean;
  updated_at: string;
}

/** JSONB shape: { "atl-urban-farms": { subscribed: true, paused: false, updated_at: "..." } } */
export type BranchConsentMap = Record<string, BranchConsentEntry>;

export interface Profile {
  id: string;
  spoke_uuid?: string; // The specific external ID from a source site
  email: string;
  first_name: string;
  last_name?: string;
  phone?: string;
  avatar_url?: string;
  bio?: string;
  is_subscribed: boolean;
  marketing_pause: boolean;
  tags: string[];
  segments: string[];
  branches: string[];
  branch_consent?: BranchConsentMap; // Per-branch subscription state
  status: 'active' | 'archived' | 'banned' | 'deleted';
  ltv: number;
  // 'unknown' means we have no engagement signal for this address yet (never
  // emailed), which is deliberately distinct from 'critical'. Scoring an
  // un-contacted customer as high churn risk would be as misleading as the
  // hardcoded 'minimal' this replaced.
  churn_risk: 'minimal' | 'moderate' | 'high' | 'critical' | 'unknown';
  last_active?: string;
  last_event_timestamp?: string; // For Version-Based Upserts
  engagement_score?: number | null; // null = not computable yet, render as '—' not 0
  // Per-subscriber token for the spoke's native newsletter unsubscribe link.
  // Carried from the federated fetch so campaign sends can build a real, brand-
  // native unsubscribe URL per recipient.
  unsubscribe_token?: string;
  metadata?: Record<string, any>;
  role?: Role; // For team members: admin, marketer, developer, viewer
}

export interface MarketingEvent {
  id: string;
  profile_id: string; 
  event_type: 'purchase' | 'signup' | 'check-in' | 'social_intent' | 'support_ticket' | string;
  source: 'woo' | 'app' | 'local' | 'instagram' | 'x' | 'linkedin' | 'reddit' | 'twilio' | 'email' | string;
  payload: Record<string, any>;
  created_at: string;
}

export type LeadStage = 'new' | 'contacted' | 'qualified' | 'proposal' | 'won' | 'lost';

export interface LeadPipeline {
  id: string;
  branch_id: string;
  name: string;
  stages: LeadStage[];
  created_at: string;
  updated_at: string;
}

export interface LeadProfile {
  first_name: string;
  last_name: string;
  email: string;
  phone?: string | null;
  tags?: string[];
  is_subscribed?: boolean;
  marketing_pause?: boolean;
}

export interface Lead {
  id: string;
  profile_id: string;
  branch_id: string;
  pipeline_id: string;
  stage: string;
  source: string;
  inquiry_text: string | null;
  estimated_value: number | null;
  status: 'open' | 'won' | 'lost' | 'recycled';
  next_action_at: string | null;
  assigned_to: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  profile?: LeadProfile | null;
}

export interface NewLeadInput {
  first_name: string;
  last_name: string;
  email: string;
  phone?: string;
  source: string;
  inquiry_text?: string;
  estimated_value?: number;
  notes?: string;
  branch_id: string;
  pipeline_id: string;
}

export type LeadActivityType =
  | 'lead_created'
  | 'lead_stage_change'
  | 'lead_note'
  | 'lead_call'
  | 'lead_email'
  | 'lead_reply'
  | 'lead_meeting'
  | 'lead_quote'
  | 'lead_converted';

export interface TimelineEntry {
  id: string;
  profile_id: string;
  event_type: LeadActivityType;
  source: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface LeadEmailEligibility {
  hardBlocked: boolean;
  hardBlockReasons: string[];
  marketingUnsubscribed: boolean;
  fieldsChecked: Array<'profiles.is_subscribed' | 'profiles.marketing_pause' | 'email_suppressions.reason'>;
}

export type LeadSequenceMode = 'approval' | 'automatic';
export type LeadSequenceStatus = 'active' | 'awaiting_approval' | 'paused' | 'completed' | 'exited';

export interface LeadEmailSequenceStep {
  id: string;
  step_number: number;
  delay_days: number;
  name: string;
  subject_template: string;
  template_key: string;
}

export interface LeadEmailMessage {
  id: string;
  enrollment_id: string | null;
  step_id: string | null;
  direction: 'outbound' | 'inbound';
  status: string;
  subject: string;
  resend_email_id: string | null;
  body_preview: string | null;
  created_at: string;
  sent_at: string | null;
  provider_event_at: string | null;
  last_error: string | null;
}

export interface LeadEmailSequenceEnrollment {
  id: string;
  sequence_id: string;
  lead_id: string;
  profile_id: string;
  mode: LeadSequenceMode;
  status: LeadSequenceStatus;
  next_step_number: number;
  next_run_at: string | null;
  exit_reason: string | null;
  started_at: string;
  completed_at: string | null;
  sequence: { id: string; name: string; slug: string };
  steps: LeadEmailSequenceStep[];
  messages: LeadEmailMessage[];
}

export type TaskType = 'copywriting' | 'design' | 'audience' | 'technical' | 'analysis' | 'social';

export interface AuditLogEntry {
  action: string;
  timestamp: string;
  user: string;
}

export interface MarketingTask {
  id: string;
  title: string;
  description: string;
  status: 'pending' | 'in-progress' | 'completed' | 'archived';
  priority: 'low' | 'medium' | 'high';
  type: TaskType;
  due_date: string;
  audit_log?: AuditLogEntry[];
}

export type ViewState = 'autopilot' | 'project-rooms' | 'sweetwater-leads' | 'dashboard' | 'profiles' | 'leads' | 'prospecting' | 'segments' | 'intelligence' | 'branches' | 'automations' | 'tasks' | 'email-preview' | 'dev-tools' | 'campaign-builder' | 'campaigns' | 'social-hub' | 'content-intelligence' | 'brand-intelligence' | 'settings' | 'support-hub' | 'reports' | 'knowledge-base' | 'help-center' | 'team' | 'user-profile' | 'platform-wizard' | 'marketing-wizard' | 'marketing-brands' | 'reddit-growth' | 'video-ad-lab' | 'media-generation' | 'motion-posts' | 'promo-studio' | 'trellis-studio' | 'studio-albums' | 'trellis-episodes' | 'clip-studio' | 'transcriptions' | 'ad-performance' | 'post-scheduler' | 'card-studio' | 'post-performance';

export interface TranscriptionSegment {
  id?: string;
  speaker?: string;
  start: number;
  end: number;
  text: string;
}

export interface TranscriptionWord {
  text: string;
  start: number;
  end: number;
}

export interface TranscriptionJob {
  id: string;
  created_by: string;
  title: string;
  original_filename: string;
  storage_bucket: string;
  storage_path: string;
  mime_type: string;
  file_size_bytes: number;
  mode: 'standard' | 'diarized';
  provider: 'openai' | 'elevenlabs' | 'gemini';
  model: string;
  language: string | null;
  status: 'uploaded' | 'processing' | 'completed' | 'failed' | 'cancelled';
  transcript_text: string | null;
  segments: TranscriptionSegment[];
  words: TranscriptionWord[];
  duration_seconds: number | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface StudioAlbum {
  id: string;
  organization_id: string;
  created_by: string;
  title: string;
  artist_name: string;
  description: string | null;
  genre: string | null;
  mood: string | null;
  era: string | null;
  theme: string | null;
  style_preset_id: string | null;
  style_profile: Record<string, unknown>;
  vocal_direction: string;
  target_duration_seconds: number;
  actual_duration_seconds: number | null;
  status: string;
  music_generation_status: string;
  master_status: string;
  artwork_status: string;
  video_status: string;
  metadata_status: string;
  publishing_status: string;
  release_subtitle: string | null;
  series_name: string | null;
  subgenre: string | null;
  short_description: string | null;
  credits: string | null;
  ai_disclosure: string | null;
  copyright_note: string | null;
  catalog_number: string | null;
  release_identity_status: 'not_started' | 'draft' | 'approved';
  created_at: string;
  updated_at: string;
}

export interface StudioTrack {
  id: string;
  album_id: string;
  track_number: number;
  title: string;
  prompt: string | null;
  duration_seconds: number | null;
  review_status: 'planned' | 'generated' | 'pending_review' | 'approved' | 'rejected' | 'regenerating' | 'locked' | 'failed';
  included_in_master: boolean;
  rejection_reason: string | null;
  narrative_purpose?: string | null;
  energy?: number | null;
  legacy_generation_id?: string | null;
  studio_asset_id?: string | null;
  audio_url?: string | null;
}

export interface StudioMaster {
  status: 'not_started' | 'queued' | 'processing' | 'pending_review' | 'approved' | 'failed';
  audio_url?: string | null;
  duration_seconds?: number | null;
  error_message?: string | null;
}

export interface StudioVideo {
  status: 'not_started' | 'queued' | 'processing' | 'pending_review' | 'approved' | 'failed';
  video_url?: string | null;
  duration_seconds?: number | null;
  progress?: number | null;
  stage?: string | null;
  message?: string | null;
  error_message?: string | null;
  asset_id?: string | null;
  artwork_layout?: string | null;
}

export interface StudioPublication {
  id: string;
  album_id: string;
  youtube_account_id: string | null;
  platform: 'youtube';
  status: 'draft' | 'ready' | 'submitting' | 'live' | 'failed' | 'cancelled';
  title: string;
  description: string;
  tags: string[];
  chapters: Array<{ time: string; title: string }>;
  visibility: 'private' | 'unlisted' | 'public';
  made_for_kids: boolean;
  scheduled_for: string | null;
  external_id: string | null;
  external_url: string | null;
  error_message: string | null;
  submitted_at: string | null;
  published_at: string | null;
}

export type StudioPublicationDraft = Pick<StudioPublication, 'title' | 'description' | 'tags' | 'visibility' | 'made_for_kids' | 'scheduled_for'>;

export interface StudioReleaseIdentity {
  release_subtitle: string;
  series_name: string;
  subgenre: string;
  short_description: string;
  credits: string;
  ai_disclosure: string;
  copyright_note: string;
  catalog_number: string;
}

export interface StudioCoverConcept { id: string; version: number; image_url?: string | null; metadata_json?: { selection_status?: 'unselected' | 'selected' | 'approved'; direction?: string; role?: string; source_asset_id?: string; approved_cover_asset_id?: string; aspect_ratio?: string; enhancement_direction?: string; typography?: { title?: string; subtitle?: string; series?: string; treatment?: string; vintage_border?: boolean; title_color?: string; title_font?: string; subtitle_color?: string; subtitle_font?: string; series_color?: string; series_font?: string; text_v?: string; text_h?: string } }; }

export interface TrellisReport {
  id: string;
  name: string;
  type: 'system' | 'custom';
  metrics: string[];
  spokes: string[];
  // Only set once a report has actually been generated — never seed these with
  // placeholder values, they are surfaced to users as real generation history.
  created_at?: string;
  last_generated?: string;
  status?: 'ready' | 'generating';
}

export type EmailModule = 'hero' | 'intro' | 'events' | 'products' | 'app_promo' | 'social_proof' | 'footer';

export interface FooterConfig {
  style: 'minimal' | 'corporate' | 'social' | 'marketing';
  showSocial: boolean;
  platforms: ('instagram' | 'x' | 'facebook' | 'tiktok')[];
  address: string;
  legalDisclaimer: string;
}

export interface DraftPost {
  id: string;
  branch_id?: string;
  base_content: string;
  versions: Record<string, string>;
  image_urls?: string[];
  /** Media imported into Social Studio. image_urls is retained for older drafts. */
  media_urls?: string[];
  media_type?: 'image' | 'video' | 'carousel';
  status: 'drafting' | 'approved' | 'scheduled' | 'published' | 'archived';
  created_at: string;
  scheduled_for?: string;
  published_at?: string;
  publish_results?: PlatformPublishResult[];
  approval_status?: ApprovalStatus;
  approval_note?: string;
  approved_by?: string;
  compliance_score?: number;
}

export type SignalStatus = 'new' | 'reviewed' | 'actioned' | 'dismissed';
export type IntentType = 'buying_intent' | 'support_request' | 'brand_mention' | 'engagement' | 'complaint' | 'partnership' | 'spam';

export interface SocialActivity {
  id: string;
  platform: SocialPlatform;
  username: string;
  content: string;
  intent_type: IntentType;
  confidence: number;
  branch_id?: string;
  matched_profile_id?: string;
  profile_matched: boolean;
  source_post_id?: string;
  source_post_url?: string;
  status: SignalStatus;
  created_at: string;
  actioned_at?: string;
}

// Profile.metadata.social_handles convention:
// { instagram: 'garden_guru_99', x: 'gardenguruX', linkedin: 'jane-gardener-123' }

// ═══════════════════════════════════════════════════════════════
// SOCIAL DISTRIBUTION ENGINE
// ═══════════════════════════════════════════════════════════════

export type SocialPlatform = 'instagram' | 'x' | 'linkedin' | 'facebook' | 'tiktok' | 'youtube';

export interface SocialAccount {
  id?: string;
  branch_id?: string;
  platform: SocialPlatform;
  external_account_id?: string;
  handle: string;
  display_name?: string;
  profile_url?: string;
  purpose?: string;
  is_primary?: boolean;
  status?: 'registered' | 'pending' | 'active' | 'error' | 'revoked';
  metadata?: Record<string, unknown>;
  created_at?: string;
  updated_at?: string;
  is_connected: boolean;
}

/** Supabase-backed registry shape: branchId → public social account identities */
export type BranchSocialAccountsMap = Record<string, SocialAccount[]>;

/** Non-sensitive connection status returned by Supabase RPC */
export interface SocialConnectionStatus {
  credential_id?: string;
  branch_social_account_id?: string;
  platform: SocialPlatform;
  is_connected: boolean;
  platform_user_id?: string;
  platform_username?: string;
  connected_at?: string;
  // Whether the App Secret is stored (the boolean only, never the secret). A
  // Reconnect launched without it dead-ends at the OAuth callback, so the UI
  // uses this to route into the credential step instead.
  has_app_secret?: boolean;
}

/** Per-platform result after a publish attempt */
export interface PlatformPublishResult {
  platform: SocialPlatform;
  success: boolean;
  post_id?: string;
  post_url?: string;
  error?: string;
}

/** Aggregate result from publishToSocial */
export interface PublishResult {
  success: boolean;
  results: PlatformPublishResult[];
  error?: string;
}

// ═══════════════════════════════════════════════════════════════
// CROSS-CHANNEL CAMPAIGN ORCHESTRATION (Phase 5)
// ═══════════════════════════════════════════════════════════════

export type CampaignChannel = 'email' | 'instagram' | 'x' | 'linkedin' | 'sms';

export interface ChannelContent {
  channel: CampaignChannel;
  enabled: boolean;
  content: string;
  template?: string;
  media_urls?: string[];
  char_limit?: number;
}

export interface CampaignTimingRule {
  channel: CampaignChannel;
  delay_hours: number;
  condition?: {
    type: 'no_open' | 'no_click' | 'no_purchase' | 'always';
    reference_channel: CampaignChannel;
    window_hours: number;
  };
}

export interface ChannelDeployResult {
  channel: CampaignChannel;
  status: 'success' | 'failed' | 'skipped' | 'pending';
  post_id?: string;
  error?: string;
  recipients?: number;
}

export interface DeployedCampaign {
  id: string;
  name: string;
  date: string;
  reach: number;
  channels: ChannelDeployResult[];
}

// === REDDIT ADS WORKSPACE (Phase 1: local campaign orchestration) ===
// These are Trellis intent values, not Reddit API enums. The deployment adapter
// owns provider-specific mappings so API enum migrations do not corrupt drafts.
export type RedditAdObjective = 'awareness' | 'traffic' | 'conversions' | 'video_views';
export type RedditAdFormat = 'image' | 'video' | 'carousel';
export type RedditAdCampaignStatus =
  | 'draft'
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'exported'
  | 'deployed'
  | 'failed';

export interface RedditAdVariant {
  id: string;
  name: string;
  format: RedditAdFormat;
  headline: string;
  body: string;
  callToAction: string;
  landingUrl: string;
  assetUrl?: string;
}

export interface RedditAdDeployment {
  provider: 'reddit';
  campaignId: string;
  adGroupId: string;
  adIds: string[];
  deployedAt: string;
}

export interface RedditAdCampaign {
  id: string;
  name: string;
  branchSlug: string;
  objective: RedditAdObjective;
  status: RedditAdCampaignStatus;
  dailyBudgetUsd: number;
  startAt: string;
  endAt: string;
  communityTargets: string[];
  locationTargets: string[];
  conversionPixelId?: string;
  variants: RedditAdVariant[];
  createdAt: string;
  updatedAt: string;
  submittedAt?: string;
  approvedAt?: string;
  exportedAt?: string;
  deployment?: RedditAdDeployment;
  lastError?: string;
}

export type RedditAdStrategyStatus = 'draft' | 'generated' | 'approved';

export interface RedditAdStrategyCreative {
  headline: string;
  body: string;
  callToAction: string;
  angle: string;
}

export interface RedditAdStrategy {
  id: string;
  branchSlug: string;
  status: RedditAdStrategyStatus;
  productName: string;
  productEvidence: string;
  websiteUrl: string;
  offerName: string;
  rationale: string;
  objective: RedditAdObjective;
  landingPageUrl: string;
  targetAudience: string;
  communityTargets: string[];
  locationTargets: string[];
  recommendedDailyBudgetUsd: number;
  creatives: RedditAdStrategyCreative[];
  risks: string[];
  assumptions: string[];
  createdAt: string;
  updatedAt: string;
  generatedAt?: string;
  approvedAt?: string;
}

// === CONTENT CALENDAR & BRAND GOVERNANCE ===

export type ApprovalStatus = 'draft' | 'pending_review' | 'approved' | 'rejected';

export interface CalendarEvent {
  id: string;
  type: 'social_post' | 'campaign_channel' | 'email_blast';
  branch_id: string;
  branch_name: string;
  branch_color: string;
  channel: CampaignChannel;
  title: string;
  content_preview?: string;
  scheduled_for: string;
  status: ApprovalStatus | 'scheduled' | 'published' | 'failed';
  source: 'social_hub' | 'campaign_builder';
  source_id: string;
}

export interface ComplianceCheck {
  category: 'tone' | 'competitor_mentions' | 'compliance_disclaimers' | 'sensitivity' | 'brand_consistency';
  status: 'pass' | 'warning' | 'fail';
  message: string;
  suggestion?: string;
}

export interface ComplianceResult {
  overall_score: number;
  status: 'approved' | 'warning' | 'blocked';
  checks: ComplianceCheck[];
  audited_at: string;
}

export interface KnowledgeDoc {
  id: string;
  title: string;
  content: string;
  category: string;
  sites: string[];
  status: 'indexed' | 'stale';
  last_updated: string;
  author: string;
}

export interface FAQ {
  id: string;
  question: string;
  answer: string;
  category: string;
  sites: string[];
  last_updated: string;
  status: 'indexed' | 'stale';
}

export interface Branch {
  id: string;
  name: string;
  slug: string;
  type: 'internal' | 'external';
  logo_url?: string;
  primary_color: string;
  secondary_color: string;
  accent_color: string;
  font_family: string;
  tagline?: string;
  tone: string;
  brand_keywords?: string[];
  // Standing call to action appended to every generated social caption for this
  // brand — Instagram captions can't hold links, so this carries "link in bio".
  default_cta?: string;
  website_url?: string;
  contact_email?: string;
  description?: string;
  is_active: boolean;
  default_from_name?: string;
  default_reply_to?: string;
  resend_from_address?: string;
  spoke_connection_id?: string | null;
  created_at: string;
  updated_at: string;
}

// ═══════════════════════════════════════════════════════════════
// BRAND INTELLIGENCE (Pomelli-style Brand DNA)
// ═══════════════════════════════════════════════════════════════

export interface BrandColorPalette {
  primary: string;
  secondary: string;
  accent: string;
  neutral: string;
  // Additional brand/marketing colors beyond the 4 core roles. Optional so
  // existing records (and every consumer that reads only the named roles) keep
  // working unchanged. Populated by the CSS sweep's leftover colors and by hand.
  extra?: string[];
}

export interface BrandTypography {
  heading: string;
  body: string;
}

export interface BrandIdentity {
  id: string;
  branch_id: string;
  name: string;
  tagline: string;
  mission: string;
  values: string[];
  target_audience: string;
  voice: string;
  website_url?: string;
  screenshot_url?: string;
  color_palette: BrandColorPalette;
  typography: BrandTypography;
  image_prompt: string;
  marketing_hooks: string[];
  site_preview_description?: string;
  extracted_images?: string[];
  // Per-brand unsubscribe URL template used to fill {{unsubscribe_url}} in
  // emails. Put {{token}} where the recipient's unsubscribe_token goes, e.g.
  // https://<spoke>.supabase.co/functions/v1/newsletter-unsubscribe?token={{token}}
  unsubscribe_url?: string;
  status: 'draft' | 'active' | 'archived';
  created_at: string;
  updated_at: string;
}

export interface GeneratedBrandAsset {
  id: string;
  brand_id: string;
  type: 'logo' | 'social' | 'banner' | 'mockup';
  platform?: 'Instagram' | 'LinkedIn' | 'TikTok' | 'Facebook' | 'X';
  url: string;
  prompt_used?: string;
  aspect_ratio: '1:1' | '16:9' | '9:16' | '4:5';
  created_at: string;
}

export interface EmailTemplate {
  id: string;
  organization_id: string;
  branch_id: string;
  brand_identity_id?: string;
  name: string;
  description?: string;
  thumbnail_url?: string;
  html_body: string;
  design_json?: any; // Unlayer visual-editor design; source of truth for re-editing. html_body is the rendered send-time HTML.
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export type BrandAnalysisState =
  | 'idle'
  | 'analyzing_site'
  | 'generating_strategy'
  | 'generating_visuals'
  | 'results'
  | 'error';

export interface SavedConnection {
  id: string;
  name: string;
  type: 'mailchimp' | 'supabase';
  icon_type: 'mail' | 'database' | 'file';
  last_used: string;
  is_favorite: boolean;
  config?: Record<string, any>;
  status: 'connected' | 'disconnected' | 'error';
  profile_count?: number;
}

// ═══════════════════════════════════════════════════════════════
// BRANCH STATS (Shared computation layer for Branch Command Center)
// ═══════════════════════════════════════════════════════════════

export interface SpokeStats {
  spokeId: string;
  spokeName: string;
  supabaseUrl: string;
  connectionStatus: 'active' | 'disconnected' | 'error';
  lastTestedAt?: string;
  lastError?: string;

  profileCount: number;
  subscribedCount: number;
  unsubscribedCount: number;

  totalRevenue: number;
  totalOrders: number;
  avgOrderValue: number;
  avgLTV: number;
  repeatBuyerCount: number;
  oneTimeBuyerCount: number;
  profilesWithOrders: number;
  profilesWithoutOrders: number;
  vipCount: number;

  activeIn90Days: number;
  dormantCount: number;

  genderDistribution: { male: number; female: number; unknown: number };
  ageDistribution: Record<string, number>;

  topProducts: Array<{ name: string; revenue: number; quantity: number; buyers: number }>;
}

export interface BranchStatsResult {
  enrichedProfiles: EnrichedProfile[];

  spokeStats: Record<string, SpokeStats>;
  spokeStatsList: SpokeStats[];

  totals: {
    profiles: number;
    revenue: number;
    orders: number;
    avgOrderValue: number;
    avgLTV: number;
    subscribedCount: number;
    unsubscribedCount: number;
    vipCount: number;
    repeatBuyers: number;
    activeIn90Days: number;
    profilesWithOrders: number;
  };

  // Branches with no spoke database, whose subscribers live Hub-side in
  // profiles.branches. Surfaced as pseudo-spokes (`hub:<slug>`) so they can be
  // picked as a data source alongside real connections.
  hubSources: { id: string; name: string; slug: string }[];

  isLoading: boolean;
  errors: string[];
  lastFetchedAt: string | null;

  refresh: () => Promise<void>;
}

export interface MergedBranch {
  branchId: string | null;
  spokeConnectionId: string | null;

  name: string;
  slug: string | null;
  type: 'internal' | 'external' | null;
  logoUrl: string | null;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  websiteUrl: string | null;
  tagline: string | null;
  tone: string | null;
  fontFamily: string | null;

  connection: SpokeConnection | null;
  branch: Branch | null;
  brandIdentity: BrandIdentity | null;
  stats: SpokeStats | null;

  linkStatus: 'linked' | 'connection-only' | 'branch-only';
}

// ═══════════════════════════════════════════════════════════════
// MARKETING WIZARD & BRAND ENGINE
// ═══════════════════════════════════════════════════════════════

export interface MarketingBrand {
  id: string;
  branch_id: string;
  brand_identity_id?: string;
  name: string;
  industry?: string;
  description?: string;
  target_audience?: string;
  tone?: string;
  value_proposition?: string;
  primary_color: string;
  logo_url?: string;
  website_url?: string;
  legal_name?: string;
  contact_email?: string;
  contact_phone?: string;
  address_line_1?: string;
  address_line_2?: string;
  city?: string;
  state_region?: string;
  postal_code?: string;
  country_code: string;
  keywords: string[];
  competitors: string[];
  metadata: Record<string, any>;
  created_at: string;
  updated_at: string;
}

export interface MarketingWizardState {
  brand_id: string;
  objective: 'lead_generation' | 'product_launch' | 'awareness';
  product_description: string;
  target_segments: string[];
  positioning?: PositioningResult;
  lead_magnet?: LeadMagnetResult;
  ad_copy?: AdCopyBundle;
  email_sequence?: EmailSequenceResult;
  wizard_step: number;
  last_saved_at: string;
}

export interface PositioningResult {
  statement: string;
  differentiators: string[];
  competitive_analysis: CompetitorAnalysis[];
  market_gap: string;
  unique_angle: string;
}

export interface CompetitorAnalysis {
  name: string;
  strengths: string[];
  weaknesses: string[];
  positioning: string;
}

export interface LeadMagnetResult {
  title: string;
  subtitle: string;
  type: 'ebook' | 'checklist' | 'playbook' | 'guide';
  outline: LeadMagnetChapter[];
  content_markdown: string;
}

export interface LeadMagnetChapter {
  title: string;
  description: string;
  key_points: string[];
}

export interface AdCopyBundle {
  google_search: AdVariation[];
  linkedin: AdVariation[];
  meta: AdVariation[];
  x: AdVariation[];
}

export interface AdVariation {
  headline: string;
  body: string;
  cta: string;
  platform_notes?: string;
}

export interface EmailSequenceResult {
  emails: NurtureEmail[];
  strategy_notes: string;
}

export interface NurtureEmail {
  sequence_number: number;
  delay_days: number;
  subject: string;
  preview_text: string;
  body_markdown: string;
  cta_text: string;
  cta_url_placeholder: string;
}

export interface MarketingGenerationLog {
  id: string;
  campaign_id?: string;
  brand_id?: string;
  branch_id?: string;
  generation_type: 'positioning' | 'lead_magnet_outline' | 'lead_magnet_content' | 'ad_copy' | 'email_sequence' | 'competitive_analysis';
  provider: string;
  model: string;
  prompt_hash?: string;
  input_tokens?: number;
  output_tokens?: number;
  cost_estimate?: number;
  duration_ms?: number;
  status: 'pending' | 'completed' | 'failed' | 'cached';
  output: Record<string, any>;
  error?: string;
  created_at: string;
}

// ─── Video Ad Lab ───

export type VideoAdStatus = 'queued' | 'generating_script' | 'generating_frame' | 'awaiting_approval' | 'rendering' | 'generating_face' | 'generating_audio' | 'generating_video' | 'completed' | 'failed' | 'cancelled' | 'publishing' | 'published';

export type VideoAdFormat = 'video' | 'static' | 'carousel';

export interface CreativeStudioIdea {
  id: string;
  title: string;
  hook: string;
  brief: string;
  rationale: string;
  format: VideoAdFormat;
}

export interface CreativeStudioIdeaContext {
  format: VideoAdFormat;
  branch: string;
  name: string;
  summary: string;
  audience: string;
  voice: string;
  website: string;
  hooks: string[];
  historyAvailable: boolean;
  recent: { title: string; format: VideoAdFormat; status: string; createdAt: string; brief: string }[];
}

export interface VideoAdConfig {
  branch: string;
  product_description: string;
  target_segment: string;
  tone: string;
  cta: string;
  actor_style: string;
  actor_gender: 'male' | 'female';
  voice_style: string;
  video_duration: 5 | 10;
  pipeline: 'talking_head' | 'full_scene';
  platform: 'general' | 'tiktok' | 'instagram_reels' | 'youtube_shorts';
}

export interface VideoAdJob {
  id: string;
  archived_at?: string | null;
  campaign_id: string | null;
  branch: string;
  script: string | null;
  actor_prompt: string | null;
  voice_id: string | null;
  voice_style: string | null;
  target_segment: string | null;
  platform: string | null;
  status: VideoAdStatus;
  progress: number;
  face_image_url: string | null;
  audio_url: string | null;
  video_url: string | null;
  thumbnail_url: string | null;
  duration_seconds: number | null;
  cost_estimate: number | null;
  error_message: string | null;
  retry_count: number;
  created_at: string;
  completed_at: string | null;
  created_by: string | null;
  publish_status: string | null;
  scheduled_for: string | null;
  format?: VideoAdFormat;
  media_urls?: string[];
  caption?: string;
  frame_url?: string;
  frame_prompt?: string;
  frame_attempt?: number;
  frame_approved_at?: string;
  setting?: string;
  actor_gender?: string;
  actor_style?: string;
  aspect_ratio?: string;
  pipeline?: string;
  // The original webhook body, kept so a job can be regenerated as-is.
  request_payload?: Record<string, any>;
  revision_of?: string;
  revision_notes?: string;
  // Real-text overlay: the generated image stays clean (no AI-drawn text) and
  // the headline is composited on top in the actual brand font.
  overlay_config?: TextOverlayConfig;
  composite_url?: string;
  // Which models actually produced this creative — provenance for comparing
  // performance across model changes.
  image_model?: string;
  text_model?: string;
}

// Editable text layer drawn over a generated image. Positions are fractions of
// the image (0-1) so a config survives any output resolution.
export interface TextOverlayLayer {
  id: string;
  text: string;
  x: number;
  y: number;
  widthPct: number;
  fontSize: number;
  fontFamily: string;
  fontWeight: number;
  color: string;
  align: 'left' | 'center' | 'right';
  lineHeight: number;
  letterSpacing: number;
  uppercase: boolean;
  shadow: boolean;
}

export interface TextOverlayConfig {
  layers: TextOverlayLayer[];
  scrim?: 'none' | 'bottom' | 'top' | 'full';
}

// ─── Designed post cards ────────────────────────────────────────────
// Some posts are layouts, not photographs — a verse on a gradient, a
// typographic statement, a grid. Image models can't render text or lay out
// a grid reliably, so these are DRAWN from data instead of generated: an AI
// "creative director" writes the concept, a renderer builds the PNG.
export type CardTemplate =
  | 'verse' | 'statement' | 'grid' | 'editorial'
  // Added to break the sameness of the original four (all no-scripture
  // generations were landing on statement/grid/editorial). These are
  // structurally different layouts, not restyled statements:
  | 'list'          // numbered 1/2/3 listicle — reuses heading + bullets
  | 'conversation'  // text-message bubbles — uses messages[]
  | 'stat'          // one giant number/word + context — uses statValue/statUnit
  | 'quote';        // framed pull-quote — reuses statement + attribution

// One line of a conversation card. `side` is which edge the bubble hugs:
// 'left' reads as the other party, 'right' as the brand/answer.
export interface CardMessage {
  side: 'left' | 'right';
  text: string;
}

// ─── Per-brand card style ────────────────────────────────────────────
// Three ORTHOGONAL policies. A brand sets all three independently — do NOT
// collapse them into a single locked/expressive flag: a brand can be
// locked-palette + open-templates, or ranged-palette + restricted, etc. The
// axes don't bundle.

// The renderer spends two font roles, not one: `display` is the voice face
// (headlines, statement, wordmark, verse body, the big stat figure); `label`
// is the UI face (eyebrow, tracked footer caps, bullet text, references, grid
// labels, stat unit). Rekkrd = serif display + mono label; that mono on the
// labels is half of what makes it read as Rekkrd.
export interface BrandFontPairing {
  display: string;
  label: string;
}

// Palette adherence. A `locked` palette is applied VERBATIM by normalizeConcept
// (the scripture pattern: the model may still emit a palette, it's just thrown
// away) — and it is NOT run through contrast repair, because a locked palette
// is by definition already vetted. `surface` is an optional one-step-up tile
// color the current renderer does not yet consume (grid cells derive their fill
// from text-alpha) — carried here so the seed can hold the real value ahead of
// the accent/surface renderer work.
export type BrandPalettePolicy =
  | { mode: 'locked'; bg1: string; bg2?: string; text: string; muted: string; accent: string; surface?: string }
  | { mode: 'expressive'; guidance?: string };

// Layout adherence. `restricted` narrows which templates a brand may use —
// independent of palette policy. Rekkrd is restricted (its accent-heavy
// templates would spend orange everywhere); Rejoice is open (its range is the
// point). Enforced in the prompt AND in normalizeConcept as belt-and-braces.
export type BrandTemplatePolicy =
  | { mode: 'open' }
  | { mode: 'restricted'; allowed: CardTemplate[] };

export interface BrandCardStyle {
  fontPairing?: BrandFontPairing;
  palettePolicy?: BrandPalettePolicy;
  templatePolicy?: BrandTemplatePolicy;
}

export interface CardPalette {
  bg1: string;        // background / gradient start
  bg2?: string;       // gradient end; flat fill when omitted
  text: string;       // primary text
  muted: string;      // secondary text
  accent: string;     // emphasis, highlighted grid cell, rules
}

// One row of an editorial card's feature list: an icon, a line of text, and an
// optional fragment within it to emphasise.
export interface CardBullet {
  text: string;
  emphasis?: string;
  icon?: 'heart' | 'book' | 'leaf' | 'sparkle' | 'check' | 'sun';
}

export interface CardConcept {
  id: string;
  template: CardTemplate;
  creativeDirectionId?: string; // shared brand art direction used across channel renderers
  palette: CardPalette;
  eyebrow: string;          // small tracked label, e.g. "FOR WHEN YOU FEEL ANXIOUS"
  logoText: string;         // brand mark line
  caption: string;          // the Instagram caption that ships with it
  // verse
  body?: string;
  reference?: string;       // "Philippians 4:6 · NIV"
  // statement
  statement?: string;
  statementEmphasis?: string;
  subline?: string;
  // grid
  heading?: string;
  items?: string[];
  highlightIndex?: number;
  footnote?: string;
  // editorial — a structured layout drawn OVER a photograph, rather than over a
  // flat or gradient fill. The layout engine is the same; only the backdrop and
  // the extra zones differ.
  backgroundUrl?: string;   // the photo the layout sits on
  wordmark?: string;        // brand mark line, set larger than logoText
  wordmarkSubtitle?: string;// small tracked line under the wordmark
  bullets?: CardBullet[];   // icon + text feature rows
  footer?: string;          // tracked caps line in a footer band
  scrimStrength?: number;   // 0-1, how strongly to wash the photo for legibility

  // list — a numbered listicle. Reuses `heading` for the title and `bullets`
  // for the items (drawn with numbers instead of icons); `footnote` optional.
  // conversation
  messages?: CardMessage[];
  // stat — one oversized figure with a unit and a line of context below.
  statValue?: string;       // the big figure, e.g. "5" or "3am"
  statUnit?: string;        // small tracked label under it, e.g. "MINUTES"
  // quote — reuses `statement` (+ statementEmphasis) for the quotation.
  attribution?: string;     // "— REJOICE" or a speaker

  // Per-concept resolved font pairing, stamped from the brand's card style at
  // generate time. The renderer points its display/label roles at these for
  // the duration of the draw; absent → the default serif/sans.
  fonts?: BrandFontPairing;

  // provenance
  rationale?: string;       // why this concept, for the human reviewing it
  model?: string;
}

// ─── Trellis Studio (AI music generation) ───────────────────────────
export type MusicGenerationStatus =
  | 'queued' | 'generating' | 'completed' | 'failed' | 'archived';

export interface MusicGeneration {
  id: string;
  campaign_id: string | null;
  branch: string;
  created_by: string | null;
  title: string;
  prompt: string;
  final_prompt: string | null;
  genre: string | null;
  mood: string | null;
  vocal_style: string | null;
  duration_seconds: number | null;
  provider: string;
  model: string | null;
  status: MusicGenerationStatus;
  progress: number;
  error_message: string | null;
  retry_count: number;
  storage_bucket: string | null;
  storage_path: string | null;
  audio_url: string | null;
  audio_mime_type: string | null;
  file_size_bytes: number | null;
  cost_estimate: number | null;
  generation_started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

// ─── Motion Posts (still image → AI motion → Rekkrd audio → Reel) ───
export type MotionPostStatus =
  | 'queued' | 'generating' | 'mixing' | 'ready' | 'failed'
  | 'publishing' | 'published' | 'cancelled';

export type MotionPostAudioSourceType = 'studio_track' | 'studio_master' | 'music_generation';

export interface MotionPostAudioOption {
  id: string;
  source_type: MotionPostAudioSourceType;
  title: string;
  artist?: string | null;
  duration_seconds?: number | null;
  audio_url: string;
}

export interface MotionPostJob {
  id: string;
  organization_id: string;
  created_by: string;
  branch_id: string | null;
  branch_slug: string;
  title: string;
  prompt: string;
  provider: 'xai';
  model: string;
  duration_seconds: number;
  aspect_ratio: '9:16';
  resolution: '480p' | '720p' | '1080p';
  status: MotionPostStatus;
  progress: number;
  source_bucket: string;
  source_path: string;
  source_url: string | null;
  provider_request_id: string | null;
  generated_video_url: string | null;
  audio_source_type: MotionPostAudioSourceType | null;
  audio_source_id: string | null;
  audio_title: string | null;
  audio_url: string | null;
  audio_start_seconds: number;
  caption: string | null;
  output_bucket: string;
  output_path: string | null;
  output_url: string | null;
  cost_estimate: number;
  cost_actual: number | null;
  error_message: string | null;
  published_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  latest_finish?: MotionPostFinishingJob | null;
  latest_publication?: ScheduledPost | null;
}

export type MotionPostFinishingStatus =
  | 'queued' | 'running' | 'succeeded' | 'failed' | 'cancel_requested' | 'cancelled';

export interface MotionPostFinishingJob {
  id: string;
  motion_post_job_id: string;
  created_by: string;
  status: MotionPostFinishingStatus;
  progress: number;
  text_cues: MediaTextCue[];
  style: MediaTextStyle;
  source_bucket: string;
  source_path: string;
  output_bucket: string;
  output_path: string | null;
  output_url: string | null;
  attempts: number;
  max_attempts: number;
  error_message: string | null;
  queued_at: string;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MusicGenConfig {
  branch: string;
  title: string;
  prompt: string;
  genre?: string;
  mood?: string;
  vocal_style?: string;
  duration_seconds?: number;
}

// ─── Trellis Sessions (multi-track music sessions → stitched master) ─
export type SessionStatus =
  | 'draft' | 'planning' | 'planned' | 'generating' | 'review' | 'stitching' | 'ready' | 'failed' | 'archived';
export type TrackStatus = 'planned' | 'queued' | 'generating' | 'completed' | 'failed';
export type RenderStatus = 'queued' | 'processing' | 'ready' | 'failed';

export interface MusicSession {
  id: string;
  branch: string | null;
  created_by: string | null;
  title: string;
  target_duration_seconds: number | null;
  actual_duration_seconds: number | null;
  genre: string | null;
  mood: string | null;
  track_count: number | null;
  avg_track_length_seconds: number | null;
  status: SessionStatus;
  final_audio_url: string | null;
  storage_bucket: string | null;
  storage_path: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface MusicTrack {
  id: string;
  session_id: string;
  track_number: number;
  title: string;
  prompt: string;
  final_prompt: string | null;
  genre: string | null;
  mood: string | null;
  vocal_style: string | null;
  duration_seconds: number | null;
  provider: string;
  model: string | null;
  status: TrackStatus;
  approved: boolean;
  storage_bucket: string | null;
  storage_path: string | null;
  audio_url: string | null;
  audio_mime_type: string | null;
  file_size_bytes: number | null;
  error_message: string | null;
  retry_count: number;
  created_at: string;
  updated_at: string;
}

export interface MusicRender {
  id: string;
  session_id: string;
  render_type: 'master' | 'preview';
  status: RenderStatus;
  track_ids: string[];
  final_audio_url: string | null;
  storage_bucket: string | null;
  storage_path: string | null;
  duration_seconds: number | null;
  error_message: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface CreateSessionConfig {
  branch: string;
  title: string;
  genre?: string;
  mood?: string;
  target_duration_seconds?: number;
  track_count?: number;
  avg_track_length_seconds?: number;
  vocal_style?: string;
}

// ─── Trellis Episodes (top-level AI content production pipeline) ─────
export type EpisodeStatus =
  | 'draft' | 'music' | 'master' | 'artwork' | 'video' | 'metadata' | 'publishing' | 'published' | 'archived' | 'failed';
export type AssetType = 'master_mp3' | 'master_wav' | 'cover_art' | 'thumbnail' | 'vertical' | 'video_mp4';
export type AssetStatus = 'queued' | 'processing' | 'ready' | 'failed';
export type PublishPlatform = 'youtube' | 'spotify' | 'apple_podcasts' | 'rekkrd' | 'social';
export type PublishStatus = 'pending' | 'uploading' | 'processing' | 'live' | 'failed';

export interface Episode {
  id: string;
  branch: string | null;
  created_by: string | null;
  title: string;
  show_name: string | null;
  theme: string | null;
  session_id: string | null;
  status: EpisodeStatus;
  publish_status: string | null;
  youtube_url: string | null;
  analytics: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface EpisodeAsset {
  id: string;
  episode_id: string;
  asset_type: AssetType;
  status: AssetStatus;
  approved: boolean;
  version: number;
  storage_bucket: string | null;
  storage_path: string | null;
  url: string | null;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  file_size_bytes: number | null;
  metadata: Record<string, unknown>;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface EpisodeChapter { time: string; title: string; }

export interface EpisodeMetadata {
  id: string;
  episode_id: string;
  title: string | null;
  description: string | null;
  tags: string[];
  chapters: EpisodeChapter[];
  hashtags: string[];
  status: 'draft' | 'ready' | 'approved';
  created_at: string;
  updated_at: string;
}

export interface EpisodePublication {
  id: string;
  episode_id: string;
  youtube_account_id: string | null;
  platform: PublishPlatform;
  status: PublishStatus;
  external_id: string | null;
  external_url: string | null;
  response: Record<string, unknown>;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface YouTubeDailyMetric {
  id: string;
  episode_id: string | null;
  publication_id: string | null;
  studio_album_id: string | null;
  studio_publication_id: string | null;
  youtube_video_id: string;
  metric_date: string;
  views: number | null;
  engaged_views: number | null;
  estimated_minutes_watched: number | null;
  average_view_duration: number | null;
  average_view_percentage: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  subscribers_gained: number | null;
  subscribers_lost: number | null;
  traffic_sources: Record<string, unknown>;
  countries: Record<string, unknown>;
  raw: Record<string, unknown>;
  synced_at: string | null;
  created_at: string;
}

export interface CreateEpisodeConfig {
  branch: string;
  title: string;
  show_name?: string;
  theme?: string;
  session_id?: string | null;
}

// ─── Clip Studio (short-form video: script → B-roll → publish) ───────
export type ClipProjectStatus =
  | 'draft' | 'scripting' | 'approved' | 'broll' | 'production' | 'publishing' | 'published' | 'archived' | 'failed';
export type ClipSourceKind = 'url' | 'pasted_text' | 'file';
export type ClipBeatLane = 'aroll' | 'sot';
export type ClipFormat = 'interview' | 'promotion';

export interface ClipProject {
  id: string;
  branch: string | null;
  created_by: string | null;
  title: string;
  hook_line: string | null;
  status: ClipProjectStatus;
  format: { kinds: ClipFormat[]; sponsor?: string; talking_points?: string };
  steering: string | null;
  target_seconds: number;
  rating: number | null;
  current_generation_id: string | null;
  final_video_url: string | null;
  music_job_id: string | null;      // the music_generations job backing the audio bed
  audio_url: string | null;         // resolved track URL the worker muxes onto the video
  audio_config: ClipAudioConfig | null;
  created_at: string;
  updated_at: string;
}

// Direction for a clip's audio bed. Phase A is 'music' (Lyria); 'voiceover' and
// 'both' are reserved for later phases.
export interface ClipAudioConfig {
  kind: 'music' | 'voiceover' | 'both';
  prompt?: string;
  genre?: string;
  mood?: string;
  vocal_style?: string;
}

export interface ClipSource {
  id: string;
  project_id: string;
  kind: ClipSourceKind;
  label: string;            // S1, S2… — referenced by beat receipts
  url: string | null;
  filename: string | null;
  raw_text: string | null;
  created_at: string;
}

export interface ClipScriptBeat {
  lane: ClipBeatLane;
  speaker: string;          // 'YOU' for A-roll, quoted speaker's name for SOT
  text: string;             // A-roll: line to record. SOT: verbatim quote.
  rationale: string;        // why this cut / what was trimmed / risk flags
  source_label: string | null; // receipt link (S1, S2…)
}

export interface ClipFactCheck {
  claim: string;
  advice: string;           // verify / soften / omit guidance
}

export interface ClipHookAlternative {
  archetype: string;        // e.g. 'question · Naive Question to Mechanism'
  text: string;
  rationale: string;
}

export interface ClipReceipt {
  source_label: string;
  claim: string;            // paraphrase of what the script asserts
  quote: string;            // exact verbatim excerpt backing it
}

export interface ClipGeneration {
  id: string;
  project_id: string;
  version: number;
  model: string;
  script: ClipScriptBeat[];
  fact_checks: ClipFactCheck[];
  hooks: ClipHookAlternative[];
  receipts: ClipReceipt[];
  formula: string | null;   // the learned-formula summary this script follows
  feedback_prompt: string | null; // what the user asked for (null for v1)
  word_count: number;
  est_seconds: number;
  tokens_used: number | null;
  is_current: boolean;
  created_at: string;
}

export interface CreateClipConfig {
  branch: string;
  steering?: string;
  target_seconds: number;
  format: { kinds: ClipFormat[]; sponsor?: string; talking_points?: string };
  sources: Array<{ kind: ClipSourceKind; url?: string; filename?: string; raw_text?: string }>;
}

// ─── Clip Studio: B-roll, rendering, publish (Phases C2–C4) ──────────
export type ClipBeatType =
  | 'motion_graphic' | 'kinetic_quote_card' | 'animation' | 'ui_callout'
  | 'timeline' | 'source_receipt_card' | 'text_highlight'
  | 'freeform';  // AI-designed via a scene spec (see ClipScene)

// ─── Freeform scene DSL (mirrors workers/clip-render-worker FreeformScene) ─
// The AI designs a card by emitting a ClipScene: a background plus positioned,
// styled, animated text/shapes in percentage coordinates. The render worker's
// FreeformScene interprets it. Kept loose (optional fields) so validation lives
// in one place (coerceScene) and the renderer clamps whatever it gets.
export type SceneAnimType =
  | 'fade' | 'slideUp' | 'slideDown' | 'slideLeft' | 'slideRight'
  | 'pop' | 'bounce' | 'growWidth' | 'revealWords' | 'blurIn' | 'none';
export type SceneLoop = 'none' | 'breathe' | 'float' | 'pulse' | 'spin' | 'sway';
export type SceneMotion = 'push' | 'pull' | 'driftLeft' | 'driftRight' | 'none';

export interface SceneAnim { type?: SceneAnimType; delay?: number; duration?: number }

export interface SceneBackground {
  type?: 'solid' | 'linear' | 'radial';
  colors?: string[];
  angle?: number;
}

export interface SceneElement {
  type: 'text' | 'rect' | 'ellipse' | 'line' | 'disc';  // 'disc' = spinning vinyl record motif
  x?: number; y?: number; w?: number; h?: number;   // % of canvas; x,y = center
  rotate?: number; opacity?: number;
  enter?: SceneAnim; loop?: SceneLoop;
  // text
  text?: string; size?: number; weight?: number; color?: string;
  align?: 'left' | 'center' | 'right'; italic?: boolean; uppercase?: boolean;
  lineHeight?: number; letterSpacing?: number; highlight?: string[]; highlightColor?: string;
  countUp?: boolean;                                 // number text counts 0 -> value
  // shape
  fill?: string; stroke?: string; strokeWidth?: number; radius?: number; glow?: string; blur?: number;
}

export interface ClipScene {
  background?: SceneBackground;
  bokeh?: boolean;
  vignette?: boolean;
  font?: string;
  motion?: SceneMotion;   // whole-scene camera move
  elements?: SceneElement[];
}
export type ClipTriage = 'undecided' | 'kept' | 'rejected' | 'winner' | 'edited';
export type ClipRenderJobStatus = 'queued' | 'running' | 'completed' | 'failed';

// One flexible param bag drives all 7 Remotion templates — the planner
// fills the fields the chosen template needs.
export interface ClipTemplateParams {
  headline?: string;
  subtext?: string;
  quote?: string;
  attribution?: string;
  accent?: string;            // hex — brand color, cycled across beats
  bg?: string;                // hex — brand-tinted near-black background
  font?: string;              // CSS font-family stack from the brand
  items?: Array<{ label: string; sublabel?: string }>;
  highlight_words?: string[];
  scene?: ClipScene;          // freeform beats: the AI-authored scene spec
}

export interface ClipBrollBeat {
  id: string;
  project_id: string;
  generation_id: string | null;
  position: number;
  time_start: number;
  time_end: number;
  beat_type: ClipBeatType;
  headline: string;           // the script line this beat covers
  rationale: string | null;
  remotion_prompt: string | null; // human-readable direction (editable)
  template_params: ClipTemplateParams;
  footage_prompts: string[];  // Seedance/Veo real-footage lane
  triage: ClipTriage;
  created_at: string;
  updated_at: string;
}

export interface ClipRenderJob {
  id: string;
  project_id: string;
  beat_id: string | null;     // null for assemble jobs
  job_type: 'beat' | 'assemble';
  status: ClipRenderJobStatus;
  attempts: number;
  payload: Record<string, unknown>; // assemble: { clip_urls: string[] }
  qa: Record<string, unknown>;
  output_url: string | null;
  storage_path: string | null;
  duration_seconds: number | null;
  width: number | null;
  height: number | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface ClipPublication {
  id: string;
  project_id: string;
  youtube_account_id: string | null;
  platform: 'youtube' | 'social';
  status: 'pending' | 'uploading' | 'processing' | 'live' | 'failed';
  external_id: string | null;
  external_url: string | null;
  response: Record<string, unknown>;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface VideoAdBatchRequest {
  configs: VideoAdConfig[];
  variants: number;
}

export interface TrellisUserBranch {
  branch_id: string;
  branch_name: string;
  branch_role: 'lead' | 'member' | 'viewer';
}

export interface TrellisUser {
  id: string;
  auth_user_id: string | null;
  email: string;
  full_name: string | null;
  avatar_url: string | null;
  role: 'owner' | 'admin' | 'operator' | 'analyst' | 'viewer';
  status: 'active' | 'invited' | 'suspended' | 'deleted';
  last_login_at: string | null;
  created_at: string;
  branches: TrellisUserBranch[];
}

// ═══════════════════════════════════════════════════════════════
// AD PERFORMANCE (manual Meta Ads Manager import + creative matching)
// ═══════════════════════════════════════════════════════════════

/** One row parsed from a Meta Ads Manager results CSV, before creative matching. */
export interface ParsedAdRow {
  row_number: number;
  campaign_name?: string;
  adset_name?: string;
  ad_name?: string;
  external_ad_id?: string;
  reporting_start?: string; // YYYY-MM-DD
  reporting_end?: string;   // YYYY-MM-DD
  impressions?: number;
  reach?: number;
  clicks?: number;
  spend?: number;
  conversions?: number;
  conversion_value?: number;
  /** Columns present in the export that weren't mapped to a known field. */
  raw: Record<string, string>;
}

/** A ParsedAdRow after attempting to link it back to the video_ad_jobs creative that produced it. */
export interface MatchedAdRow extends ParsedAdRow {
  creative_job_id: string | null;
  match_confidence: 'exact' | 'normalized' | 'none';
  /** The ad name the match was found against (job.ad_export.ad_name), for display. */
  matched_ad_name?: string;
  matched_branch?: string | null;
  matched_headline?: string | null;
  matched_image_url?: string | null;
}

/** A row as stored in (or read back from) the Hub `ad_performance` table. */
export interface AdPerformanceRow {
  id: string;
  creative_job_id: string | null;
  branch: string | null;
  platform: string;
  campaign_name: string | null;
  adset_name: string | null;
  ad_name: string | null;
  external_ad_id: string | null;
  headline_used: string | null;
  reporting_start: string | null;
  reporting_end: string | null;
  impressions: number;
  reach: number;
  clicks: number;
  spend: number;
  conversions: number;
  conversion_value: number;
  raw: Record<string, any>;
  imported_at: string;
  created_at: string;
}

/** Per-creative aggregate across all imported reporting periods, joined to the video_ad_jobs row that produced it. */
export interface CreativeLeaderboardEntry {
  creative_job_id: string | null;
  ad_name: string;
  branch: string | null;
  format: string | null;
  image_url: string | null;
  frame_prompt: string | null;
  headline_used: string | null;
  row_count: number;
  impressions: number;
  reach: number;
  clicks: number;
  spend: number;
  conversions: number;
  conversion_value: number;
  ctr: number | null;
  cpc: number | null;
  cpm: number | null;
  cost_per_conversion: number | null;
  roas: number | null;
  has_enough_data: boolean;
}

// ─── Post Scheduler: "bring your own creative" ─────────────────────
// Queue table on Hub Supabase (scheduled_social_posts). An n8n worker
// polls for due rows every ~10 minutes and publishes them. This is a
// separate queue from DraftPost's localStorage-only scheduling.
export interface ScheduledPost {
  id: string;
  branch_id: string;
  branch_slug: string | null;
  platform: 'instagram' | 'facebook' | 'tiktok';
  caption: string;
  media_type: 'image' | 'video' | 'carousel';
  media_urls: string[];
  scheduled_for: string;
  status: 'scheduled' | 'publishing' | 'published' | 'failed' | 'cancelled' | 'needs_review';
  attempts: number | null;
  last_error: string | null;
  post_id: string | null;
  published_at: string | null;
  source: string | null;
  source_motion_post_id?: string | null;
  source_motion_finish_id?: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface NewScheduledPost {
  branch_id: string;
  branch_slug?: string | null;
  platform: 'instagram' | 'facebook' | 'tiktok';
  caption: string;
  media_type: 'image' | 'video' | 'carousel';
  media_urls: string[];
  scheduled_for: string;
  source?: string;
  source_motion_post_id?: string | null;
  source_motion_finish_id?: string | null;
  created_by?: string | null;
}

// ═══════════════════════════════════════════════════════════════
// MEDIA GENERATION (provider-agnostic GPU jobs)
// ═══════════════════════════════════════════════════════════════

export type MediaGenerationTaskType =
  | 'text_to_video'
  | 'image_to_video'
  | 'audio_driven_avatar'
  | 'video_continuation';

export type MediaGenerationJobStatus =
  | 'validating'
  | 'queued'
  | 'submitted'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancel_requested'
  | 'cancelled';

export type MediaGenerationInputRole =
  | 'reference_image'
  | 'reference_video'
  | 'driving_audio'
  | 'source_image'
  | 'source_video'
  | 'first_frame'
  | 'last_frame';

export type MediaTextAnimation = 'fade' | 'slide_up' | 'word_reveal';
export type MediaTextPosition = 'top' | 'center' | 'bottom';
export type MediaFontId = 'cormorant' | 'abril' | 'bebas' | 'playfair' | 'oswald' | 'montserrat' | 'inter' | 'jetbrains';

export interface MediaTextCue {
  id: string;
  text: string;
  start_seconds: number;
  end_seconds: number;
  position: MediaTextPosition;
  animation: MediaTextAnimation;
}

export interface MediaTextStyle {
  font_id: MediaFontId;
  font_size: number;
  font_weight: 400 | 600 | 700 | 800 | 900;
  color: string;
  background_color: string;
  background_opacity: number;
  uppercase: boolean;
  shadow: boolean;
}

export type MediaFinishingJobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancel_requested' | 'cancelled';

export interface MediaFinishingJob {
  id: string;
  project_id: string;
  source_output_id: string;
  source_asset_id: string;
  created_by: string;
  status: MediaFinishingJobStatus;
  progress: number;
  text_cues: MediaTextCue[];
  style: MediaTextStyle;
  output_asset_id: string | null;
  output_id: string | null;
  attempts: number;
  max_attempts: number;
  error_message: string | null;
  queued_at: string;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export type MediaPlatformExportStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancel_requested' | 'cancelled';
export type MediaPlatformExportFraming = 'blur_background' | 'center_crop' | 'fit';

export interface MediaPlatformExport {
  id: string;
  project_id: string;
  source_output_id: string;
  source_asset_id: string;
  created_by: string;
  platform: 'instagram_reel';
  framing: MediaPlatformExportFraming;
  status: MediaPlatformExportStatus;
  progress: number;
  output_asset_id: string | null;
  output_asset?: MediaAsset | null;
  signed_url?: string | null;
  attempts: number;
  max_attempts: number;
  error_message: string | null;
  queued_at: string;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MediaGenerationProject {
  id: string;
  organization_id: string;
  branch_id: string | null;
  created_by: string;
  name: string;
  description: string | null;
  status: 'active' | 'archived';
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface MediaModelCatalogEntry {
  id: string;
  display_name: string;
  family: string;
  provider_hint: string | null;
  task_types: MediaGenerationTaskType[];
  capabilities: Record<string, unknown>;
  runtime: Record<string, unknown>;
  default_parameters: Record<string, unknown>;
  active: boolean;
}

export interface MediaAsset {
  id: string;
  project_id: string;
  character_id: string | null;
  asset_type: string;
  role: string | null;
  storage_bucket: string;
  storage_path: string;
  mime_type: string | null;
  file_size_bytes: number | null;
  duration_seconds: number | null;
  width: number | null;
  height: number | null;
  status: 'uploading' | 'ready' | 'processing' | 'failed' | 'archived';
  metadata: Record<string, unknown>;
  created_at: string;
  signed_url?: string | null;
}

export interface MediaGenerationJobInput {
  asset_id: string;
  input_role: MediaGenerationInputRole;
  position?: number;
  metadata?: Record<string, unknown>;
}

export interface MediaGenerationJob {
  id: string;
  project_id: string;
  scene_id: string | null;
  created_by: string;
  model_id: string;
  provider: string;
  task_type: MediaGenerationTaskType;
  status: MediaGenerationJobStatus;
  progress: number;
  provider_job_id: string | null;
  prompt: string;
  negative_prompt: string | null;
  parameters: Record<string, unknown>;
  max_attempts: number;
  attempt_count: number;
  retry_of: string | null;
  error_code: string | null;
  error_message: string | null;
  queued_at: string;
  submitted_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  last_heartbeat_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MediaGenerationLibraryItem {
  output_id: string;
  output_role: string;
  approved: boolean;
  approved_at: string | null;
  asset: MediaAsset;
  job: MediaGenerationJob;
  project: MediaGenerationProject | null;
  attempt: {
    execution_seconds?: number | null;
    actual_cost_usd?: number | null;
    gpu_count?: number | null;
  } | null;
  publishing: ScheduledPost[];
  signed_url: string | null;
  source_output_id?: string | null;
  finishing: MediaFinishingJob | null;
  platform_export: MediaPlatformExport | null;
}

export interface CreateMediaFinishingJob {
  source_output_id: string;
  text_cues: MediaTextCue[];
  style: MediaTextStyle;
  idempotency_key: string;
}

export interface CreateMediaPlatformExport {
  source_output_id: string;
  platform: 'instagram_reel';
  framing: MediaPlatformExportFraming;
  idempotency_key: string;
}

export interface ScheduleMediaGenerationOutput {
  output_id: string;
  branch_id: string;
  platform: 'instagram' | 'tiktok';
  caption: string;
  scheduled_for: string;
  idempotency_key: string;
}

export interface CreateMediaGenerationJob {
  project_id: string;
  scene_id?: string | null;
  model_id: string;
  provider?: string;
  task_type: MediaGenerationTaskType;
  prompt: string;
  negative_prompt?: string;
  parameters?: Record<string, unknown>;
  inputs?: MediaGenerationJobInput[];
  idempotency_key?: string;
}

export interface AppStoreApp {
  id: string;
  branch_id: string;
  apple_app_id: string;
  name: string;
  status: 'active' | 'pending' | 'error' | 'disconnected';
  last_synced_at: string | null;
  last_error: string | null;
  branches?: { name?: string | null; slug?: string | null } | null;
}

export interface AppStoreMetricSnapshot {
  app_id: string;
  branch_id: string;
  metric_date: string;
  report_name: string;
  category: 'APP_USAGE' | 'APP_STORE_ENGAGEMENT' | 'COMMERCE' | 'PERFORMANCE';
  metrics: Record<string, number>;
  fetched_at: string;
}

export interface AppStoreAnalyticsResult {
  apps: AppStoreApp[];
  snapshots: AppStoreMetricSnapshot[];
  window_days: 7 | 30 | 90;
}

// ---------------------------------------------------------------------------
// SpectIQ founder prospecting (isolated from tenant profiles and Farm leads)
// ---------------------------------------------------------------------------

export type ProspectingWebsiteState =
  | 'official_website_confirmed'
  | 'official_website_not_identified'
  | 'website_unreachable_at_scan_time'
  | 'social_or_directory_only_observed'
  | 'needs_human_verification';

export type ProspectingSalesStage =
  | 'new'
  | 'audited'
  | 'review_pending'
  | 'pitch_ready'
  | 'contacted'
  | 'engaged'
  | 'demo_booked'
  | 'won'
  | 'nurture'
  | 'not_a_fit';

export type ProspectingVerificationState =
  | 'unreviewed'
  | 'evidence_reviewed'
  | 'identity_verified'
  | 'contact_verified'
  | 'outreach_approved';

export type ProspectingTerritoryStatus = 'draft' | 'active' | 'archived';
export type ProspectingContactVerificationStatus =
  | 'unknown'
  | 'unverified'
  | 'verified'
  | 'invalid'
  | 'bounced'
  | 'complained'
  | 'unsubscribed';
export type ProspectingTaskStatus = 'open' | 'in_progress' | 'completed' | 'cancelled';
export type ProspectingEvidenceDecision = 'pending' | 'approved' | 'corrected' | 'rejected';
export type ProspectingClaimType =
  | 'company_identity'
  | 'official_website'
  | 'contact_identity'
  | 'contact_email'
  | 'services'
  | 'service_area'
  | 'opportunity'
  | 'outreach_angle'
  | 'other';
export type ProspectingEvidenceSourceType =
  | 'official_website'
  | 'government_registry'
  | 'professional_directory'
  | 'social_profile'
  | 'search_result'
  | 'founder_observation'
  | 'document'
  | 'other';
export type ProspectingActivityType =
  | 'territory_created'
  | 'territory_updated'
  | 'territory_archived'
  | 'prospect_created'
  | 'prospect_updated'
  | 'prospect_archived'
  | 'contact_added'
  | 'contact_updated'
  | 'stage_changed'
  | 'verification_changed'
  | 'claim_added'
  | 'claim_updated'
  | 'claim_reviewed'
  | 'note_added'
  | 'note_updated'
  | 'task_created'
  | 'task_completed'
  | 'task_cancelled'
  | 'exported';

export interface ProspectingTerritory {
  id: string;
  name: string;
  kind: 'city' | 'county' | 'state' | 'multi_market';
  city: string | null;
  county: string | null;
  state_code: string | null;
  country_code: string;
  status: ProspectingTerritoryStatus;
  target_count: number;
  metadata: Record<string, unknown>;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

export interface ProspectingProspect {
  id: string;
  territory_id: string;
  company_name: string;
  normalized_company_name: string;
  official_domain: string | null;
  website_url: string | null;
  website_state: ProspectingWebsiteState;
  phone: string | null;
  summary: string | null;
  address_line_1: string | null;
  city: string | null;
  state_code: string | null;
  postal_code: string | null;
  sales_state: ProspectingSalesStage;
  verification_state: ProspectingVerificationState;
  opportunity_category: string | null;
  source: string;
  metadata: Record<string, unknown>;
  identity_verified_at: string | null;
  evidence_reviewed_at: string | null;
  outreach_approved_at: string | null;
  pitch_ready_approved_by: string | null;
  pitch_ready_approved_at: string | null;
  next_follow_up_at: string | null;
  last_contacted_at: string | null;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

export interface ProspectingContact {
  id: string;
  prospect_id: string;
  full_name: string | null;
  title: string | null;
  email: string | null;
  email_normalized: string | null;
  phone: string | null;
  phone_normalized: string | null;
  is_primary: boolean;
  email_status: ProspectingContactVerificationStatus;
  email_verified_at: string | null;
  suppressed_at: string | null;
  suppression_reason: string | null;
  source_url: string | null;
  metadata: Record<string, unknown>;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

export interface ProspectingClaim {
  id: string;
  prospect_id: string;
  research_run_id: string | null;
  claim_type: ProspectingClaimType;
  normalized_value: string;
  display_value: string;
  source_url: string;
  source_type: ProspectingEvidenceSourceType;
  source_excerpt: string | null;
  artifact_ref: string | null;
  retrieved_at: string;
  confidence: number;
  prompt_version: string | null;
  rubric_version: string | null;
  verification_decision: ProspectingEvidenceDecision;
  founder_correction: string | null;
  verified_by: string | null;
  verified_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type ProspectingEvidence = ProspectingClaim;

export interface ProspectingNote {
  id: string;
  prospect_id: string;
  body: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface ProspectingTask {
  id: string;
  prospect_id: string;
  title: string;
  description: string | null;
  due_at: string | null;
  status: ProspectingTaskStatus;
  completed_at: string | null;
  assigned_to: string;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

export interface ProspectingActivity {
  id: number;
  prospect_id: string | null;
  territory_id: string | null;
  activity_type: ProspectingActivityType | string;
  actor_id: string;
  details: Record<string, unknown>;
  created_at: string;
}

export interface ProspectingProspectDetail extends ProspectingProspect {
  territory: ProspectingTerritory | null;
  contacts: ProspectingContact[];
  claims: ProspectingClaim[];
  notes: ProspectingNote[];
  tasks: ProspectingTask[];
  activity: ProspectingActivity[];
}

export interface ProspectingStats {
  total: number;
  due_follow_up: number;
  pitch_ready: number;
  contacted: number;
  engaged: number;
  demo_booked: number;
  won: number;
  needs_verification: number;
  by_stage: Partial<Record<ProspectingSalesStage, number>>;
  by_verification: Partial<Record<ProspectingVerificationState, number>>;
}

export interface ProspectingListFilters {
  territoryId?: string;
  search?: string;
  stage?: ProspectingSalesStage;
  verificationState?: ProspectingVerificationState;
  limit?: number;
}

export interface SocialIdeaWorkspace {
  messages: { role: 'user' | 'sage'; text: string }[];
  input: string;
  brief: string;
  notes: string;
}

export interface ProspectingExportOptions {
  prospectIds?: string[];
  territoryId?: string;
  redacted?: boolean;
}
