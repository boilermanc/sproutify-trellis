import { supabase } from '../lib/supabase';
import type { ApiKeyConfig, CredentialField, SettingsUpdate } from '../types';
import { AI_CONFIGURED } from './aiBackend';

// The authenticated Edge Function pins the organization. The browser keeps
// availability markers only, even if an older function returns stored values.
export const DEFAULT_SECRETS: ApiKeyConfig = {
  active_llm: 'gemini',
  gemini_api_key: '',
  openai_api_key: '',
  anthropic_api_key: '',
  xai_api_key: '',
  n8n_webhooks: { chat: '', workflow: '' },
  slack_webhook: '',
  resend_token: '',
  resend_from_address: '',
  twilio_sid: '',
  twilio_token: '',
  woo_consumer_key: '',
  woo_consumer_secret: '',
  manus_api_key: '',
  manus_model: 'manus-1.6',
};

interface SettingsSnapshot {
  keys: ApiKeyConfig;
  confirmedRevision?: string | null;
  epoch: number;
}

// A failed refresh removes write access, but provides no evidence of another
// edit. Remember the last acknowledged save until we can compare a fresh read.
export function settingsSnapshot(
  previous: SettingsSnapshot | undefined,
  keys: ApiKeyConfig,
  savedRevision?: string | null,
): SettingsSnapshot {
  const expected = savedRevision === undefined ? previous?.confirmedRevision : savedRevision;
  const changed = expected !== undefined && keys.revision !== undefined && keys.revision !== expected;
  return {
    keys,
    confirmedRevision: keys.revision === undefined ? expected : keys.revision,
    epoch: (previous?.epoch ?? 0) + (changed ? 1 : 0),
  };
}

const credentials = [
  'gemini_api_key', 'openai_api_key', 'anthropic_api_key', 'xai_api_key',
  'slack_webhook', 'resend_token', 'twilio_sid', 'twilio_token',
  'woo_consumer_key', 'woo_consumer_secret', 'manus_api_key',
] as const satisfies readonly CredentialField[];
const replacementFields = [...credentials, 'n8n_webhook_chat', 'n8n_webhook_workflow'] as const;
const preferences = ['active_llm', 'manus_model', 'resend_from_address'] as const;

function configured(value: unknown) {
  return typeof value === 'string' && value.trim() ? AI_CONFIGURED : '';
}

function isRevision(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value)
    && Number.isFinite(Date.parse(value)));
}

function readSettings(input: Record<string, unknown>): ApiKeyConfig {
  const safe = { ...DEFAULT_SECRETS };
  if (isRevision(input.revision)) safe.revision = input.revision;
  const provider = input.active_llm;
  if (provider === 'gemini' || provider === 'openai' || provider === 'anthropic') safe.active_llm = provider;
  if (typeof input.manus_model === 'string' && /^manus-1\.6(-max|-lite)?$/.test(input.manus_model)) {
    safe.manus_model = input.manus_model;
  }
  const sender = input.resend_from_address;
  if (typeof sender === 'string' && sender.length <= 320 && sender.includes('@') && !/[\r\n]/.test(sender)) {
    safe.resend_from_address = sender;
  }
  for (const name of credentials) safe[name] = configured(input[name]);
  const hooks = input.n8n_webhooks as Record<string, unknown> | undefined;
  safe.n8n_webhooks = { chat: configured(hooks?.chat), workflow: configured(hooks?.workflow) };
  return safe;
}

export async function fetchSecrets(_organizationId?: string): Promise<ApiKeyConfig> {
  try {
    const { data, error } = await supabase.functions.invoke('tenant-secrets', { body: { op: 'get' } });
    if (!error && data?.secrets && typeof data.secrets === 'object' && !Array.isArray(data.secrets)) {
      return readSettings(data.secrets);
    }
  } catch { /* Never log request or response details. */ }
  // Missing revision keeps all credential writes disabled on a failed read.
  return DEFAULT_SECRETS;
}

export async function saveSecrets(
  _organizationId: string,
  update: SettingsUpdate,
): Promise<false | 'conflict' | { revision: string | null }> {
  if (!isRevision(update?.expectedRevision) || !update.changes || !update.replacements) return false;
  const changes = Object.fromEntries(preferences.flatMap(name => {
    const value = update.changes[name];
    return typeof value === 'string' ? [[name, value]] : [];
  }));
  const replacements: SettingsUpdate['replacements'] = {};
  for (const name of replacementFields) {
    const value = update.replacements[name];
    if (value === undefined) continue;
    if (typeof value !== 'string') return false;
    const replacement = value.trim();
    if (replacement && replacement !== AI_CONFIGURED) replacements[name] = replacement;
  }
  if (!Object.keys(changes).length && !Object.keys(replacements).length) return false;
  try {
    // No legacy "secrets" payload. Older servers must reject this operation.
    const { data, error } = await supabase.functions.invoke('tenant-secrets', {
      body: { op: 'save', expectedRevision: update.expectedRevision, changes, replacements },
    });
    if (error?.context?.status === 409) return 'conflict';
    if (error || data?.success !== true || !isRevision(data.revision)) return false;
    return { revision: data.revision };
  } catch {
    return false;
  }
}
