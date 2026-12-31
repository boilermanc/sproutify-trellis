
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Layout from './components/Layout';
import ContentStudioStart from './components/ContentStudioStart';
import { ContentStudioExampleDisclosure } from './components/ContentStudioExample';
import { CONTENT_STUDIO_VIEWS } from './services/contentStudioViews';
import Dashboard from './pages/Dashboard';
import Profiles from './pages/Profiles';
import Leads from './pages/Leads';
import SweetwaterLeads from './pages/SweetwaterLeads';
import Prospecting from './pages/Prospecting';
import EmailPreviewer from './pages/EmailPreviewer';
import DevTools from './pages/DevTools';
import Automations from './pages/Automations';
import Tasks from './pages/Tasks';
import CampaignBuilder from './pages/CampaignBuilder';
import SocialHub from './pages/SocialHub';
import VideoAdLab from './pages/VideoAdLab';
import MediaGeneration from './pages/MediaGeneration';
import MotionPosts from './pages/MotionPosts';
import PromoStudio from './pages/PromoStudio';
import TrellisStudio from './pages/TrellisStudio';
import StudioAlbums from './pages/StudioAlbums';
import TrellisEpisodes from './pages/TrellisEpisodes';
import ClipStudio from './pages/ClipStudio';
import Transcriptions from './pages/Transcriptions';
import AdPerformance from './pages/AdPerformance';
import PostScheduler from './pages/PostScheduler';
import CardStudio from './pages/CardStudio';
import PostPerformance from './pages/PostPerformance';
import RedditGrowth from './pages/RedditGrowth';
import SupportHub from './pages/SupportHub';
import KnowledgeBase from './pages/KnowledgeBase';
import HelpCenter from './pages/HelpCenter';
import { Article } from './src/data/helpContent';
import Settings from './pages/Settings';
import Reports from './pages/Reports';
import TeamPanel from './pages/TeamPanel';
import UserProfile from './pages/UserProfile';
import BranchCommandCenter from './pages/BranchCommandCenter';
import PlatformSetupWizard from './pages/PlatformSetupWizard';
import Segments from './Segments';
import CustomerIntelligence from './CustomerIntelligence';
import BrandIntelligence from './BrandIntelligence';
import Campaigns from './pages/Campaigns';
import MarketingBrands from './pages/MarketingBrands';
import MarketingWizard from './pages/MarketingWizard';
import Login from './pages/Login';
import ResetPassword from './pages/ResetPassword';
import SetPassword from './pages/SetPassword';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { getProfileByEmail, fetchAllBranches, hubSlugFromSpokeId } from './lib/supabaseService';
import { useBranchStats } from './hooks/useBranchStats';
import { DEFAULT_SECRETS, fetchSecrets, saveSecrets, settingsSnapshot } from './services/secretsService';
import { cacheSpokeConnections, fetchSpokeConnections, migrateLocalStorageToSupabase } from './services/spokeConnectionsService';
import { fetchBranchSocialAccounts, migrateLegacyBranchSocialAccounts } from './services/branchSocialAccountsService';
import { fetchSocialSignals } from './services/socialService';
import { fetchEngagementIndex, computeEngagementScore, type EngagementSummary } from './services/emailReportingService';
import { mapFederatedConsent } from './utils/profileMapper';
import { ViewState, Profile, MarketingEvent, MarketingTask, User, Brand, Ticket, Toast, SpokeConnection, SavedConnection, Branch, BranchContext, BranchSocialAccountsMap, SocialActivity, DraftPost, DeployedCampaign } from './types';
import { MOCK_EVENTS, MOCK_TASKS, DEFAULT_BRAND, MOCK_TICKETS } from './constants';
import { AlertCircle, CheckCircle2, Info, X, Loader2 } from 'lucide-react';
import FeatureErrorBoundary from './components/FeatureErrorBoundary';

const AutopilotReview = React.lazy(() => import('./pages/AutopilotReview'));
const ContentIntelligence = React.lazy(() => import('./pages/ContentIntelligence'));
const ProjectRooms = React.lazy(() => import('./pages/ProjectRooms'));

const PERSISTENCE_KEY = 'trellis_v1_store';
// UUID for the main Sproutify organization - must match the organization_id in tenant_secrets table
const SPROUTIFY_ORG_ID = '00000000-0000-0000-0000-000000000001';

// The browser is intentionally not allowed to read spoke_connections directly.
// Branches expose only the safe connection id needed by the server-side
// spoke-query function. These placeholder table entries are client-side gates;
// the Edge Function resolves the authoritative table mappings and credentials.
const RUNTIME_TABLE_GATES: SpokeConnection['tables'] = [
  'customers',
  'orders',
  'order_items',
  'subscriptions',
].map(tableType => ({
  id: `runtime-${tableType}`,
  table_type: tableType as SpokeConnection['tables'][number]['table_type'],
  table_name: '',
  field_mapping: {},
  enabled: true,
}));

function connectionsFromBranchRegistry(branches: Branch[]): SpokeConnection[] {
  const byConnectionId = new Map<string, SpokeConnection>();

  for (const branch of branches) {
    const connectionId = branch.spoke_connection_id;
    if (!connectionId || byConnectionId.has(connectionId)) continue;

    byConnectionId.set(connectionId, {
      id: connectionId,
      name: branch.name,
      supabase_url: '',
      supabase_key: '',
      tables: RUNTIME_TABLE_GATES,
      status: 'active',
      created_at: branch.created_at,
    });
  }

  return Array.from(byConnectionId.values());
}

type AuthView = 'login' | 'reset-password';

const AppContent: React.FC = () => {
  const { user, loading, isPasswordRecovery, signOut } = useAuth();
  const [authView, setAuthView] = useState<AuthView>('login');
  const [activeView, setActiveViewState] = useState<ViewState>(() => {
    const view = new URLSearchParams(window.location.search).get('view');
    return view === 'project-rooms' || view === 'leads' || view === 'sweetwater-leads'
      || view === 'prospecting' || view === 'autopilot' ? view : 'dashboard';
  });
  const [campaignDraftId, setCampaignDraftId] = useState<string | null>(null);
  const [focusedCampaignId, setFocusedCampaignId] = useState<string | null>(null);
  const [settingsInitialTab, setSettingsInitialTab] = useState<'integrations' | 'spokes' | 'api' | 'social' | 'team' | undefined>(undefined);
  const [connectionAutoStart, setConnectionAutoStart] = useState<{ nonce: number; name?: string }>({ nonce: 0 });
  const [helpArticle, setHelpArticle] = useState<Article | null>(null);
  const [testEmail, setTestEmail] = useState<string | null>(null);
  const [currentBrand, setCurrentBrand] = useState<Brand>(DEFAULT_BRAND);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [allBranches, setAllBranches] = useState<Branch[]>([]);
  const [activeBranchSlugs, setActiveBranchSlugs] = useState<string[]>([]);
  const [studioScope, setStudioScope] = useState<{ view: ViewState; slug: string }>({ view: 'dashboard', slug: '' });
  const studioDirty = useRef(false);
  const inquiryDirty = useRef(false);
  const onInquiryDirtyChange = useCallback((dirty: boolean) => { inquiryDirty.current = dirty; }, []);
  const studioView = CONTENT_STUDIO_VIEWS[activeView];
  const selectedStudioBranchSlug = studioScope.view === activeView
    && allBranches.some(branch => branch.slug === studioScope.slug)
    ? studioScope.slug : '';

  useEffect(() => {
    setStudioScope({ view: activeView, slug: '' });
    studioDirty.current = false;
  }, [activeView]);

  const setActiveView = (view: ViewState) => {
    if (view === activeView) return;
    if (inquiryDirty.current && !window.confirm('Discard unsaved lead changes?')) return;
    inquiryDirty.current = false;
    if (studioView && studioDirty.current && !window.confirm('Leave this workspace? Save your draft first if you want to keep it.')) return;
    studioDirty.current = false;
    setActiveViewState(view);
  };

  useEffect(() => {
    const markDirty = () => { if (studioView) studioDirty.current = true; };
    window.addEventListener('studio-draft-change', markDirty);
    return () => window.removeEventListener('studio-draft-change', markDirty);
  }, [studioView]);

  const changeBranchScope = (slugs: string[]) => {
    if (!studioView?.branchRequired) {
      if (activeView === 'leads' && inquiryDirty.current && !window.confirm('Discard unsaved follow-up changes?')) return;
      setActiveBranchSlugs(slugs);
      return;
    }
    const slug = slugs.length === 1 && allBranches.some(branch => branch.slug === slugs[0]) ? slugs[0] : '';
    if (slug === selectedStudioBranchSlug) return;
    if (studioDirty.current && !window.confirm('Switch branches and leave the current draft? Save your work first if you want to keep it.')) return;
    studioDirty.current = false;
    setStudioScope({ view: activeView, slug });
  };


  // Initialize Global State from LocalStorage or Mocks
  const [events, setEvents] = useState<MarketingEvent[]>(() => {
    const saved = localStorage.getItem(`${PERSISTENCE_KEY}_events`);
    return saved ? JSON.parse(saved) : MOCK_EVENTS;
  });
  const [tasks, setTasks] = useState<MarketingTask[]>(() => {
    const saved = localStorage.getItem(`${PERSISTENCE_KEY}_tasks`);
    return saved ? JSON.parse(saved) : MOCK_TASKS;
  });
  const [tickets, setTickets] = useState<Ticket[]>(() => {
    const saved = localStorage.getItem(`${PERSISTENCE_KEY}_tickets`);
    return saved ? JSON.parse(saved) : MOCK_TICKETS;
  });
  const [savedConnections, setSavedConnections] = useState<SavedConnection[]>(() => {
    const saved = localStorage.getItem(`${PERSISTENCE_KEY}_connections`);
    return saved ? JSON.parse(saved) : [
      {
        id: 'conn_1',
        name: 'Mailchimp - Main Audience',
        type: 'mailchimp',
        icon_type: 'mail',
        last_used: new Date().toISOString(),
        is_favorite: true,
        config: { list_id: 'main_audience_2024' },
        status: 'connected',
        profile_count: 4816
      },
      {
        id: 'conn_2',
        name: 'Supabase - Farm Store',
        type: 'supabase',
        icon_type: 'database',
        last_used: new Date(Date.now() - 86400000 * 3).toISOString(),
        is_favorite: false,
        config: { table: 'customers', schema: 'public' },
        status: 'connected',
        profile_count: 1203
      }
    ];
  });
  const [settings, setSettings] = useState<ReturnType<typeof settingsSnapshot> & { userId: string }>();
  const apiKeys = settings && settings.userId === user?.id ? settings.keys : DEFAULT_SECRETS;
  const settingsRequest = useRef(0);

  const [spokeConnections, setSpokeConnections] = useState<SpokeConnection[]>(() => {
    const saved = localStorage.getItem('trellis_spoke_connections');
    return saved ? JSON.parse(saved) : [];
  });
  const [spokeConnectionsReady, setSpokeConnectionsReady] = useState(false);

  // localStorage is now an instant cache; Supabase is the source of truth.
  const [branchSocialAccounts, setBranchSocialAccounts] = useState<BranchSocialAccountsMap>(() => {
    try {
      const saved = localStorage.getItem('trellis_branch_social_accounts');
      return saved ? JSON.parse(saved) : {};
    } catch { return {}; }
  });

  // Social Signals state (Phase 4 — Inbound Social Listening)
  const [socialSignals, setSocialSignals] = useState<SocialActivity[]>(() => {
    try {
      const saved = localStorage.getItem('trellis_social_signals');
      return saved ? JSON.parse(saved) : [];
    } catch { return []; }
  });

  // Scheduled posts (shared between SocialHub and Calendar)
  const [scheduledPosts, setScheduledPosts] = useState<DraftPost[]>(() => {
    try {
      const stored = localStorage.getItem('trellis_social_pipeline');
      return stored ? JSON.parse(stored).scheduled || [] : [];
    } catch { return []; }
  });

  // Persist scheduled posts at the app level so mark-as-posted from the Dashboard survives reloads
  // (SocialHub also writes this key; we preserve its `archived` slice by merging).
  useEffect(() => {
    try {
      const existing = JSON.parse(localStorage.getItem('trellis_social_pipeline') || '{}');
      localStorage.setItem('trellis_social_pipeline', JSON.stringify({ ...existing, scheduled: scheduledPosts }));
    } catch { /* ignore quota/parse errors */ }
  }, [scheduledPosts]);

  // Deployed campaigns (fed from CampaignBuilder, read by SocialHub calendar)
  const [deployedCampaigns, setDeployedCampaigns] = useState<DeployedCampaign[]>(() => {
    try {
      const saved = localStorage.getItem('trellis_deployed_campaigns');
      return saved ? JSON.parse(saved) : [];
    } catch { return []; }
  });

  // Shared branch stats hook — single source of truth for all federated data
  // The local cache is display-only until the authenticated Hub read replaces
  // it. Otherwise stale connection IDs can reach spoke-query during auth boot.
  const branchStats = useBranchStats(spokeConnections, spokeConnectionsReady);

  // Branch records from Supabase — needed to resolve connectionId → branch slug
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchesLoading, setBranchesLoading] = useState(true);
  const [branchesFailed, setBranchesFailed] = useState(false);
  const activeRegistry = useRef<Branch[]>([]);
  const registryRequest = useRef(0);

  // Keep the branch registry and the global branch picker on one refresh path.
  // BranchCommandCenter calls this after mutations so downstream modules (Brand
  // DNA, Campaign Builder, etc.) see a newly-created branch without a page reload.
  const refreshBranches = useCallback(async () => {
    const request = ++registryRequest.current;
    setBranchesLoading(true);
    setBranchesFailed(false);
    try {
      const branchData = await fetchAllBranches();
      if (request !== registryRequest.current) return;
      const activeBranches = branchData.filter(branch => branch.is_active);
      const activeSlugs = activeBranches.map(branch => branch.slug);

      activeRegistry.current = activeBranches;
      setBranches(branchData);
      setSpokeConnections(currentConnections =>
        currentConnections.length > 0
          ? currentConnections
          : connectionsFromBranchRegistry(activeBranches)
      );
      setAllBranches(previousBranches => {
        setActiveBranchSlugs(previousSelection => {
          const previousSlugs = previousBranches.map(branch => branch.slug);
          const previouslySelectedAll = previousSelection.length === previousSlugs.length
            && previousSlugs.every(slug => previousSelection.includes(slug));

          // The initial load and an existing "All branches" scope should include
          // newly-created branches. A deliberate partial scope stays partial.
          return previousBranches.length === 0 || previouslySelectedAll
            ? activeSlugs
            : previousSelection.filter(slug => activeSlugs.includes(slug));
        });
        return activeBranches;
      });
    } catch (error) {
      if (request !== registryRequest.current) return;
      setBranchesFailed(true);
      throw error;
    } finally {
      // A mutation can supersede the initial load or a dashboard retry.
      if (request === registryRequest.current) setBranchesLoading(false);
    }
  }, []);

  const loadRegistry = useCallback(() => {
    // Branch mutations handle rejection at the call site. Dashboard offers Retry.
    void refreshBranches().catch(() => {});
  }, [refreshBranches]);

  useEffect(() => {
    if (!user?.id) return;
    loadRegistry();
    return () => { registryRequest.current++; activeRegistry.current = []; };
  }, [loadRegistry, user?.id]);

  const branchContext: BranchContext = {
    allBranches,
    activeBranchSlugs: studioView?.branchRequired ? (selectedStudioBranchSlug ? [selectedStudioBranchSlug] : []) : activeBranchSlugs,
    setActiveBranchSlugs: changeBranchScope,
    isAllSelected: studioView?.branchRequired ? false : activeBranchSlugs.length === allBranches.length,
  };

  // Real email engagement, loaded once and joined onto profiles below. Before
  // this, engagement_score was never set and churn_risk was hardcoded
  // 'minimal' for every profile — which made the "Churn Risk" campaign preset
  // match zero people, permanently.
  const [engagementIndex, setEngagementIndex] = useState<{
    summaries: Map<string, EngagementSummary>;
    contacted: Set<string>;
  }>({ summaries: new Map(), contacted: new Set() });

  useEffect(() => {
    fetchEngagementIndex().then(setEngagementIndex).catch(() => {});
  }, []);

  // Derive Profile[] for backwards compatibility with pages that still use it
  // Build connectionId → branch slug lookup so profiles carry slugs, not display names
  const profiles: Profile[] = useMemo(() => {
    const slugByConnectionId = new Map<string, string>();
    for (const b of branches) {
      if (b.spoke_connection_id && b.slug) {
        slugByConnectionId.set(b.spoke_connection_id, b.slug);
      }
    }

    const now = new Date().toISOString();
    const mapped = branchStats.enrichedProfiles.map(p => {
      const consent = mapFederatedConsent(p);
      // Hub-native rows arrive as `hub:<slug>` pseudo-spokes and already carry
      // the slug; real connections resolve through the branches table.
      const branchSlug = hubSlugFromSpokeId(p._spoke_id)
        || slugByConnectionId.get(p._spoke_id)
        || p._spoke_name;

      // Only score addresses we have actually emailed. Everyone else is
      // 'unknown' rather than being scored 0 / critical off the back of no data.
      const emailKey = (p.email || '').toLowerCase();
      const everContacted = engagementIndex.contacted.has(emailKey);
      const engagement = everContacted
        ? computeEngagementScore(engagementIndex.summaries.get(emailKey))
        : null;

      return {
        id: p.id || p.email,
        email: p.email,
        first_name: p.first_name || '',
        last_name: p.last_name,
        phone: p.phone,
        is_subscribed: consent.is_subscribed,
        marketing_pause: consent.marketing_pause,
        tags: Array.from(new Set([
          ...(p.tags || []),
          ...((p as any)._order_only ? ['order_only'] : []),
          ...(p.event_registrations?.length ? ['event_registrant'] : []),
        ])),
        segments: (p as any)._order_only ? ['legacy_orders'] : [],
        branches: [branchSlug],
        branch_consent: {
          [branchSlug]: {
            subscribed: consent.is_subscribed,
            paused: consent.marketing_pause,
            updated_at: now,
          },
        },
        status: 'active' as const,
        ltv: p.order_stats?.ltv || 0,
        churn_risk: engagement ? engagement.churn_risk : ('unknown' as const),
        engagement_score: engagement ? engagement.engagement_score : null,
        last_active: p.order_stats?.last_purchase_at || p.created_at,
        unsubscribe_token: p.unsubscribe_token,
        metadata: {
          consent_source: consent.consent_source,
          email_digest_optin: p.email_digest_optin,
          email_updates_optin: p.email_updates_optin,
          spoke_origin: p._spoke_name,
          spoke_id: p._spoke_id,
          spoke_name: p._spoke_name,
          order_stats: p.order_stats,
          predicted_demographics: p._predicted_demographics,
          event_notice_consent: p.event_notice_consent === true,
          event_registrations: p.event_registrations || [],
          event_titles: p.event_titles || [],
          event_statuses: p.event_statuses || [],
          last_event_registration_at: p.last_event_registration_at,
        },
      };
    });

    // Collapse on email (the atomic merge key). One person can appear once per
    // spoke AND once per Hub branch tag — union the branch tags and consent so
    // they stay targetable from every branch rather than one source winning.
    const byEmail = new Map<string, number>();
    const merged: Profile[] = [];

    for (const p of mapped) {
      const key = (p.email || '').toLowerCase();
      const existingIndex = byEmail.get(key);
      if (existingIndex === undefined) {
        merged.push(p);
        byEmail.set(key, merged.length - 1);
        continue;
      }
      const existing = merged[existingIndex];
      const existingRegistrations = existing.metadata?.event_registrations || [];
      const incomingRegistrations = p.metadata?.event_registrations || [];
      merged[existingIndex] = {
        ...existing,
        tags: Array.from(new Set([...(existing.tags || []), ...(p.tags || [])])),
        branches: Array.from(new Set([...existing.branches, ...p.branches])),
        branch_consent: { ...(p.branch_consent || {}), ...(existing.branch_consent || {}) },
        // Keep the richest commercial signal across sources.
        ltv: Math.max(existing.ltv || 0, p.ltv || 0),
        metadata: {
          ...(p.metadata || {}),
          ...(existing.metadata || {}),
          event_notice_consent: existing.metadata?.event_notice_consent === true || p.metadata?.event_notice_consent === true,
          event_registrations: [...existingRegistrations, ...incomingRegistrations],
          event_titles: Array.from(new Set([...(existing.metadata?.event_titles || []), ...(p.metadata?.event_titles || [])])),
          event_statuses: Array.from(new Set([...(existing.metadata?.event_statuses || []), ...(p.metadata?.event_statuses || [])])),
          last_event_registration_at: [existing.metadata?.last_event_registration_at, p.metadata?.last_event_registration_at]
            .filter(Boolean)
            .sort()
            .at(-1),
        },
      };
    }
    return merged;
  }, [branchStats.enrichedProfiles, branches, engagementIndex]);
  const isLoadingProfiles = branchStats.isLoading;

  // Fetch user's profile from Supabase to get first_name
  const [userProfile, setUserProfile] = useState<Profile | null>(null);

  useEffect(() => {
    if (user?.email) {
      getProfileByEmail(user.email).then(setUserProfile);
    } else {
      setUserProfile(null);
    }
  }, [user?.email]);

  // Discard late reads (including post-save refreshes) after account changes.
  const loadSettings = useCallback(async (savedRevision?: string | null) => {
    const request = ++settingsRequest.current;
    if (!user?.id) { setSettings(undefined); return; }
    const keys = await fetchSecrets(SPROUTIFY_ORG_ID);
    if (request !== settingsRequest.current) return;
    setSettings(previous => ({
      userId: user.id,
      ...settingsSnapshot(previous?.userId === user.id ? previous : undefined, keys, savedRevision),
    }));
    return keys;
  }, [user?.id]);

  useEffect(() => {
    void loadSettings();
    return () => { settingsRequest.current++; };
  }, [loadSettings]);

  // Fetch spoke connections from Supabase on mount (localStorage is instant cache)
  useEffect(() => {
    if (!user?.id) {
      setSpokeConnectionsReady(false);
      return;
    }

    let cancelled = false;
    const loadConnections = async () => {
      await migrateLocalStorageToSupabase(SPROUTIFY_ORG_ID);
      const connections = await fetchSpokeConnections(SPROUTIFY_ORG_ID);
      if (!cancelled) {
        // Never promote the local display cache to authenticated connection IDs.
        setSpokeConnections(connections.length > 0 ? connections : connectionsFromBranchRegistry(activeRegistry.current));
        setSpokeConnectionsReady(true);
      }
    };
    loadConnections().catch(error => {
      console.error('[spokeConnections] Failed to hydrate authenticated connections:', error);
      if (!cancelled) {
        setSpokeConnections(connectionsFromBranchRegistry(activeRegistry.current));
        setSpokeConnectionsReady(true);
      }
    });

    return () => { cancelled = true; };
  }, [user?.id]);

  // Poll for social signals (30s interval).
  // fetchSocialSignals internally gates on table existence — if social_signals
  // doesn't exist yet, it returns [] after a single probe and never retries.
  useEffect(() => {
    const poll = async () => {
      const signals = await fetchSocialSignals({ status: ['new', 'reviewed'] });
      if (signals.length > 0) {
        setSocialSignals(prev => {
          const map = new Map<string, SocialActivity>(prev.map(s => [s.id, s]));
          signals.forEach(s => map.set(s.id, s));
          return Array.from(map.values()).sort((a, b) =>
            new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
          );
        });
      }
    };
    poll();
    const interval = setInterval(poll, 30000);
    return () => clearInterval(interval);
  }, []);

  // Derive currentUser from Supabase auth user + profile
  const currentUser: User = {
    id: user?.id || 'u_1',
    name: userProfile?.first_name || user?.email?.split('@')[0] || 'User',
    email: user?.email || '',
    role: 'admin',
    timezone: 'America/New_York'
  };

  // Persistence Sync (localStorage for non-sensitive data)
  useEffect(() => {
    localStorage.setItem(`${PERSISTENCE_KEY}_events`, JSON.stringify(events));
    localStorage.setItem(`${PERSISTENCE_KEY}_tasks`, JSON.stringify(tasks));
    localStorage.setItem(`${PERSISTENCE_KEY}_tickets`, JSON.stringify(tickets));
    localStorage.setItem(`${PERSISTENCE_KEY}_connections`, JSON.stringify(savedConnections));
  }, [events, tasks, tickets, savedConnections]);

  useEffect(() => {
    // Registry placeholders permit runtime reads only. Keep the display cache intact.
    if (!spokeConnectionsReady || spokeConnections.some(connection => !connection.supabase_url?.trim())) return;
    cacheSpokeConnections(spokeConnections);
  }, [spokeConnections, spokeConnectionsReady]);

  useEffect(() => {
    localStorage.setItem('trellis_branch_social_accounts', JSON.stringify(branchSocialAccounts));
  }, [branchSocialAccounts]);

  useEffect(() => {
    localStorage.setItem('trellis_social_signals', JSON.stringify(socialSignals));
  }, [socialSignals]);

  const addToast = useCallback((message: string, type: 'success' | 'error' | 'info' = 'success') => {
    const id = Math.random().toString(36).substring(2, 9);
    setToasts(prev => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 4000);
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;

    const loadBranchSocialAccounts = async () => {
      try {
        await migrateLegacyBranchSocialAccounts();
        const accounts = await fetchBranchSocialAccounts();
        if (!cancelled) setBranchSocialAccounts(accounts);
      } catch (error) {
        console.error('Failed to load branch social accounts:', error);
        if (!cancelled) addToast('Could not load branch social accounts.', 'error');
      }
    };

    loadBranchSocialAccounts();
    return () => { cancelled = true; };
  }, [user?.id, addToast]);

  const handleOpenHelpArticle = useCallback((article: Article) => {
    setHelpArticle(article);
    setActiveView('help-center');
  }, []);

  const handleToggleFavorite = useCallback((connectionId: string) => {
    setSavedConnections(prev =>
      prev.map(c =>
        c.id === connectionId ? { ...c, is_favorite: !c.is_favorite } : c
      )
    );
  }, []);

  const handleCampaignLaunch = (campaign: { id: string, name: string, audienceSize: number, segments: string[] }) => {
    const newEvent: MarketingEvent = {
      id: `evt_${Date.now()}`,
      profile_id: 'SYSTEM',
      event_type: 'signup',
      source: 'app',
      payload: { brand: currentBrand.name, campaign_name: campaign.name, reach: campaign.audienceSize },
      created_at: new Date().toISOString()
    };
    setEvents(prev => [newEvent, ...prev]);
    addToast(`Global sync successful: ${campaign.name} is now live across ${currentBrand.name} spokes.`);
    setFocusedCampaignId(campaign.id);
    setActiveView('campaigns');
  };

  const renderView = () => {
    switch (activeView) {
      case 'profiles': return <Profiles onTestFlow={setTestEmail} events={events} spokeConnections={spokeConnections} branchStats={branchStats} branchContext={branchContext} onOpenArticle={handleOpenHelpArticle} />;
      case 'leads': return <Leads branchContext={branchContext} addToast={addToast} onInquiryDirtyChange={onInquiryDirtyChange} />;
      case 'sweetwater-leads': return <SweetwaterLeads key={user?.id} onDirtyChange={onInquiryDirtyChange} addToast={addToast} />;
      case 'prospecting': return <Prospecting addToast={addToast} />;
      case 'segments': return <Segments spokeConnections={spokeConnections} branchStats={branchStats} branchContext={branchContext} onSendCampaign={(seg) => { try { localStorage.setItem('trellis_pending_campaign_segment', seg.id); } catch { /* ignore */ } setCampaignDraftId(null); setActiveView('campaign-builder'); }} />;
      case 'intelligence': return <CustomerIntelligence spokeConnections={spokeConnections} branchStats={branchStats} branchContext={branchContext} />;
      case 'branches': return <BranchCommandCenter branchStats={branchStats} spokeConnections={spokeConnections} onSpokeConnectionsChange={setSpokeConnections} branchSocialAccounts={branchSocialAccounts} onBranchSocialAccountsChange={setBranchSocialAccounts} onBranchesChange={refreshBranches} onAddConnection={(name) => { setSettingsInitialTab('spokes'); setConnectionAutoStart(prev => ({ nonce: prev.nonce + 1, name })); setActiveView('settings'); }} />;
      case 'social-hub': return <SocialHub selectedBranchSlug={selectedStudioBranchSlug} profiles={profiles} setEvents={setEvents} branchContext={branchContext} branches={branches} branchSocialAccounts={branchSocialAccounts} socialSignals={socialSignals} setSocialSignals={setSocialSignals} tickets={tickets} setTickets={setTickets} scheduledPosts={scheduledPosts} setScheduledPosts={setScheduledPosts} deployedCampaigns={deployedCampaigns} addToast={addToast} apiKeys={apiKeys} onOpenArticle={handleOpenHelpArticle} onNavigate={(v) => setActiveView(v as ViewState)} />;
      case 'video-ad-lab': return <VideoAdLab selectedBranchSlug={selectedStudioBranchSlug} profiles={profiles} spokeConnections={spokeConnections} geminiApiKey={apiKeys.gemini_api_key} addToast={addToast} branchContext={branchContext} />;
      case 'media-generation': return <MediaGeneration selectedBranchSlug={selectedStudioBranchSlug} branches={branches} addToast={addToast} />;
      case 'motion-posts': return <MotionPosts selectedBranchSlug={selectedStudioBranchSlug} branches={branches} branchContext={branchContext} addToast={addToast} />;
      case 'project-rooms': return <FeatureErrorBoundary featureName="Project rooms" onExit={() => setActiveView('dashboard')}><React.Suspense fallback={<div className="p-8">Loading project rooms…</div>}><ProjectRooms addToast={addToast}/></React.Suspense></FeatureErrorBoundary>;
      case 'promo-studio': return <PromoStudio selectedBranchSlug={selectedStudioBranchSlug} branches={branches} addToast={addToast} />;
      case 'trellis-studio': return <TrellisStudio selectedBranchSlug={selectedStudioBranchSlug} branches={branches} addToast={addToast} userId={user?.id} geminiApiKey={apiKeys.gemini_api_key} onNavigate={setActiveView} />;
      case 'studio-albums': return <StudioAlbums branches={branches} branchSocialAccounts={branchSocialAccounts} addToast={addToast} />;
      case 'trellis-episodes': return <TrellisEpisodes selectedBranchSlug={selectedStudioBranchSlug} branches={branches} branchSocialAccounts={branchSocialAccounts} addToast={addToast} userId={user?.id} geminiApiKey={apiKeys.gemini_api_key} />;
      case 'clip-studio': return <ClipStudio selectedBranchSlug={selectedStudioBranchSlug} branches={branches} branchSocialAccounts={branchSocialAccounts} addToast={addToast} userId={user?.id} geminiApiKey={apiKeys.gemini_api_key} />;
      case 'transcriptions': return <Transcriptions addToast={addToast} />;
      case 'ad-performance': return <AdPerformance selectedBranchSlug={selectedStudioBranchSlug} apiKeys={apiKeys} branchContext={branchContext} addToast={addToast} />;
      case 'autopilot': return (
        <FeatureErrorBoundary featureName="Autopilot" onExit={() => setActiveView('dashboard')}>
          <React.Suspense fallback={<p role="status">Loading daily review…</p>}>
            <AutopilotReview key={user?.id} />
          </React.Suspense>
        </FeatureErrorBoundary>
      );
      case 'post-scheduler': return <PostScheduler selectedBranchSlug={selectedStudioBranchSlug} branchContext={branchContext} addToast={addToast} />;
      case 'card-studio': return <CardStudio selectedBranchSlug={selectedStudioBranchSlug} apiKeys={apiKeys} branchContext={branchContext} addToast={addToast} />;
      case 'post-performance': return <PostPerformance selectedBranchSlug={selectedStudioBranchSlug} apiKeys={apiKeys} branchContext={branchContext} addToast={addToast} />;
      case 'content-intelligence': return (
        <FeatureErrorBoundary featureName="Content Intelligence" onExit={() => setActiveView('dashboard')}>
          <React.Suspense fallback={<div className="flex min-h-[60vh] items-center justify-center"><div className="text-center"><Loader2 className="mx-auto h-8 w-8 animate-spin text-emerald-600" /><p className="tr-label mt-3">Loading content intelligence</p></div></div>}>
            <ContentIntelligence selectedBranchSlug={selectedStudioBranchSlug} branchContext={branchContext} addToast={addToast} />
          </React.Suspense>
        </FeatureErrorBoundary>
      );
      case 'reddit-growth': return <RedditGrowth selectedBranchSlug={selectedStudioBranchSlug} branchContext={branchContext} apiKeys={apiKeys} addToast={addToast} onNavigate={setActiveView} />;
      case 'brand-intelligence': return <BrandIntelligence geminiApiKey={apiKeys.gemini_api_key} branchContext={branchContext} addToast={addToast} />;
      case 'support-hub': return <SupportHub tickets={tickets} setTickets={setTickets} profiles={profiles} branchContext={branchContext} onOpenArticle={handleOpenHelpArticle} />;
      case 'knowledge-base': return <KnowledgeBase apiKeys={apiKeys} onOpenArticle={handleOpenHelpArticle} />;
      case 'help-center': return <HelpCenter initialArticle={helpArticle} />;
      case 'campaign-builder': return <CampaignBuilder onCampaignLaunch={handleCampaignLaunch} profiles={profiles} branchStats={branchStats} spokeConnections={spokeConnections} branches={branches} branchContext={branchContext} branchSocialAccounts={branchSocialAccounts} addToast={addToast} setEvents={setEvents} onCampaignDeployed={(c) => setDeployedCampaigns(prev => [c, ...prev])} onOpenArticle={handleOpenHelpArticle} draftCampaignId={campaignDraftId} onDraftIdChange={setCampaignDraftId} />;
      case 'campaigns': return <Campaigns branchContext={branchContext} addToast={addToast} focusedCampaignId={focusedCampaignId} onFocusedCampaignOpened={() => setFocusedCampaignId(null)} onEditDraft={(id) => { setCampaignDraftId(id); setActiveView('campaign-builder'); }} />;
      case 'marketing-brands': return (
        <MarketingBrands
          branchContext={branchContext}
          addToast={addToast}
        />
      );
      case 'marketing-wizard': return (
        <MarketingWizard
          branchContext={branchContext}
          addToast={addToast}
          apiKeys={apiKeys}
        />
      );
      case 'automations': return <Automations apiKeys={apiKeys} onOpenArticle={handleOpenHelpArticle} />;
      case 'tasks': return <Tasks tasks={tasks} setTasks={setTasks} />;
      case 'email-preview': return <EmailPreviewer profiles={profiles} initialEmail={testEmail} branchContext={branchContext} />;
      case 'dev-tools': return <DevTools profiles={profiles} branchContext={branchContext} onOpenArticle={handleOpenHelpArticle} />;
      case 'reports': return <Reports spokeConnections={spokeConnections} branchStats={branchStats} branchContext={branchContext} onOpenArticle={handleOpenHelpArticle} />;
      // Operators live in trellis_users, not the federated profiles table.
      // The Team route must never treat audience records with a legacy role as staff.
      case 'team': return <TeamPanel />;
      case 'user-profile': return <UserProfile profile={userProfile} onProfileUpdate={setUserProfile} />;
      case 'platform-wizard': return (
        <PlatformSetupWizard
          supabaseUrl={import.meta.env.VITE_SUPABASE_URL}
          branches={branches}
          branchSocialAccounts={branchSocialAccounts}
          onComplete={async (platform) => {
            try {
              setBranchSocialAccounts(await fetchBranchSocialAccounts());
            } catch (error) {
              console.error('Could not refresh social accounts after OAuth:', error);
              addToast('Connected, but the channel list needs a page refresh.', 'info');
              return;
            }
            addToast(`${platform.charAt(0).toUpperCase() + platform.slice(1)} connected successfully.`);
          }}
          onClose={() => setActiveView('social-hub')}
          addToast={addToast}
        />
      );
      case 'settings': return (
        <Settings
          key={`${user?.id}-${settings?.epoch ?? 0}`}
          apiKeys={apiKeys}
          onReloadApiKeys={async () => { await loadSettings(); }}
          onUpdateApiKeys={async (update) => {
            const request = settingsRequest.current;
            const result = await saveSecrets(SPROUTIFY_ORG_ID, update);
            if (request !== settingsRequest.current) return false;
            if (result === 'conflict') return result;
            if (!result) {
              addToast('Could not save settings.', 'error');
              return false;
            }
            const refreshed = await loadSettings(result.revision);
            if (refreshed && refreshed.revision === undefined) {
              addToast('Saved. Reload settings to check the latest status before saving again.', 'info');
            } else if (refreshed && refreshed.revision !== result.revision) {
              addToast('Saved. Another edit arrived. Review the new settings before making changes.', 'info');
            } else if (refreshed) addToast('Configuration saved.', 'success');
            return true;
          }}
          spokeConnections={spokeConnections}
          onSpokeConnectionsChange={setSpokeConnections}
          branches={branches}
          branchContext={branchContext}
          onOpenArticle={handleOpenHelpArticle}
          initialTab={settingsInitialTab}
          onOpenPlatformSetup={() => setActiveView('platform-wizard')}
          autoStartConnectionNonce={connectionAutoStart.nonce}
          connectionPrefillName={connectionAutoStart.name}
          onConnectionAutoStartConsumed={() => setConnectionAutoStart(prev => ({ nonce: 0, name: undefined }))}
        />
      );
      case 'dashboard':
      default:
        if (branchesLoading || !spokeConnectionsReady) {
          return (
            <div role="status" className="flex min-h-48 items-center justify-center gap-3 text-sm font-semibold text-slate-700">
              <Loader2 size={24} aria-hidden="true" className="motion-safe:animate-spin text-emerald-600" />
              Loading dashboard…
            </div>
          );
        }
        if (branchesFailed) {
          return (
            <div role="alert" className="flex min-h-48 items-center justify-center gap-3 text-sm font-semibold">
              Could not load dashboard branches.
              <button type="button" onClick={loadRegistry} className="p-2 text-emerald-700 underline">Retry</button>
            </div>
          );
        }
        return (
          <Dashboard
            onViewChange={view => { if (view === 'campaign-builder') setCampaignDraftId(null); setActiveView(view); }}
            onOpenCampaignDraft={id => { setCampaignDraftId(id); setActiveView('campaign-builder'); }}
            events={events} brand={currentBrand}
            spokeConnections={spokeConnections} onSpokeConnectionsChange={setSpokeConnections}
            branchStats={branchStats} branches={allBranches} branchContext={branchContext}
          />
        );
    }
  };

  if (loading) {
    return (
      <div role="status" className="flex min-h-screen items-center justify-center gap-3 bg-trellis-canvas text-sm font-semibold">
        <Loader2 aria-hidden="true" className="h-7 w-7 motion-safe:animate-spin text-emerald-600" />
        Loading Trellis…
      </div>
    );
  }

  // Invite acceptance / password recovery: the user has a session from the
  // email link but must set a password before entering the app.
  if (isPasswordRecovery) {
    return <SetPassword />;
  }

  if (!user) {
    if (authView === 'reset-password') {
      return <ResetPassword onBackToLogin={() => setAuthView('login')} />;
    }
    return <Login onForgotPassword={() => setAuthView('reset-password')} />;
  }

  return (
    <Layout activeView={activeView} onViewChange={(v) => { setSettingsInitialTab(undefined); if (v === 'campaign-builder') setCampaignDraftId(null); setActiveView(v); }} user={currentUser} brand={currentBrand} profiles={profiles} onLogout={signOut} branchContext={branchContext} apiKeys={apiKeys} spokeConnections={spokeConnections} onOpenHelpArticle={handleOpenHelpArticle} onOpenHelpCenter={() => { setHelpArticle(null); setActiveView('help-center'); }}>
      {studioView?.branchRequired && !selectedStudioBranchSlug
        ? <ContentStudioStart view={activeView} title={studioView.title} nextAction={studioView.nextAction} branchesAvailable={allBranches.length > 0} />
        : <div key={studioView ? `${activeView}:${selectedStudioBranchSlug}` : 'main-view'} onChangeCapture={event => {
          if (!studioView) return;
          const target = event.target as HTMLInputElement;
          if (target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || (target.tagName === 'INPUT' && target.type !== 'search')) studioDirty.current = true;
        }}>
          {studioView && <ContentStudioExampleDisclosure view={activeView} open={!studioView.branchRequired} />}
          {renderView()}
        </div>}

      {/* Global Toast Notification Engine */}
      <div className="pointer-events-none fixed bottom-6 left-1/2 z-[300] w-full max-w-md -translate-x-1/2 space-y-2 px-4">
        {toasts.map(toast => (
          <div
            key={toast.id}
            className="pointer-events-auto flex min-h-14 items-center justify-between border border-trellis-line bg-white p-4 shadow-[var(--trellis-shadow-float)] animate-in slide-in-from-bottom-4 duration-300"
          >
            <div className="flex items-center space-x-3">
              <div className={`grid h-9 w-9 place-items-center border ${
                toast.type === 'success' ? 'bg-emerald-100 text-emerald-600' :
                toast.type === 'error' ? 'bg-rose-100 text-rose-600' : 'bg-blue-100 text-blue-600'
              }`}>
                {toast.type === 'success' ? <CheckCircle2 size={18} /> :
                 toast.type === 'error' ? <AlertCircle size={18} /> : <Info size={18} />}
              </div>
              <p className="max-w-[280px] text-sm font-semibold leading-snug text-trellis-ink">
                {toast.message}
              </p>
            </div>
            <button
              onClick={() => setToasts(prev => prev.filter(t => t.id !== toast.id))}
              className="min-h-11 min-w-11 text-slate-400 transition-colors hover:bg-trellis-subtle hover:text-trellis-ink"
              aria-label="Dismiss notification"
            >
              <X size={16} />
            </button>
          </div>
        ))}
      </div>
    </Layout>
  );
};

const App: React.FC = () => {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
};

export default App;
