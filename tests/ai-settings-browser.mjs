import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const { chromium } = process.env.PLAYWRIGHT_MODULE ? await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href) : await import('playwright');
const url = new URL(process.env.STUDIO_TEST_URL || 'http://localhost:3015');
assert.ok(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname), 'Use a loopback preview');
const base = url.origin;
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(30000);
  let errors = 0;
  let blocked = 0;
  page.on('pageerror', () => errors++);
  await page.route('**/*', route => {
    const request = route.request();
    const target = new URL(request.url());
    if (target.origin === base && request.method() === 'GET' && target.pathname !== '/lib/supabase.ts') return route.continue();
    blocked++;
    return route.abort();
  });
  await page.clock.install();
  await page.goto(base + '/tests/fixtures/ai-settings.html');
  const field = label => page.getByLabel(label, { exact: true });
  const button = name => page.getByRole('button', { name, exact: true });
  const saved = page.getByRole('status').filter({ hasText: 'Configuration saved.' });
  const failed = page.getByRole('alert').filter({ hasText: 'Could not save' });
  const submit = button('Save Configuration');
  const lastSave = async () => JSON.parse(await page.getByTestId('last-save').textContent());
  async function checkSaved(label) {
    const input = field(label);
    assert.equal(await input.inputValue(), '');
    assert.match(await input.getAttribute('placeholder'), /Configured securely/);
    assert.equal(await input.getAttribute('type'), 'password');
    await button('Show new ' + label).click();
    assert.equal(await input.inputValue(), '');
    await button('Hide new ' + label).click();
  }
  for (const label of [
    'Gemini API Key', 'OpenAI API Key', 'xAI API Key', 'n8n Chat Webhook (AI/Sage)', 'n8n Workflow Webhook',
    'Slack Alert Endpoint (DLQ)', 'Resend API Token', 'Twilio Account SID', 'Twilio Auth Token',
    'WooCommerce Consumer Key', 'WooCommerce Consumer Secret',
  ]) await checkSaved(label);

  const anthropic = field('Anthropic API Key');
  const chat = field('n8n Chat Webhook (AI/Sage)');
  await button('OpenAI').click();
  await anthropic.fill('fixture-replacement');
  await chat.fill('https://fixture.invalid/chat');
  await submit.click();
  await failed.waitFor();
  assert.equal(await anthropic.inputValue(), 'fixture-replacement');
  const first = await lastSave();
  assert.deepEqual(first, {
    expectedRevision: '2026-12-25T12:00:00.000Z', changes: ['active_llm'],
    replacements: ['anthropic_api_key', 'n8n_webhook_chat'], valid: true,
  });

  // An unsaved Secrets draft must never be bundled into a Manus-only request.
  await button('Integrations').click();
  await checkSaved('Manus API Key');
  await button('Test Connection').click();
  await page.getByText(/Connection verified/).waitFor();
  const manus = field('Manus API Key');
  await manus.fill('fixture-manus');
  await button('Show new Manus API Key').click();
  await button('Save Key').click();
  await failed.waitFor();
  assert.equal(await manus.inputValue(), 'fixture-manus');
  assert.deepEqual(await lastSave(), {
    expectedRevision: first.expectedRevision, changes: [], replacements: ['manus_api_key'], valid: true,
  });
  await button('Delay next save').click();
  await button('Save Key').click();
  const complete = button('Complete save');
  await complete.waitFor();
  // Advance beyond the old fixed 1200 ms timer without resolving the save.
  await page.clock.fastForward(2000);
  assert.ok(await manus.isDisabled());
  assert.equal(await saved.count(), 0);
  assert.equal(await manus.inputValue(), 'fixture-manus');
  await complete.click();
  await saved.waitFor();
  await checkSaved('Manus API Key');

  // And vice versa. The retry uses the new revision from the completed save.
  await manus.fill('fixture-unsaved');
  await button('Secrets').click();
  assert.equal(await anthropic.inputValue(), 'fixture-replacement');
  assert.equal(await chat.inputValue(), 'https://fixture.invalid/chat');
  await button('Show new Anthropic API Key').click();
  await submit.click();
  await saved.waitFor();
  assert.deepEqual(await lastSave(), { ...first, expectedRevision: '2026-12-25T12:00:01.000Z' });
  await checkSaved('Anthropic API Key');
  await checkSaved('n8n Chat Webhook (AI/Sage)');
  await button('Integrations').click();
  assert.equal(await manus.inputValue(), 'fixture-unsaved');
  await manus.fill('');
  await button('Secrets').click();

  await field('Resend API Token').fill('fixture-stale');
  await button('Simulate another save').click();
  await submit.click();
  await page.getByText(/Settings changed elsewhere/).waitFor();
  assert.ok(await submit.isDisabled());
  assert.equal((await lastSave()).expectedRevision, '2026-12-25T12:00:02.000Z');
  await button('Reload settings').click();
  await page.getByText(/Settings changed elsewhere/).waitFor({ state: 'hidden' });
  await button('Fail status load').click();
  await page.getByText(/Settings unavailable/).waitFor();
  assert.ok(await submit.isDisabled());
  await button('Reload settings').click();
  await page.getByText(/Settings unavailable/).waitFor({ state: 'hidden' });
  await checkSaved('xAI API Key');

  // A successful Manus write followed by a failed read must leave the unrelated
  // draft locked until the server confirms whether someone else edited it.
  const resend = field('Resend API Token');
  for (const concurrentEdit of [false, true]) {
    await resend.fill('fixture-other');
    await button('Integrations').click();
    await manus.fill('fixture-local');
    await button('Fail reads').click();
    await button('Save Key').click();
    await page.getByText(/Settings unavailable/).waitFor();
    assert.equal(await manus.inputValue(), '');
    assert.deepEqual((await lastSave()).replacements, ['manus_api_key']);
    await button('Secrets').click();
    await button('Reload settings').click();
    assert.equal(await resend.inputValue(), 'fixture-other');
    assert.ok(await submit.isDisabled());
    if (concurrentEdit) await button('Simulate another save').click();
    await button('Restore reads').click();
    await button('Reload settings').click();
    await page.getByText(/Settings unavailable/).waitFor({ state: 'hidden' });
    assert.equal(await resend.inputValue(), concurrentEdit ? '' : 'fixture-other');
    assert.equal(await submit.isDisabled(), concurrentEdit);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.STUDIO_SCREENSHOT_DIR) await page.screenshot({ path: process.env.STUDIO_SCREENSHOT_DIR + '/ai-settings-mobile.png', fullPage: true });
  assert.equal(errors, 0, 'No unhandled page errors');
  assert.equal(blocked, 0, 'The fixture must never require a live client or an external request');
  console.log('PASS · Credential markers, independent saves, pending and failed retries, conflicts, draft recovery, mobile layout.');
} finally { await browser.close(); }
