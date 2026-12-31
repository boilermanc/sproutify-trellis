import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { checkedBatch } from '../services/autopilot/batch.ts';
import { batchFixture, id, page, rejoiceIg, rejoicePage, user } from './helpers/autopilot-batch-fixture.mjs';

const digest = createHash('sha256').update('synthetic photo bytes').digest('hex');
const image = (brand, type = 'png') =>
  'https://horvjqqifgrzxesuxtfm.supabase.co/storage/v1/object/public/avatars/social/' +
  brand + '-1700000000000-' + digest + '.' + type;
const denied = request => assert.rejects(request, { code: '42501' });
const invalid = request => assert.rejects(request, error => ['42501', '22023', '40001', 'P0001'].includes(error.code));
const rowFor = (result, draft) => result.rows.find(row => row.id === draft.id);

test('only an explicit, current administrator batch reaches a one-use service claim', async t => {
  // PGlite reads the host clock. Hold it during the day in New York so
  // overnight CI runs can also exercise the release and cutoff checks.
  const daytime = Date.parse('2026-12-30T18:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: daytime });
  const atTime = async (iso, test) => {
    t.mock.timers.setTime(Date.parse(iso));
    try { await test(); }
    finally { t.mock.timers.setTime(daytime); }
  };
  const fixture = await batchFixture(t);
  const { scalar, exec, installed, withChange, batch, delivery, review, dispatch, destination } = fixture;
  const original = await review('snapshot', {});
  const { day } = original;
  assert.equal(day, '2026-12-30');
  const item = original.items.find(row => row.brand === 'pera');
  const snapshot = () => batch('snapshot', { day });
  const stop = () => batch('stop', { day });
  const decide = (status, revision = 0) => review('decide', { id: item.id, revision, status });
  const history = () => scalar('SELECT count(*)::int FROM scheduled_social_posts');
  const jobs = () => scalar('SELECT count(*)::int FROM private.autopilot_deliveries');
  const requests = () => scalar('SELECT count(*)::int FROM net.captured');
  const tick = 'SELECT private.autopilot_tick()';
  const migration = await installed('AUTOPILOT_BATCH_SQL');
  await exec(migration);

  await t.test('installation and replay never grant sending or change review history', async () => {
    await exec(migration);
    assert.ok(await scalar(`SELECT count(*)=1 AND bool_and(command=$1 AND NOT active AND schedule='* * * * *')
      FROM cron.job WHERE jobname='trellis-autopilot-delivery'`, [tick]));
    await exec(tick);
    assert.deepEqual(await review('snapshot', {}), original);
    const { state } = checkedBatch(original, await snapshot());
    assert.ok(!state.active && state.rows.length === 10 && state.rows.every(row => row.state === 'blocked' && !row.pin));
    assert.deepEqual([await history(), await requests(), await jobs()], [0, 0, 0]);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      assert.equal(await scalar("SELECT has_function_privilege($1,'private.autopilot_tick()','EXECUTE')", [role]), false);
      assert.equal(await scalar(`SELECT has_table_privilege($1,'private.autopilot_deliveries',
        'INSERT,UPDATE,DELETE,TRUNCATE')`, [role]), false);
    }
    assert.ok(await scalar("SELECT relrowsecurity FROM pg_class WHERE oid='private.autopilot_deliveries'::regclass"));
  });

  await t.test('browser and service roles are separate, and active staff and live sessions are mandatory', async () => {
    await denied(batch('snapshot', { day }, 'anon', user()));
    await denied(batch('snapshot', { day }, 'service_role', user()));
    for (const actor of [user(3), user(4), user(5), { session_id: null }, { session_id: id(32) }]) {
      for (const action of ['snapshot', 'stop']) await denied(batch(action, { day }, 'authenticated', actor));
    }
    await withChange("UPDATE auth.sessions SET not_after=now()-interval '1 minute'", () => denied(snapshot()));
    assert.ok((await batch('snapshot', { day }, 'authenticated', user(2))).rows.length);
    await invalid(batch('snapshot', { day, actorId: id(12) }));
  });

  const pageToken = await fixture.publishGrant();
  const disable = "UPDATE cron.job SET active=false WHERE jobname='trellis-autopilot-delivery'";
  const enable = "UPDATE cron.job SET active=true WHERE jobname='trellis-autopilot-delivery'";
  await t.test('a verified Page is preview-only until delivery is enabled separately', async () => {
    const locked = await snapshot();
    assert.equal(locked.enabled, false);
    const row = rowFor(locked, item);
    assert.equal(row.accountId, page);
    assert.equal(row.pin, null);
    assert.equal(row.state, 'blocked');
    assert.match(row.reason, /Publishing disabled/);
    assert.equal(checkedBatch(original, locked).state.enabled, false);
    await exec(enable);
    await exec(migration);
    assert.equal((await snapshot()).enabled, true);
  });
  const ready = rowFor(await snapshot(), item);
  assert.ok(ready?.state === 'ready' && ready.accountId === page && ready.pin);
  const approvalItem = { id: item.id, revision: item.revision, pin: ready.pin, imageUrl: image('pera') };
  const approve = (items = [approvalItem], changes = {}) => batch('approve', { day, confirmed: true, items, ...changes });
  const noChange = check => withChange('SELECT 1', check);
  await t.test('the disabled timer blocks approval, manual wakeup and claims even with valid pins', async () => {
    await withChange(disable, () => invalid(approve()));
    await noChange(async () => {
      await approve();
      await exec("UPDATE private.autopilot_deliveries SET due_at=clock_timestamp()-interval '1 second'");
      await withChange(disable, async () => {
        await exec(tick);
        assert.equal(await requests(), 0);
      });
      await exec(tick);
      const id = await scalar("SELECT id FROM private.autopilot_deliveries");
      const nonce = await scalar("SELECT headers->>'x-trellis-delivery' FROM net.captured ORDER BY id DESC LIMIT 1");
      await withChange(disable, () => denied(delivery('claim', { id, nonce })));
      await delivery('claim', { id, nonce });
      await withChange(disable, () => denied(delivery('permitted', { id, nonce })));
    });
  });
  const changes = [
    "UPDATE private.meta_publish_grants SET expires_at=now()-interval '1 minute'",
    'UPDATE private.meta_publish_grants SET page_token_encrypted=gen_random_bytes(48)',
    'UPDATE private.meta_bindings SET page_token_encrypted=gen_random_bytes(48)',
    "UPDATE vault.secrets SET updated_at=updated_at+interval '1 second'",
    "UPDATE branches SET website_url='https://wrong.invalid/' WHERE slug='pera'",
    "UPDATE branches SET is_active=false WHERE slug='pera'",
    "UPDATE private.autopilot_items SET revision=revision+1 WHERE brand='pera'",
    "UPDATE private.autopilot_items SET status='held' WHERE brand='pera'",
    "UPDATE private.autopilot_items SET caption=caption||' Changed' WHERE brand='pera'",
  ];
  await t.test('approval is atomic and bound to the current pin, channel image, date and revision', async () => {
    for (const patch of [{ confirmed: false }, { day: '2000-01-01' }, { actorId: id(11) }]) {
      await invalid(approve(undefined, patch));
    }
    await invalid(approve([]));
    await invalid(approve([approvalItem, approvalItem]));
    for (const change of [
      { id: id(100) }, { revision: 1 }, { pin: '0'.repeat(64) }, { imageUrl: image('pera-home') },
      { imageUrl: image('pera', 'jpg') }, { imageUrl: image('pera') + '?changed' },
      { imageUrl: 'https://example.invalid/image.png' }, { accountId: page },
    ]) await invalid(approve([{ ...approvalItem, ...change }]));
    await invalid(approve([approvalItem, { ...approvalItem, id: original.items.find(x => x.brand === 'rekkrd').id }]));
    for (const change of changes) await withChange(change, () => invalid(approve()));
    await noChange(async () => {
      await decide('held');
      assert.equal(rowFor(await snapshot(), item).state, 'blocked');
      await invalid(approve());
      await decide('reviewed', 1);
      assert.equal(rowFor(await snapshot(), item).state, 'ready');
      await invalid(approve());
    });
    await noChange(async () => {
      await review('pause', {});
      await invalid(approve());
    });
    assert.deepEqual([await history(), await requests(), await jobs()], [0, 0, 0]);
  });

  const wake = async draft => {
    await scalar("UPDATE private.autopilot_deliveries SET due_at=clock_timestamp()-interval '1 second' WHERE item_id=$1 RETURNING id", [draft.id]);
    const before = await requests();
    await exec(tick);
    await exec(tick);
    assert.equal(await requests(), before + 1);
    const body = await scalar('SELECT body FROM net.captured ORDER BY id DESC LIMIT 1');
    assert.deepEqual(Object.keys(body), ['id']);
    const nonce = await scalar("SELECT headers->>'x-trellis-delivery' FROM net.captured ORDER BY id DESC LIMIT 1");
    assert.ok(/^[a-f0-9]{64}$/.test(nonce));
    assert.ok(await scalar(`SELECT url='https://horvjqqifgrzxesuxtfm.supabase.co/functions/v1/autopilot-delivery'
      AND headers=jsonb_build_object('Content-Type','application/json','x-trellis-delivery',$1::text)
      FROM net.captured ORDER BY id DESC LIMIT 1`, [nonce]));
    assert.ok(await scalar(`SELECT nonce_hash=sha256(convert_to($2,'UTF8')) AND nonce_until>clock_timestamp()
      AND NOT (to_jsonb(d)::text LIKE '%'||$2||'%') FROM private.autopilot_deliveries d WHERE id=$1`, [body.id, nonce]));
    return { ...body, nonce };
  };

  // A second candidate can arrive after the 11:00 library. Only the
  // preferred draft can be selected, and staging one consumes the slot.
  const addDiscovery = async (slug, date = day) => {
    const topic = 'topic_' + slug + '_fresh_0000000000000001';
    const [city, grid] = date === day ? ['Roswell', '51,99'] : ['Alpharetta', '53,101'];
    const brief = slug === '247-morning-brief';
    const detail = brief ? ` National Weather Service forecast for ${city}, GA, ${date}. ` +
      '08:00 local time 46°F, 0% chance of precipitation. 15:00 local time 51°F.' : '';
    return scalar(`INSERT INTO private.autopilot_items(day,branch_id,brand,channel,position,topic_id,
        question,caption,card,source,discovered)
      SELECT day,branch_id,brand,channel,1000101,$1,question,caption,
        card||jsonb_build_object('id',$1||'_facebook'),source||jsonb_build_object(
          'observedAt',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
          'url',$3::text,'evidence',(source->>'evidence')||$4::text),true
      FROM private.autopilot_items WHERE brand=$2 AND channel='facebook' AND day=$5 AND NOT discovered RETURNING id`,
      [topic, slug, brief ? `https://api.weather.gov/gridpoints/FFC/${grid}/forecast/hourly#${date}` :
        'https://hellopera.com/', detail, date]);
  };

  await t.test('a discovery takes precedence only before confirmation and cannot open another daily slot', () =>
    noChange(async () => {
      await noChange(async () => {
        const fresh = await addDiscovery('pera');
        const selected = await snapshot();
        assert.ok(selected.rows.some(r => r.id === fresh && r.state === 'ready'));
        assert.ok(!rowFor(selected, item));
        await invalid(approve());
      });
      await approve();
      await addDiscovery('pera');
      const scheduled = await snapshot();
      checkedBatch(await review('snapshot', {}), scheduled);
      assert.equal(rowFor(scheduled, item).state, 'queued');
      assert.equal(scheduled.rows.length, 10);
    }));

  await t.test('Morning Brief requires a discovery with current local forecast evidence', () =>
    noChange(async () => {
      await fixture.connectBrief();
      const brief = original.items.find(x => x.brand === '247-morning-brief');
      assert.equal(rowFor(await snapshot(), brief).state, 'blocked');
      const fresh = await addDiscovery(brief.brand);
      assert.equal(rowFor(await snapshot(), { id: fresh }).state, 'ready');
      for (const patch of [
        "source - 'observedAt'",
        "source || '{\"observedAt\":\"2023-01-01T12:00:00Z\"}'",
        "source || '{\"url\":\"https://247morningbrief.com/\"}'",
        "source || '{\"evidence\":\"unrelated\"}'",
        "jsonb_set(source, '{evidence}', to_jsonb(replace(source->>'evidence','Roswell','Alpharetta')))",
        "jsonb_set(source, '{evidence}', to_jsonb(replace(source->>'evidence','2026-12-30','2026-12-31')))",
        "jsonb_set(source, '{evidence}', to_jsonb((source->>'evidence') || ' Editorial fallback'))",
      ]) await withChange('UPDATE private.autopilot_items SET source=' + patch + ' WHERE discovered', async () => {
        assert.equal(rowFor(await snapshot(), { id: fresh }).state, 'blocked');
      });
    }));

  await t.test('the alternate Morning Brief date accepts only the matching Alpharetta grid', () =>
    noChange(async () => {
      await fixture.connectBrief();
      await atTime('2026-12-31T14:00:00Z', async () => {
        const { day: next } = await review('prepare', {});
        assert.equal(next, '2026-12-31');
        const id = await addDiscovery('247-morning-brief', next);
        const state = async () => rowFor(await batch('snapshot', { day: next }), { id }).state;
        assert.equal(await state(), 'ready');
        await exec(`UPDATE private.autopilot_items
          SET source=jsonb_set(source,'{url}',to_jsonb(replace(source->>'url','53,101','51,99'))) WHERE discovered`);
        assert.equal(await state(), 'blocked');
      });
    }));

  await t.test('the last five minutes before Eastern midnight block even an earlier approval pin', () =>
    atTime('2026-12-31T04:55:00Z', async () => {
      const row = rowFor(await snapshot(), item);
      assert.equal(row.state, 'blocked');
      assert.match(row.reason, /midnight/i);
      await invalid(approve());
      assert.equal(await jobs(), 0);
    }));

  await t.test('stop invalidates unused pins and an expired batch never wakes or renews itself', () =>
    noChange(async () => {
      await stop();
      await invalid(approve());
      const current = rowFor(await snapshot(), item);
      assert.ok(current.pin && current.pin !== ready.pin);
      await approve([{ ...approvalItem, pin: current.pin }]);
      await exec(tick);
      await exec("UPDATE private.autopilot_deliveries SET due_at=now()-interval '15 minutes', expires_at=now()-interval '1 minute'");
      await exec(tick);
      const expired = await snapshot();
      assert.equal(rowFor(expired, item).state, 'expired');
      assert.equal(expired.active, false);
      assert.equal(await requests(), 0);
      await invalid(approve([{ ...approvalItem, pin: current.pin }]));
    }));

  await t.test('an expired unclaimed wake-up ends the queued slot without another attempt', () =>
    noChange(async () => {
      await approve();
      const request = await wake(item);
      await exec("UPDATE private.autopilot_deliveries SET nonce_until=clock_timestamp()-interval '1 second'");
      await denied(delivery('claim', request));
      await exec(tick);
      const expired = await snapshot();
      assert.equal(rowFor(expired, item).state, 'expired');
      assert.equal(expired.active, false);
      await invalid(approve());
      assert.deepEqual([await history(), await requests(), await jobs()], [0, 1, 1]);
    }));

  await t.test('a matching post already in the shared scheduler blocks the batch, even after approval', () =>
    noChange(async () => {
      const conflicting = `INSERT INTO scheduled_social_posts(branch_id,branch_slug,platform,caption,scheduled_for)
        SELECT branch_id,brand,channel,caption,now() FROM private.autopilot_items WHERE brand='pera'`;
      await withChange(conflicting, () => invalid(approve()));
      await approve();
      const request = await wake(item);
      await withChange(conflicting, () => denied(delivery('claim', request)));
      const manual = { ...destination, imageUrl: approvalItem.imageUrl, caption: item.caption };
      const { reviewId } = await dispatch('prepare', manual);
      await dispatch('claim', { ...manual, reviewId });
      await denied(delivery('claim', request));
      assert.equal(await history(), 0);
    }));

  await t.test('Rejoice Facebook read access never grants publishing or replaces Instagram access', () =>
    noChange(async () => {
      const tokens = await fixture.connectRejoice();
      const facebook = original.items.find(r => r.brand === 'rejoice' && r.channel === 'facebook');
      const instagram = original.items.find(r => r.brand === 'rejoice' && r.channel === 'instagram');
      await exec(`UPDATE social_credentials SET legacy_page_token_encrypted=NULL WHERE platform='facebook';
        INSERT INTO private.meta_bindings(branch_id,branch_slug,platform,source_id,source_revision,app_label,
          page_id,page_name,approved_by,page_token_encrypted,verified_at,expires_at)
        SELECT b.id,b.slug,c.platform,c.id,private.meta_source_revision(c),'Rejoice',
          c.platform_metadata->>'page_id',c.platform_metadata->>'page_name','${id(11)}',
          pgp_sym_encrypt(gen_random_uuid()::text,get_encryption_key()),now(),now()+interval '1 day'
        FROM social_credentials c JOIN branches b ON b.id::text=c.branch_id
        WHERE b.slug='rejoice' AND c.platform='facebook'`);
      const current = await snapshot();
      const ig = rowFor(current, instagram);
      assert.equal(rowFor(current, facebook).state, 'blocked');
      assert.equal(ig.state, 'ready');
      assert.equal(ig.accountId, rejoiceIg);
      for (const change of [
        "UPDATE private.meta_bindings SET page_id='12345' WHERE branch_slug='rejoice'",
        "UPDATE social_credentials SET access_token_encrypted=NULL WHERE platform='instagram'",
      ]) await withChange(change, async () => assert.equal(rowFor(await snapshot(), instagram).state, 'blocked'));
      await approve([{ id: instagram.id, revision: instagram.revision, pin: ig.pin, imageUrl: image('rejoice', 'jpg') }]);
      const grant = await delivery('claim', await wake(instagram));
      assert.ok(grant.accountId === rejoiceIg && grant.pageToken === tokens.instagram && grant.appToken === tokens.appToken);
    }));

  await t.test('legacy Facebook and Instagram require separate matching grants, media and receipts', () =>
    noChange(async () => {
      const tokens = await fixture.connectRejoice();
      const facebook = original.items.find(r => r.brand === 'rejoice' && r.channel === 'facebook');
      const instagram = original.items.find(r => r.brand === 'rejoice' && r.channel === 'instagram');
      const current = await snapshot();
      checkedBatch(original, current);
      const select = draft => {
        const row = rowFor(current, draft);
        assert.equal(row.state, 'ready');
        return { id: draft.id, revision: draft.revision, pin: row.pin,
          imageUrl: image(draft.brand, draft.channel === 'facebook' ? 'png' : 'jpg') };
      };
      const fb = select(facebook), ig = select(instagram);
      await invalid(approve([fb, { ...ig, imageUrl: fb.imageUrl }]));
      assert.equal(await jobs(), 0);
      for (const [channel, change] of [
        ['facebook', 'legacy_page_token_encrypted=NULL'],
        ['facebook', "app_secret_encrypted=''"],
        ['facebook', "granted_scopes='[\"pages_show_list\",\"pages_read_engagement\"]'"],
        ['facebook', "app_id='99999'"],
        ['instagram', 'access_token_encrypted=NULL'],
        ['instagram', "granted_scopes='[\"instagram_basic\"]'"],
        ['instagram', "platform_metadata=platform_metadata||'{\"page_id\":\"11111\"}'"],
        ['instagram', "platform_user_id='11111'"],
        ['instagram', "token_expires_at=now()-interval '1 day'"],
        ['instagram', 'is_valid=false'],
      ]) await withChange("UPDATE social_credentials SET " + change + " WHERE platform='" + channel + "'", async () => {
        assert.equal(rowFor(await snapshot(), channel === 'facebook' ? facebook : instagram).state, 'blocked');
        await invalid(approve([fb, ig]));
      });
      await approve([fb, ig]);
      const first = await wake(facebook);
      const inspect = await delivery('inspect', first);
      assert.ok(!('appToken' in inspect) && !('pageToken' in inspect));
      await withChange("UPDATE social_credentials SET app_secret_encrypted='replaced'", () => denied(delivery('claim', first)));
      const post = await delivery('claim', first);
      assert.ok(post.pageToken === tokens.facebook && post.appToken === tokens.appToken &&
        post.accountId === rejoicePage && post.legacy);
      const firstReceipt = { ...first, postId: rejoicePage + '_891' };
      await withChange("UPDATE private.autopilot_items SET caption='Edited' WHERE brand='rejoice'",
        () => denied(delivery('record', firstReceipt)));
      assert.deepEqual(await delivery('record', firstReceipt), { success: true });
      const second = await wake(instagram);
      const photo = { id: second.id, digest };
      await denied(delivery('photo', photo));
      await denied(delivery('claim', { ...second, nonce: first.nonce }));
      const igClaim = await delivery('claim', second);
      assert.ok(igClaim.pageToken === tokens.instagram && igClaim.appToken === tokens.appToken &&
        igClaim.accountId === rejoiceIg && igClaim.legacy);
      await denied(delivery('photo', { ...photo, digest: '0'.repeat(64) }));
      assert.deepEqual(await delivery('photo', photo), { imageUrl: ig.imageUrl });
      await withChange("UPDATE social_credentials SET is_valid=false WHERE platform='instagram'", async () => {
        await denied(delivery('photo', photo));
        await denied(delivery('permitted', second));
      });
      assert.deepEqual(await delivery('permitted', second), { success: true });
      await denied(delivery('record', { ...second, postId: rejoicePage + '_891' }));
      const receipt = { ...second, postId: '91715' };
      for (let pass = 0; pass < 2; pass++) await delivery('record', receipt);
      await denied(delivery('photo', photo));
      assert.equal(await history(), 2);
      assert.ok(await scalar("SELECT bool_and(status='published' AND source='autopilot') FROM scheduled_social_posts"));
      checkedBatch(original, await snapshot());
    }));

  await t.test('stop cancels queued work and invalidates stale confirmations without a history write', () =>
    noChange(async () => {
      const queued = await approve();
      assert.ok(queued.active && rowFor(queued, item).state === 'queued');
      await invalid(approve());
      assert.equal(await jobs(), 1);
      const stopped = await stop();
      assert.equal(stopped.active, false);
      assert.equal(rowFor(stopped, item).state, 'cancelled');
      await invalid(approve());
      await exec(tick);
      assert.deepEqual([await history(), await requests()], [0, 0]);
    }));

  await t.test('a queued job survives schema replay, but claim checks all live inputs again', () =>
    noChange(async () => {
      const queued = await approve();
      checkedBatch(original, queued);
      await exec(migration);
      assert.equal(await jobs(), 1);
      assert.equal(rowFor(await snapshot(), item).state, 'queued');
      const request = await wake(item);
      for (const role of ['authenticated', 'anon']) await denied(delivery('inspect', request, role, { role: 'service_role' }));
      await denied(delivery('claim', request, 'service_role', { role: 'authenticated' }));
      for (const patch of [{ id: id(100) }, { nonce: '0'.repeat(64) }, { pageId: page }]) {
        await denied(delivery('claim', { ...request, ...patch }));
      }
      const inspect = await delivery('inspect', request);
      assert.ok(inspect.imageUrl === approvalItem.imageUrl && inspect.accountId === page && inspect.brand === item.brand);
      assert.doesNotMatch(Object.keys(inspect).join(','), /token|secret/i);
      await denied(delivery('permitted', request));
      for (const change of [...changes,
        "UPDATE trellis_users SET status='disabled'",
        "UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 minute'",
        "UPDATE private.autopilot_deliveries SET nonce_until=clock_timestamp()-interval '1 minute'",
      ]) await withChange(change, () => denied(delivery('claim', request)));
      for (const pause of [stop, () => review('pause', {})]) await noChange(async () => {
        await pause();
        await denied(delivery('claim', request));
      });
      assert.equal(await history(), 0);
    }));

  await t.test('an ambiguous provider result is never retried and never counted as a publication', () =>
    noChange(async () => {
      await approve();
      const request = await wake(item);
      await delivery('claim', request);
      await stop();
      await denied(delivery('permitted', request));
      await delivery('record', { ...request, postId: null });
      await denied(delivery('record', { ...request, postId: page + '_122' }));
      await denied(delivery('claim', request));
      await invalid(approve());
      await exec(tick);
      assert.equal(rowFor(await snapshot(), item).state, 'uncertain');
      assert.deepEqual([await history(), await requests()], [0, 1]);
    }));

  await t.test('logout after the claim blocks further handoff but preserves the exact receipt', () =>
    noChange(async () => {
      await approve();
      const request = await wake(item);
      await delivery('claim', request);
      await exec('DELETE FROM auth.sessions');
      await denied(delivery('permitted', request));
      await denied(delivery('record', { ...request, nonce: 'f'.repeat(64), postId: page + '_847' }));
      assert.deepEqual(await delivery('record', { ...request, postId: page + '_847' }), { success: true });
      assert.equal(await history(), 1);
      assert.ok(await scalar(`SELECT s.post_id=d.post_id AND d.status='sent' AND s.status='published'
        FROM private.meta_facebook_dispatches d JOIN scheduled_social_posts s ON d.history_id=s.id`));
    }));

  await t.test('the same Page can claim once and only a matching receipt enters published history', async () => {
    await approve();
    const request = await wake(item);
    const receipt = { ...request, postId: page + '_123' };
    await denied(delivery('record', receipt));
    const claimed = await delivery('claim', request);
    assert.ok(claimed.pageToken === pageToken && !('appToken' in claimed) &&
      claimed.accountId === page && claimed.caption === item.caption);
    await denied(delivery('claim', request));
    await denied(delivery('photo', { id: request.id, digest }));
    assert.deepEqual(await delivery('permitted', request), { success: true });
    await denied(delivery('record', { ...request, postId: '1234_567' }));
    assert.equal(await history(), 0);
    for (let pass = 0; pass < 2; pass++) await delivery('record', receipt);
    await denied(delivery('record', { ...request, postId: null }));
    await denied(delivery('claim', request));
    await invalid(approve());
    await exec(tick);
    const result = await snapshot();
    checkedBatch(original, result);
    assert.equal(rowFor(result, item).state, 'sent');
    assert.equal(rowFor(result, item).postId, receipt.postId);
    assert.deepEqual([await history(), await requests(), await jobs()], [1, 1, 1]);
    assert.ok(await scalar(`SELECT status='published' AND branch_slug='pera' AND platform='facebook'
      AND media_urls=jsonb_build_array($1::text) AND post_id=$2 AND caption=$3 FROM scheduled_social_posts`,
      [approvalItem.imageUrl, receipt.postId, item.caption]));
  });
  await exec('ROLLBACK');
});

test('Trellis Rejoice replaces only a failed read setup and isolates publishing from Instagram', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-30T18:00:00Z') });
  const fixture = await batchFixture(t);
  const { scalar, exec, withChange, installed, review, batch, delivery, dispatch,
    setup, oauth, connect, legacy, destination } = fixture;
  const app = '981570941560809';
  const slot = 'trellis_rejoice_meta_app_secret';
  const branch = slug => scalar('SELECT id FROM branches WHERE slug=$1', [slug]);
  const actor = { actorId: id(11), sessionId: id(31), branchId: await branch('rejoice'), platform: 'facebook' };
  const options = async (extra = {}) => (await oauth('options', { ...actor, ...extra })).bindings;
  const stage = name => scalar(`INSERT INTO vault.secrets(name,secret) VALUES ($1,
    encode(pgp_sym_encrypt(md5(gen_random_uuid()::text),get_encryption_key()),'base64')) RETURNING true`, [name]);
  const status = () => setup('status', actor);
  const confirm = (operator, { pageId, appId, revision }) => ({ ...operator, pageId, appId, revision });
  const identity = (state, expected = null) => withChange(`SET LOCAL ROLE service_role;
    SET LOCAL request.jwt.claims='{"role":"service_role"}'`, async () => {
    const valid = await scalar(`SELECT result->>'state'=$2 AND result->>'access_token' IS NOT DISTINCT FROM $3
      FROM public.get_rejoice_identity($1) AS result`, [actor.branchId, state, expected]);
    assert.ok(valid);
  });

  // Reproduce the failed login via the original RPCs, including its rotation receipt.
  await exec(await installed('AUTOPILOT_BATCH_SQL'));
  const { instagram } = await fixture.connectRejoice();
  await exec("UPDATE social_credentials SET legacy_page_token_encrypted=NULL WHERE platform='facebook'");
  await stage('trellis_rejoice_meta_next');
  const original = { ...actor, branchId: await branch('frontageiq') };
  await legacy('adminRotate', confirm(original, await legacy('adminStatus', original)));
  const [old] = await options();
  const oldLogin = { ...actor, bindingId: old.id, pageId: rejoicePage, instagramId: null };
  const { attemptId } = await oauth('begin', oldLogin);
  await oauth('fail', { ...actor, attemptId });
  const oldBinding = await scalar('SELECT binding_id FROM private.meta_attempts WHERE id=$1', [attemptId]);
  await fixture.publishGrant();
  const previous = await review('snapshot', {});
  const { day } = previous;
  const draft = channel => previous.items.find(x => x.brand === 'rejoice' && x.channel === channel);
  const snapshot = () => batch('snapshot', { day });
  const baseline = await snapshot();
  const unchanged = () => scalar(`SELECT
    (SELECT count(*)=2 FROM public.social_credentials)
    AND NOT EXISTS(TABLE public.social_credentials EXCEPT TABLE old_credentials)
    AND NOT EXISTS(TABLE old_rotation EXCEPT TABLE private.meta_admin_audit)
    AND NOT EXISTS(TABLE old_attempts EXCEPT TABLE private.meta_attempts)
    AND NOT EXISTS(TABLE prior_grants EXCEPT TABLE private.meta_publish_grants)`);
  await exec(`CREATE TEMP TABLE old_credentials AS TABLE public.social_credentials;
    CREATE TEMP TABLE old_rotation AS TABLE private.meta_admin_audit;
    CREATE TEMP TABLE old_attempts AS TABLE private.meta_attempts;
    CREATE TEMP TABLE prior_grants AS TABLE private.meta_publish_grants`);
  const migration = await installed('TRELLIS_REJOICE_SQL');
  await exec(migration);
  await exec(migration);
  assert.ok(await unchanged());
  assert.deepEqual(await snapshot(), baseline);
  await identity('absent');
  assert.equal((await status()).state, 'missing_secret');
  await stage(slot);
  await exec('COMMIT; BEGIN READ ONLY');
  const ready = await status();
  await exec("COMMIT; BEGIN; SET LOCAL cron.timezone='UTC'");
  const approval = confirm(actor, ready);
  await t.test('only a fresh, authorized confirmation of the exact failed setup is accepted', async () => {
    assert.deepEqual([ready.state, ready.appLabel, ready.appId, ready.pageId, ready.pageName],
      ['ready', 'Trellis Rejoice', app, rejoicePage, 'Rejoice, the app']);
    assert.deepEqual(await options(), []);
    await invalid(oauth('begin', oldLogin));
    for (const role of ['anon', 'authenticated']) {
      await denied(setup('approve', approval, role));
      assert.equal(await scalar("SELECT has_function_privilege($1,'public.get_rejoice_identity(uuid)','EXECUTE')", [role]), false);
    }
    for (const patch of [{ branchId: destination.branchId }, { platform: 'instagram' }, { pageId: page },
      { appId: old.appId }, { sessionId: id(32) }, { actorId: id(13), sessionId: id(33) },
      { actorId: id(14), sessionId: id(34) }]) await denied(setup('approve', { ...approval, ...patch }));
    for (const change of [
      "UPDATE vault.secrets SET updated_at=updated_at+interval '1 second' WHERE name='" + slot + "'",
      "UPDATE private.meta_bindings SET page_token_encrypted=gen_random_bytes(48), verified_at=now(), expires_at=now()+interval '1 day' WHERE branch_slug='rejoice'",
      "UPDATE private.meta_attempts SET status='pending' WHERE status='failed'",
      "UPDATE private.meta_attempts SET status='cancelled' WHERE status='failed'",
      "UPDATE private.meta_attempts SET actor_id='" + id(12) + "' WHERE status='failed'",
      "UPDATE social_credentials SET expires_at=now()-interval '1 hour' WHERE platform='facebook'",
      "UPDATE social_credentials SET app_id='1111' WHERE platform='instagram'",
      "DELETE FROM private.meta_admin_audit WHERE action='adminRotate'",
    ]) await withChange(change, () => denied(setup('approve', approval)));
    assert.equal((await status()).state, 'ready');
    assert.ok(await unchanged());
  });

  await setup('approve', approval);
  await denied(setup('approve', approval));
  const [binding] = await options();
  const route = { ...actor, bindingId: binding.id, pageId: rejoicePage };
  const manual = { ...route, caption: 'A new draft', imageUrl: image('rejoice') };
  await t.test('the old binding is retired without granting read or publishing access', async () => {
    await identity('unverified');
    assert.equal((await status()).state, 'approved');
    assert.deepEqual([binding.appId, binding.appLabel, binding.connected], [app, 'Trellis Rejoice', false]);
    assert.ok(await scalar(`SELECT count(*)=1 FROM private.trellis_meta_page_approvals a
      JOIN private.meta_bindings old ON old.id=a.replaced_id
      WHERE a.binding_id=$1 AND a.replaced_id=$2 AND a.app_id=$3 AND old.revoked_at IS NOT NULL
        AND old.page_token_encrypted IS NULL AND old.app_label='Rejoice'`, [binding.id, oldBinding, app]));
    assert.deepEqual(await options({ publishing: true }), []);
    await invalid(oauth('begin', oldLogin));
    await invalid(oauth('begin', { ...route, instagramId: null, publishing: true, confirmed: true }));
    await invalid(oauth('begin', { ...route, instagramId: null, bindingId: destination.bindingId }));
    await invalid(dispatch('prepare', manual));
    assert.ok(await unchanged());
  });

  const read = await connect(route, false, app);
  await t.test('a read grant never doubles as a publishing grant', async () => {
    await identity('active', read);
    assert.equal((await options())[0].connected, true);
    assert.equal((await options({ publishing: true }))[0].connected, false);
    assert.equal(rowFor(await snapshot(), draft('facebook')).accountId, null);
    await invalid(dispatch('prepare', manual));
    await invalid(oauth('begin', { ...route, instagramId: null, publishing: true }));
  });
  const write = await connect(route, true, app);
  await t.test('a separate publishing grant leaves delivery disabled and the other connections intact', async () => {
    const preview = await snapshot();
    // Replay the Schema Engine's historical checks with the fifth app already saved.
    for (const key of ['TRELLIS_META_APP_SQL', 'TRELLIS_SWEETWATER_PERA_SQL',
      'TRELLIS_FACEBOOK_PUBLISHING_SQL', 'AUTOPILOT_BATCH_SQL', 'TRELLIS_REJOICE_SQL']) {
      await exec(await installed(key));
    }
    assert.ok(await scalar(`SELECT count(*)=2 AND bool_and(convalidated) FROM pg_constraint
      WHERE (conrelid='private.meta_bindings'::regclass AND conname='meta_app_source')
         OR (conrelid='private.trellis_meta_page_approvals'::regclass AND conname='trellis_meta_page_approvals_app_id_check')`));
    assert.deepEqual(await snapshot(), preview);
    await identity('active', read);
    checkedBatch(previous, preview);
    assert.equal(preview.enabled, false);
    assert.equal(rowFor(preview, draft('facebook')).accountId, rejoicePage);
    assert.equal(rowFor(preview, draft('instagram')).accountId, rejoiceIg);
    assert.equal((await options({ publishing: true }))[0].connected, true);
    assert.ok(preview.rows.every(row => row.state === 'blocked' && row.pin === null));
    await exec('SELECT private.autopilot_tick()');
    assert.ok(await scalar(`SELECT NOT EXISTS(TABLE net.captured) AND NOT EXISTS(TABLE private.autopilot_deliveries)
      AND NOT EXISTS(TABLE scheduled_social_posts) AND NOT EXISTS(TABLE private.meta_facebook_dispatches)`));
    assert.ok(await unchanged());
  });

  await t.test('expiry or revocation cannot restore the previous Facebook login', async () => {
    await withChange("UPDATE vault.secrets SET updated_at=updated_at+interval '1 second' WHERE name='" + slot + "'", async () => {
      await identity('revoked');
      await invalid(dispatch('prepare', manual));
    });
    await withChange(`UPDATE private.meta_bindings SET expires_at=now()-interval '1 minute'
      WHERE branch_slug='rejoice' AND revoked_at IS NULL`, async () => {
      await identity('expired');
      await invalid(dispatch('prepare', manual));
    });
    await withChange('SELECT 1', async () => {
      await oauth('revoke', { ...actor, bindingId: binding.id });
      await identity('revoked');
      await invalid(oauth('begin', oldLogin));
      await invalid(dispatch('prepare', manual));
      assert.equal(rowFor(await snapshot(), draft('instagram')).accountId, rejoiceIg);
    });
  });

  await t.test('only the approved Page and media can claim the new grant', () =>
    withChange('SELECT 1', async () => {
      for (const change of [{ pageId: page }, { branchId: destination.branchId }, { bindingId: oldBinding },
        { bindingId: destination.bindingId }, { imageUrl: image('pera') }]) {
        await invalid(dispatch('prepare', { ...manual, ...change }));
      }
      const { reviewId } = await dispatch('prepare', manual);
      const claim = { ...manual, reviewId };
      for (const change of [
        "UPDATE vault.secrets SET updated_at=updated_at+interval '1 second' WHERE name='" + slot + "'",
        "UPDATE private.meta_bindings SET page_token_encrypted=gen_random_bytes(48) WHERE branch_slug='rejoice' AND revoked_at IS NULL",
      ]) await withChange(change, () => invalid(dispatch('claim', claim)));
      const receipt = await dispatch('claim', claim);
      assert.ok(receipt.appId === app && receipt.pageId === rejoicePage && receipt.pageToken === write &&
        receipt.pageToken !== read && receipt.pageToken !== instagram);
      await invalid(dispatch('claim', claim));
    }));

  await t.test('the simulated delivery worker receives distinct Facebook and Instagram grants', () =>
    withChange("UPDATE cron.job SET active=true WHERE jobname='trellis-autopilot-delivery'", async () => {
      const current = await snapshot();
      const items = ['facebook', 'instagram'].map(channel => {
        const item = draft(channel);
        const { pin, state } = rowFor(current, item);
        assert.equal(state, 'ready');
        return { id: item.id, revision: item.revision, pin, imageUrl: image('rejoice', channel === 'facebook' ? 'png' : 'jpg') };
      });
      await batch('approve', { day, items, confirmed: true });
      for (const item of items) {
        await scalar(`UPDATE private.autopilot_deliveries SET due_at=clock_timestamp()-interval '1 second'
          WHERE item_id=$1 RETURNING id`, [item.id]);
        await exec('SELECT private.autopilot_tick()');
        const request = await scalar(`SELECT body||jsonb_build_object('nonce',headers->>'x-trellis-delivery')
          FROM net.captured ORDER BY id DESC LIMIT 1`);
        const grant = await delivery('claim', request);
        if (item === items[0]) {
          assert.ok(grant.legacy === false && grant.appId === app && grant.accountId === rejoicePage &&
            grant.pageToken === write && !('appToken' in grant));
        } else {
          assert.ok(grant.legacy === true && grant.appId === old.appId && grant.accountId === rejoiceIg &&
            grant.pageToken === instagram);
        }
        await denied(delivery('claim', request));
      }
      assert.ok(await unchanged());
    }));
  await exec('ROLLBACK');
});
