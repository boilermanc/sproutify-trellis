import React, { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import Settings from '../../pages/Settings';
import { DEFAULT_SECRETS, settingsSnapshot } from '../../services/secretsService';
import { AI_CONFIGURED } from '../../services/aiBackend';
import type { ApiKeyConfig, CredentialField, SettingsSaveResult, SettingsUpdate } from '../../types';
import '../../index.css';

const initial: ApiKeyConfig = {
  ...DEFAULT_SECRETS,
  revision: '2026-12-25T12:00:00.000Z',
  gemini_api_key: AI_CONFIGURED, openai_api_key: AI_CONFIGURED, xai_api_key: AI_CONFIGURED,
  n8n_webhooks: { chat: AI_CONFIGURED, workflow: AI_CONFIGURED },
  slack_webhook: AI_CONFIGURED, resend_token: AI_CONFIGURED,
  twilio_sid: AI_CONFIGURED, twilio_token: AI_CONFIGURED,
  woo_consumer_key: AI_CONFIGURED, woo_consumer_secret: AI_CONFIGURED,
  manus_api_key: AI_CONFIGURED,
};

function Fixture() {
  const server = useRef(initial);
  const [snapshot, setSnapshot] = useState(() => settingsSnapshot(undefined, initial));
  const [failRead, setFailRead] = useState(false);
  const [mode, setMode] = useState<'fail' | 'allow' | 'delay'>('fail');
  const [complete, setComplete] = useState<(() => void) | null>(null);
  const [attempt, setAttempt] = useState('');
  const nextRevision = () => new Date(Date.parse(server.current.revision!) + 1000).toISOString();
  const refresh = (savedRevision?: string | null) => {
    const keys = failRead ? DEFAULT_SECRETS : server.current;
    setSnapshot(previous => settingsSnapshot(previous, keys, savedRevision));
  };

  async function save({ expectedRevision, changes, replacements }: SettingsUpdate): Promise<SettingsSaveResult> {
    // Report names only, never the replacement values or a full request body.
    const fields = Object.keys(replacements) as CredentialField[];
    setAttempt(JSON.stringify({
      expectedRevision, changes: Object.keys(changes).sort(), replacements: fields.sort(),
      valid: fields.every(key => replacements[key]?.trim() && replacements[key] !== AI_CONFIGURED),
    }));
    if (mode === 'fail') return false;
    if (mode === 'delay') {
      await new Promise<void>(resolve => setComplete(() => resolve));
      setComplete(null);
      setMode('allow');
    }
    if (expectedRevision !== server.current.revision) return 'conflict';
    const next = { ...server.current, ...changes, revision: nextRevision(), n8n_webhooks: { ...server.current.n8n_webhooks } };
    for (const field of fields) {
      if (field === 'n8n_webhook_chat') next.n8n_webhooks.chat = AI_CONFIGURED;
      else if (field === 'n8n_webhook_workflow') next.n8n_webhooks.workflow = AI_CONFIGURED;
      else next[field] = AI_CONFIGURED;
    }
    server.current = next;
    refresh(next.revision);
    return true;
  }

  return <main>
    <div className="flex flex-wrap gap-3 p-3 text-sm" aria-label="Synthetic fixture controls">
      <button onClick={() => setMode('allow')}>Allow save</button>
      <button onClick={() => setMode('fail')}>Fail save</button>
      <button onClick={() => setMode('delay')}>Delay next save</button>
      {complete && <button onClick={() => complete()}>Complete save</button>}
      <button onClick={() => { server.current = { ...server.current, revision: nextRevision() }; }}>Simulate another save</button>
      <button onClick={() => setSnapshot(previous => settingsSnapshot(previous, DEFAULT_SECRETS))}>Fail status load</button>
      <button onClick={() => setFailRead(previous => !previous)}>{failRead ? 'Restore reads' : 'Fail reads'}</button>
    </div>
    <p data-testid="last-save" className="break-all px-3 text-xs">{attempt}</p>
    <Settings key={snapshot.epoch} apiKeys={snapshot.keys} initialTab="api" branches={[]} spokeConnections={[]} onSpokeConnectionsChange={() => {}}
      onReloadApiKeys={async () => refresh()} onUpdateApiKeys={save} />
  </main>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
