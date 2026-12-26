
import React, { useState, useEffect } from 'react';
import { ApiKeyConfig, CredentialField, SettingsSaveResult, SettingsUpdate, LlmProvider, Integration, SpokeConnection, Branch, BranchContext } from '../types';
import { Article } from '../src/data/helpContent';
import HelpLink from '../src/components/HelpLink';
import {
  Key, Globe, Save, RefreshCw,
  Eye, EyeOff, Workflow, ShoppingBag, Send as SendIcon,
  Phone, Cpu, Sparkles, Zap, Plug,
  Trash2, Plus, X, Slack, Database, Mail,
  Instagram, AlertCircle, CheckCheck, Lock,
  Users
} from 'lucide-react';
import { MOCK_INTEGRATIONS } from '../constants';
import ConnectionsManager from '../ConnectionsManager';
import { AI_CONFIGURED } from '../services/aiBackend';
import TeamPanel from './TeamPanel';
import PostHogConnectionsPanel from '../components/PostHogConnectionsPanel';
import { testManusConnection, ManusTestResult } from '../services/manusService';

interface SettingsProps {
  apiKeys: ApiKeyConfig;
  onUpdateApiKeys: (update: SettingsUpdate) => Promise<SettingsSaveResult>;
  onReloadApiKeys?: () => Promise<void>;
  spokeConnections: SpokeConnection[];
  onSpokeConnectionsChange: (connections: SpokeConnection[]) => void;
  branches: Branch[];
  branchContext?: BranchContext;
  onOpenArticle?: (article: Article) => void;
  onOpenPlatformSetup?: () => void;
  initialTab?: 'integrations' | 'spokes' | 'api' | 'social' | 'team';
  /** Bumped to auto-open the connection wizard on the spokes tab. */
  autoStartConnectionNonce?: number;
  /** Display name to pre-fill when auto-opening the connection wizard. */
  connectionPrefillName?: string;
  /** Called once the auto-start signal has been consumed. */
  onConnectionAutoStartConsumed?: () => void;
}

const LLM_PROVIDERS: { id: LlmProvider; name: string; icon: any; color: string }[] = [
  { id: 'gemini', name: 'Google Gemini', icon: Sparkles, color: 'text-blue-500' },
  { id: 'openai', name: 'OpenAI', icon: Zap, color: 'text-emerald-500' },
  { id: 'anthropic', name: 'Anthropic Claude', icon: Cpu, color: 'text-amber-500' },
];

const INTEGRATION_TYPES: { id: Integration['type']; label: string }[] = [
  { id: 'webhook', label: 'Webhook' },
  { id: 'api', label: 'API Key' },
  { id: 'oauth', label: 'OAuth' },
  { id: 'custom', label: 'Custom' },
];

const Settings: React.FC<SettingsProps> = ({
  apiKeys,
  onUpdateApiKeys,
  onReloadApiKeys,
  spokeConnections,
  onSpokeConnectionsChange,
  branches,
  onOpenArticle,
  onOpenPlatformSetup,
  initialTab,
  autoStartConnectionNonce,
  connectionPrefillName,
  onConnectionAutoStartConsumed,
}) => {
  const [activeTab, setActiveTab] = useState<'integrations' | 'spokes' | 'api' | 'social' | 'team'>(initialTab ?? 'integrations');

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);
  const [changes, setChanges] = useState<SettingsUpdate['changes']>({});
  const [drafts, setDrafts] = useState<SettingsUpdate['replacements']>({});
  const [visibleKeys, setVisibleKeys] = useState<Partial<Record<CredentialField, boolean>>>({});
  const [saving, setSaving] = useState<'api' | 'manus' | 'reload'>();
  const [notice, setNotice] = useState<{ panel: 'api' | 'manus'; saved: boolean }>();
  const [conflict, setConflict] = useState(false);
  const [integrations, setIntegrations] = useState<Integration[]>(MOCK_INTEGRATIONS);
  const [showAddModal, setShowAddModal] = useState(false);
  const [newIntegration, setNewIntegration] = useState<Partial<Integration>>({
    name: '',
    type: 'webhook',
    description: '',
    credentials: {}
  });
  const [manusTesting, setManusTesting] = useState(false);
  const [manusTestResult, setManusTestResult] = useState<ManusTestResult | null>(null);
  const manusConnected = apiKeys.manus_api_key === AI_CONFIGURED;
  const provider = changes.active_llm ?? apiKeys.active_llm;
  const blocked = conflict || apiKeys.revision === undefined;
  const busy = !!saving || manusTesting;

  const editSetting = (change: SettingsUpdate['changes']) => {
    setChanges(previous => ({ ...previous, ...change }));
    setNotice(undefined);
  };

  const pendingUpdate = (manus: boolean): SettingsUpdate | undefined => {
    if (apiKeys.revision === undefined) return;
    const preferences = Object.fromEntries(Object.entries(changes).filter(([name, value]) =>
      (name === 'manus_model') === manus && value !== apiKeys[name as keyof ApiKeyConfig]));
    const replacements = Object.fromEntries(Object.entries(drafts).filter(([name, value]) =>
      (name === 'manus_api_key') === manus && typeof value === 'string' && value.trim() && value.trim() !== AI_CONFIGURED));
    if (!Object.keys(preferences).length && !Object.keys(replacements).length) return;
    return { expectedRevision: apiKeys.revision, changes: preferences, replacements };
  };

  const handleSave = async (panel: 'api' | 'manus') => {
    const manus = panel === 'manus';
    const update = pendingUpdate(manus);
    if (busy || conflict || !update) return;
    setSaving(panel);
    setNotice(undefined);
    setVisibleKeys({});
    try {
      const result = await onUpdateApiKeys(update);
      if (result === 'conflict') {
        setConflict(true);
        setDrafts({});
        setChanges({});
        setManusTestResult(null);
        return;
      }
      if (result) {
        // Drafts for the other panel stay private until its own Save action.
        setDrafts(previous => manus ? { ...previous, manus_api_key: '' } : { manus_api_key: previous.manus_api_key ?? '' });
        setChanges(previous => {
          const next = { ...previous };
          if (manus) delete next.manus_model;
          else { delete next.active_llm; delete next.resend_from_address; }
          return next;
        });
        if (manus) setManusTestResult(null);
      }
      setNotice({ panel, saved: result });
    } catch {
      setNotice({ panel, saved: false });
    } finally { setSaving(undefined); }
  };

  const reload = async () => {
    if (!onReloadApiKeys || busy) return;
    setSaving('reload');
    setDrafts({});
    setVisibleKeys({});
    setChanges({});
    setNotice(undefined);
    setManusTestResult(null);
    try {
      await onReloadApiKeys();
      setConflict(false);
    } catch { setConflict(true); }
    finally { setSaving(undefined); }
  };

  const feedback = (panel: 'api' | 'manus') => blocked ? (
    <div role="alert" className="text-sm text-amber-800">
      <p>{conflict ? 'Settings changed elsewhere. Reload before editing again.' : 'Settings unavailable. Reload or check admin access.'}</p>
      {onReloadApiKeys && <button type="button" disabled={busy} onClick={reload} className="mt-2 font-bold underline">Reload settings</button>}
    </div>
  ) : notice?.panel !== panel ? null : notice.saved
    ? <p role="status" className="text-sm text-emerald-700">Configuration saved.</p>
    : <p role="alert" className="text-sm text-red-600">Could not save. Your changes are still here. Try again.</p>;

  const handleManusTest = async () => {
    if (blocked || busy) return;
    setManusTesting(true);
    setManusTestResult(null);
    try {
      setManusTestResult(await testManusConnection(drafts.manus_api_key?.trim() || undefined));
    } catch { setManusTestResult({ ok: false, error: 'Connection test failed.' }); }
    finally { setManusTesting(false); }
  };

  function credentialInput(id: CredentialField, label: string, Icon: typeof Key, color: string) {
    const status = id === 'n8n_webhook_chat' ? apiKeys.n8n_webhooks?.chat :
      id === 'n8n_webhook_workflow' ? apiKeys.n8n_webhooks?.workflow : apiKeys[id];
    const saved = status === AI_CONFIGURED;
    const visible = visibleKeys[id];
    return (
      <div key={id}>
        <label htmlFor={id} className="flex flex-wrap items-center gap-2 text-[10px] font-black text-slate-500 uppercase mb-2 ml-1">
          <Icon size={14} className={color} />
          {label}
          {id === provider + '_api_key' && <span className="text-emerald-600">(Active)</span>}
          {saved && <span className="text-emerald-700">Saved</span>}
        </label>
        <div className="relative">
          <input id={id} aria-label={label} type={visible ? 'text' : 'password'} autoComplete="new-password"
            spellCheck={false} disabled={busy || blocked} value={drafts[id] ?? ''}
            placeholder={saved ? 'Configured securely — enter a replacement only' : 'Enter ' + label}
            className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-4 pr-12 py-3 text-sm font-mono text-slate-800 outline-none transition focus:border-emerald-500"
            onChange={event => {
              const value = event.target.value;
              setDrafts(previous => ({ ...previous, [id]: value }));
              setNotice(undefined);
              if (id === 'manus_api_key') setManusTestResult(null);
            }} />
          <button type="button" disabled={busy || blocked} aria-label={(visible ? 'Hide' : 'Show') + ' new ' + label}
            onClick={() => setVisibleKeys(previous => ({ ...previous, [id]: !previous[id] }))}
            className="absolute right-0 inset-y-0 px-4 text-slate-500 hover:text-slate-900">
            {visible ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
      </div>
    );
  }

  const toggleIntegrationStatus = (id: string) => {
    setIntegrations(prev => prev.map(i => {
      if (i.id === id) {
        return { ...i, status: i.status === 'active' ? 'inactive' : 'active' };
      }
      return i;
    }));
  };

  const deleteIntegration = (id: string) => {
    setIntegrations(prev => prev.filter(i => i.id !== id));
  };

  const addIntegration = () => {
    if (!newIntegration.name) return;
    const integration: Integration = {
      id: `int_${Date.now()}`,
      name: newIntegration.name,
      type: newIntegration.type || 'webhook',
      description: newIntegration.description,
      credentials: newIntegration.credentials || {},
      status: 'active',
      created_at: new Date().toISOString()
    };
    setIntegrations(prev => [...prev, integration]);
    setNewIntegration({ name: '', type: 'webhook', description: '', credentials: {} });
    setShowAddModal(false);
  };

  return (
    <div className="max-w-6xl mx-auto space-y-8 pb-20">

      <div className="flex bg-white p-1 rounded-2xl border border-slate-200 shadow-sm w-fit overflow-x-auto max-w-full">
        {[
          { id: 'integrations', label: 'Integrations', icon: Plug },
          { id: 'spokes', label: 'Connections', icon: Database },
          { id: 'api', label: 'Secrets', icon: Key },
          { id: 'social', label: 'Social', icon: Instagram },
          { id: 'team', label: 'Team', icon: Users },
        ].map(tab => (
          <button
            key={tab.id}
            onClick={() => { setVisibleKeys({}); setActiveTab(tab.id as any); }}
            className={`flex items-center space-x-2 px-6 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all whitespace-nowrap ${
              activeTab === tab.id ? 'bg-emerald-600 text-white' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
            }`}
          >
            <tab.icon size={14} />
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      <div className="bg-white border border-slate-200 overflow-hidden min-h-[500px] flex flex-col">
        <div className="flex-1 min-w-0 p-4 sm:p-10">
          {activeTab === 'integrations' && (
            <div className="space-y-8 animate-in fade-in duration-300">
              <div className="flex justify-between items-center mb-6">
                <div>
                  <h3 className="text-xl font-black text-slate-800 uppercase tracking-tight">Integrations</h3>
                  <p className="text-[10px] font-bold text-slate-400 uppercase mt-1">Connect your tools and services</p>
                </div>
                <button
                  onClick={() => setShowAddModal(true)}
                  className="flex items-center space-x-2 px-4 py-2 bg-emerald-600 text-white rounded-xl font-bold text-xs hover:bg-emerald-700 transition"
                >
                  <Plus size={16} />
                  <span>Add Integration</span>
                </button>
              </div>

              <PostHogConnectionsPanel branches={branches} />

              {/* Manus Deep Research */}
              <div className="border border-slate-200 p-4 sm:p-6 space-y-5">
                <div className="flex flex-wrap gap-3 items-center justify-between">
                  <div className="flex items-center space-x-4">
                    <div className="w-12 h-12 rounded-2xl bg-indigo-600 flex items-center justify-center">
                      <Sparkles size={22} className="text-white" />
                    </div>
                    <div>
                      <h4 className="font-black text-slate-800 text-sm">Manus Deep Research</h4>
                      <p className="text-xs text-slate-500">AI deep-dive research on leads, saved to Trellis</p>
                    </div>
                  </div>
                  <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest ${manusConnected ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                    {manusConnected ? 'Saved' : 'Not configured'}
                  </span>
                </div>

                <div className="space-y-4">
                  <div className="space-y-2">
                    {credentialInput('manus_api_key', 'Manus API Key', Key, 'text-indigo-500')}
                    <p className="text-[10px] text-slate-400 ml-1">Create one in Manus &rarr; Settings &rarr; API Integration. It is shown only once.</p>
                  </div>

                  <div className="space-y-2">
                    <label className="block text-[9px] font-black text-slate-400 uppercase tracking-widest ml-1">Research Model</label>
                    <select
                      aria-label="Research Model" disabled={busy || blocked}
                      value={changes.manus_model ?? apiKeys.manus_model ?? 'manus-1.6'}
                      onChange={e => editSetting({ manus_model: e.target.value })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-800 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                    >
                      <option value="manus-1.6">manus-1.6 (balanced)</option>
                      <option value="manus-1.6-max">manus-1.6-max (deepest, higher cost)</option>
                      <option value="manus-1.6-lite">manus-1.6-lite (fastest, cheapest)</option>
                    </select>
                  </div>

                  <div className="bg-slate-50 border border-slate-100 rounded-xl p-4 flex items-start space-x-3">
                    <Lock size={14} className="text-slate-400 flex-shrink-0 mt-0.5" />
                    <p className="text-[10px] text-slate-500 leading-relaxed">Stored server-side in your Trellis vault and never exposed in the browser. Save the key after entering it.</p>
                  </div>

                  {manusTestResult && (
                    <div className={`rounded-xl p-3 text-xs font-bold flex items-center space-x-2 ${manusTestResult.ok ? 'bg-emerald-50 text-emerald-700 border border-emerald-100' : 'bg-rose-50 text-rose-700 border border-rose-100'}`}>
                      {manusTestResult.ok ? <CheckCheck size={14} className="flex-shrink-0" /> : <AlertCircle size={14} className="flex-shrink-0" />}
                      <span>{manusTestResult.ok ? 'Connection verified — your Manus API key works.' : (manusTestResult.error || 'Connection failed.')}</span>
                    </div>
                  )}

                  {feedback('manus')}
                  <div className="flex flex-col gap-3 sm:flex-row">
                    <button
                      onClick={() => handleSave('manus')}
                      disabled={busy || blocked || !pendingUpdate(true)}
                      className="flex-1 py-3 bg-emerald-600 text-white rounded-xl font-black text-xs uppercase tracking-widest hover:bg-emerald-700 transition flex items-center justify-center space-x-2 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {saving === 'manus' ? <RefreshCw size={14} className="animate-spin" /> : <Lock size={14} />}
                      <span>{saving === 'manus' ? 'Saving...' : 'Save Key'}</span>
                    </button>
                    <button
                      onClick={handleManusTest}
                      disabled={busy || blocked || (!manusConnected && !drafts.manus_api_key?.trim())}
                      className="flex-1 py-3 border border-slate-200 rounded-xl font-black text-xs uppercase tracking-widest text-slate-600 hover:bg-slate-50 transition flex items-center justify-center space-x-2 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {manusTesting ? <RefreshCw size={14} className="animate-spin" /> : <Zap size={14} />}
                      <span>{manusTesting ? 'Testing...' : 'Test Connection'}</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3 pt-2">
                <div className="h-px flex-1 bg-slate-100" />
                <span className="text-[9px] font-black uppercase tracking-widest text-slate-300">Other integrations</span>
                <div className="h-px flex-1 bg-slate-100" />
              </div>

              <div className="space-y-4">
                {integrations.map(integration => (
                  <div key={integration.id} className={`p-6 rounded-2xl border-2 flex items-center justify-between transition-all ${integration.status === 'inactive' ? 'bg-slate-50 border-slate-100 opacity-60' : 'bg-white border-slate-100 hover:border-emerald-200 shadow-sm'}`}>
                    <div className="flex items-center space-x-6">
                      <div className={`w-12 h-12 rounded-xl flex items-center justify-center ${integration.status === 'active' ? 'bg-emerald-50 text-emerald-600' : 'bg-slate-100 text-slate-400'}`}>
                        <Plug size={24} />
                      </div>
                      <div>
                        <div className="flex items-center space-x-3">
                          <h4 className="text-sm font-black text-slate-800">{integration.name}</h4>
                          <span className="text-[9px] font-bold uppercase px-2 py-0.5 rounded bg-slate-100 text-slate-500">{integration.type}</span>
                        </div>
                        {integration.description && (
                          <p className="text-xs text-slate-500 mt-1">{integration.description}</p>
                        )}
                        <div className="flex items-center space-x-3 mt-2">
                          {integration.credentials.api_key && (
                            <div className="flex items-center space-x-2 bg-slate-50 px-2 py-1 rounded border border-slate-200">
                              <Key size={10} className="text-slate-400" />
                              <span className="text-[9px] font-mono text-slate-600 font-bold">
                                {visibleKeys[integration.id] ? integration.credentials.api_key : '••••••••••••'}
                              </span>
                              <button onClick={() => setVisibleKeys(prev => ({...prev, [integration.id]: !prev[integration.id]}))} className="ml-1 text-slate-400 hover:text-slate-900">
                                {visibleKeys[integration.id] ? <EyeOff size={10} /> : <Eye size={10} />}
                              </button>
                            </div>
                          )}
                          {integration.credentials.webhook_url && (
                            <div className="flex items-center space-x-2 bg-slate-50 px-2 py-1 rounded border border-slate-200">
                              <Globe size={10} className="text-slate-400" />
                              <span className="text-[9px] font-mono text-slate-600 font-bold truncate max-w-[200px]">
                                {integration.credentials.webhook_url}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center space-x-2">
                      <button
                        onClick={() => toggleIntegrationStatus(integration.id)}
                        className={`px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase transition ${
                          integration.status === 'active'
                            ? 'bg-emerald-50 text-emerald-600 hover:bg-emerald-100'
                            : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                        }`}
                      >
                        {integration.status === 'active' ? 'Active' : 'Inactive'}
                      </button>
                      <button
                        onClick={() => deleteIntegration(integration.id)}
                        className="p-2 text-slate-400 hover:text-rose-500 hover:bg-rose-50 rounded-lg transition"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                ))}

                {integrations.length === 0 && (
                  <div className="text-center py-12 text-slate-400">
                    <Plug size={48} className="mx-auto mb-4 opacity-50" />
                    <p className="text-sm font-bold">No integrations yet</p>
                    <p className="text-xs mt-1">Add your first integration to get started</p>
                  </div>
                )}
              </div>

              {/* Add Integration Modal */}
              {showAddModal && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
                  <div className="bg-white border border-slate-200 p-8 w-full max-w-md shadow-xl">
                    <div className="flex justify-between items-center mb-6">
                      <h3 className="text-lg font-black text-slate-800 uppercase">Add Integration</h3>
                      <button onClick={() => setShowAddModal(false)} className="text-slate-400 hover:text-slate-800">
                        <X size={20} />
                      </button>
                    </div>

                    <div className="space-y-4">
                      <div>
                        <label className="block text-[10px] font-black text-slate-400 uppercase mb-2">Name</label>
                        <input
                          type="text"
                          className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold text-slate-800 outline-none focus:border-emerald-500"
                          placeholder="e.g., Stripe, Shopify, Custom API"
                          value={newIntegration.name}
                          onChange={e => setNewIntegration(prev => ({ ...prev, name: e.target.value }))}
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] font-black text-slate-400 uppercase mb-2">Type</label>
                        <div className="grid grid-cols-4 gap-2">
                          {INTEGRATION_TYPES.map(type => (
                            <button
                              key={type.id}
                              onClick={() => setNewIntegration(prev => ({ ...prev, type: type.id }))}
                              className={`py-2 rounded-lg text-[10px] font-bold uppercase transition ${
                                newIntegration.type === type.id
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                              }`}
                            >
                              {type.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <label className="block text-[10px] font-black text-slate-400 uppercase mb-2">Description (optional)</label>
                        <input
                          type="text"
                          className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-800 outline-none focus:border-emerald-500"
                          placeholder="What does this integration do?"
                          value={newIntegration.description}
                          onChange={e => setNewIntegration(prev => ({ ...prev, description: e.target.value }))}
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] font-black text-slate-400 uppercase mb-2">
                          {newIntegration.type === 'webhook' ? 'Webhook URL' : 'API Key'}
                        </label>
                        <input
                          type="text"
                          className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-mono text-slate-800 outline-none focus:border-emerald-500"
                          placeholder={newIntegration.type === 'webhook' ? 'https://...' : 'Enter API key...'}
                          onChange={e => setNewIntegration(prev => ({
                            ...prev,
                            credentials: {
                              ...prev.credentials,
                              [newIntegration.type === 'webhook' ? 'webhook_url' : 'api_key']: e.target.value
                            }
                          }))}
                        />
                      </div>
                    </div>

                    <div className="flex space-x-3 mt-8">
                      <button
                        onClick={() => setShowAddModal(false)}
                        className="flex-1 px-4 py-3 bg-slate-100 text-slate-600 rounded-xl font-bold text-sm hover:bg-slate-200 transition"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={addIntegration}
                        disabled={!newIntegration.name}
                        className="flex-1 px-4 py-3 bg-emerald-600 text-white rounded-xl font-bold text-sm hover:bg-emerald-700 transition disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        Add Integration
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'spokes' && (
            <div className="space-y-6 animate-in fade-in duration-300">
              <div className="flex justify-end">
                <HelpLink articleId="art_gs_connect_spokes" variant="badge" label="How to connect" onOpenArticle={onOpenArticle!} />
              </div>
              <ConnectionsManager
                connections={spokeConnections}
                onConnectionsChange={onSpokeConnectionsChange}
                autoStartNonce={autoStartConnectionNonce}
                prefillName={connectionPrefillName}
                onAutoStartConsumed={onConnectionAutoStartConsumed}
              />
            </div>
          )}

          {activeTab === 'api' && (
            <div className="space-y-10 animate-in fade-in duration-300">
               <div>
                  <div className="flex items-center space-x-3 mb-6">
                    <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest">Strategic AI Engine</h3>
                    <HelpLink articleId="art_admin_api_keys" variant="badge" label="Key reference" onOpenArticle={onOpenArticle!} />
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
                    {LLM_PROVIDERS.map(provider => (
                      <button
                        key={provider.id}
                        disabled={busy || blocked} onClick={() => editSetting({ active_llm: provider.id })}
                        className={`p-6 rounded-2xl border-2 transition-all flex flex-col items-center text-center space-y-3 ${
                          (changes.active_llm ?? apiKeys.active_llm) === provider.id ? 'border-emerald-500 bg-emerald-50' : 'border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                         <provider.icon size={24} className={provider.color} />
                         <span className="text-[10px] font-black uppercase tracking-tight">{provider.name}</span>
                      </button>
                    ))}
                  </div>
                  <p className="text-sm text-slate-500 mb-4">Saved keys and webhook URLs stay on the server. Enter only replacements. Leave other fields blank.</p>
                  <div className="space-y-4">
                    {credentialInput('gemini_api_key', 'Gemini API Key', Sparkles, 'text-blue-500')}
                    {credentialInput('openai_api_key', 'OpenAI API Key', Zap, 'text-emerald-500')}
                    {credentialInput('anthropic_api_key', 'Anthropic API Key', Cpu, 'text-amber-500')}
                    {credentialInput('xai_api_key', 'xAI API Key', Sparkles, 'text-slate-900')}
                    <p className="text-xs text-slate-500">Motion Posts uses the server environment key first, then the xAI key saved here.</p>
                  </div>
               </div>
               <div className="space-y-6 pt-6 border-t border-slate-100">
                  <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest">Webhooks</h3>
                  {credentialInput('n8n_webhook_chat', 'n8n Chat Webhook (AI/Sage)', Workflow, 'text-orange-500')}
                  {credentialInput('n8n_webhook_workflow', 'n8n Workflow Webhook', Workflow, 'text-orange-500')}
                  {credentialInput('slack_webhook', 'Slack Alert Endpoint (DLQ)', Slack, 'text-purple-500')}
               </div>
               <div className="space-y-6 pt-6 border-t border-slate-100">
                  <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest">Communication Services</h3>
                  {credentialInput('resend_token', 'Resend API Token', SendIcon, 'text-sky-500')}
                  {credentialInput('twilio_sid', 'Twilio Account SID', Phone, 'text-red-500')}
                  {credentialInput('twilio_token', 'Twilio Auth Token', Phone, 'text-red-500')}
                  <div>
                    <label className="flex items-center gap-2 text-[9px] font-black text-slate-400 uppercase mb-2 ml-1">
                      <Mail size={14} className="text-sky-500" />
                      Resend From Address
                    </label>
                    <input
                      type="text"
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-4 pr-4 py-3 text-sm text-slate-800 outline-none transition focus:border-emerald-500"
                      aria-label="Resend From Address" disabled={busy || blocked}
                      value={changes.resend_from_address ?? apiKeys.resend_from_address ?? ''}
                      onChange={(e) => editSetting({ resend_from_address: e.target.value })}
                      placeholder="Display Name <email@domain.com>"
                    />
                  </div>
               </div>

               <div className="space-y-6 pt-6 border-t border-slate-100">
                  <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest">E-Commerce</h3>
                  {credentialInput('woo_consumer_key', 'WooCommerce Consumer Key', ShoppingBag, 'text-violet-500')}
                  {credentialInput('woo_consumer_secret', 'WooCommerce Consumer Secret', ShoppingBag, 'text-violet-500')}
               </div>
            </div>
          )}

          {activeTab === 'social' && (
            <div className="space-y-8 animate-in fade-in duration-300">
              <div>
                <h3 className="text-xl font-black text-slate-800 uppercase tracking-tight">Social Platform Connections</h3>
                <p className="text-xs text-slate-400 font-bold uppercase tracking-widest mt-1">Manage brand account access and tracking</p>
              </div>

              <div className="border border-slate-200 overflow-hidden">
                <div className="p-4 sm:p-6 flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between bg-slate-50 border-b border-slate-200">
                  <div className="flex min-w-0 items-center space-x-3 sm:space-x-4">
                    <Instagram size={22} className="text-slate-700 shrink-0" aria-hidden="true" />
                    <h4 className="font-black text-slate-800 text-sm uppercase tracking-tight">Facebook and Instagram</h4>
                  </div>
                  <span className="flex shrink-0 items-center space-x-2 bg-emerald-100 text-emerald-800 px-4 py-2 rounded-full text-xs font-bold">
                    <Lock size={14} aria-hidden="true" /><span>Read-only setup</span>
                  </span>
                </div>
                <div className="p-4 sm:p-8 space-y-8">
                  <p className="text-sm text-slate-600">Choose a brand in <strong>Setup &amp; Admin → Platform Setup</strong> to verify an approved Meta account. Each channel requires its own login.</p>
                  {onOpenPlatformSetup && <button type="button" onClick={onOpenPlatformSetup}
                    className="min-h-11 rounded-xl bg-slate-900 px-4 text-sm font-bold text-white hover:bg-emerald-700">Open Platform Setup</button>}
                </div>
              </div>

              {/* Shared X tracking is managed independently of branch credentials. */}
              <div className="border border-slate-200 p-6 flex flex-wrap gap-3 items-center justify-between">
                <div className="flex items-center space-x-4">
                  <div className="w-12 h-12 rounded-2xl bg-slate-900 flex items-center justify-center">
                    <span className="text-white font-black text-lg">&#120143;</span>
                  </div>
                  <div>
                    <h4 className="font-black text-slate-800 text-sm uppercase tracking-tight">X · @boilermanc</h4>
                    <p className="text-xs text-slate-500 mt-0.5">Manage posts, mentions and project tags in Social Hub → X tracking.</p>
                  </div>
                </div>
                <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest bg-slate-100 px-3 py-1.5 rounded-full">Shared account</span>
              </div>

              {/* LinkedIn Placeholder */}
              <div className="border border-slate-200 p-6 flex items-center justify-between opacity-50">
                <div className="flex items-center space-x-4">
                  <div className="w-12 h-12 rounded-2xl bg-blue-700 flex items-center justify-center">
                    <span className="text-white font-black text-sm">in</span>
                  </div>
                  <div>
                    <h4 className="font-black text-slate-800 text-sm uppercase tracking-tight">LinkedIn</h4>
                    <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-0.5">Marketing API</p>
                  </div>
                </div>
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest bg-slate-100 px-3 py-1.5 rounded-full">Coming Soon</span>
              </div>
            </div>
          )}

          {activeTab === 'team' && <TeamPanel />}
        </div>

        {activeTab === 'api' && (
          <div className="p-4 sm:p-8 bg-slate-50 border-t border-slate-100 flex flex-wrap justify-end items-center gap-4">
            {feedback('api')}
            <button
              onClick={() => handleSave('api')}
              disabled={busy || blocked || !pendingUpdate(false)}
              className="min-h-11 px-8 py-3 bg-emerald-600 text-white font-bold text-sm flex items-center space-x-2 hover:bg-emerald-700 transition"
            >
              {saving === 'api' ? <RefreshCw className="animate-spin" /> : <Save size={18} />}
              <span>{saving === 'api' ? 'Updating Vault...' : 'Save Configuration'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default Settings;
