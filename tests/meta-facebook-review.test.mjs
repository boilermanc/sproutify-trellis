import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { verifiedFacebookPhoto } from '../supabase/functions/social-oauth/facebook-post.mjs';
import {
  allowsManualFacebook, checkFacebookReceipt, checkFacebookReview, facebookDestination,
  prepareFacebookPost, sendFacebookPost,
} from '../services/facebookPostService.ts';
import { trellisPages } from '../services/metaConnectionService.ts';

test('Rejoice has a dedicated login but no manual review or send path', async t => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected network request'));
  const rejoice = trellisPages.find(page => page.slug === 'rejoice');
  assert.ok(rejoice);
  const manual = trellisPages.filter(allowsManualFacebook);
  assert.deepEqual(manual.map(page => page.slug), ['frontageiq', '247-morning-brief', 'sweetwater-technology', 'pera']);
  const draft = { caption: 'Example', imageUrl: null };
  for (const page of [rejoice, { ...rejoice, slug: 'pera' }, { ...manual[0], pageId: rejoice.pageId }]) {
    const target = { page, branchId: crypto.randomUUID(), bindingId: crypto.randomUUID() };
    const review = { ...draft, success: true, pageId: page.pageId, pageName: page.pageName, appId: page.appId,
      reviewId: crypto.randomUUID(), expiresAt: new Date(Date.now() + 600000).toISOString() };
    assert.equal(await facebookDestination(target.branchId, page), null);
    await assert.rejects(prepareFacebookPost(target, draft), /Manual publishing is unavailable/);
    await assert.rejects(sendFacebookPost(target, review), /Manual publishing is unavailable/);
  }
});

test('public storage cannot change the reviewed photo or trigger arbitrary fetches', async () => {
  const photo = new Uint8Array([82,73,70,70,10,32,16,7,87,69,66,80]);
  const hash = createHash('sha256').update(photo).digest('hex');
  const url = 'https://horvjqqifgrzxesuxtfm.supabase.co/storage/v1/object/public/avatars/social/pera-1700000000000-' + hash + '.webp';
  const response = (bytes, type='image/webp') => new Response(bytes, { headers: { 'Content-Type': type } });
  const blob = await verifiedFacebookPhoto(url, async (requested, options) => {
    assert.equal(requested, url);
    assert.equal(options.redirect, 'error');
    return response(photo);
  });
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), photo);
  await assert.rejects(verifiedFacebookPhoto(url, async () => response(new Uint8Array([0]))), /changed/);
  await assert.rejects(verifiedFacebookPhoto(url, async () => response(photo, 'text/html')), /Invalid/);
  await assert.rejects(verifiedFacebookPhoto(url, async () => new Response(photo, {headers:{'content-type':'image/webp','content-length':'8500000'}})), /Invalid/);
  for (const changed of [url + '?x=1',url.replace('.supabase.co','.example.org'),url.replace(hash,'random')]) {
    await assert.rejects(verifiedFacebookPhoto(changed, () => assert.fail('Not a Trellis URL')), /Invalid photo URL/);
  }
});

test('review and receipt are bound to the exact app, Page and content', () => {
  for (const page of trellisPages) {
    const draft = { caption: 'Example caption', imageUrl: null };
    const target = { page, bindingId: crypto.randomUUID(), branchId: crypto.randomUUID() };
    const result = { success:true, ...draft, pageId:page.pageId, pageName:page.pageName, appId:page.appId,
      expiresAt:new Date(Date.now()+600000).toISOString(), reviewId:crypto.randomUUID() };
    assert.deepEqual(checkFacebookReview(result,target,draft),result);
    for (const change of [{pageId:'44'},{pageName:'Pera Home'},{appId:'2'},{caption:'other'},
      {expiresAt:'2020-01-01T00:00:00Z'},{imageUrl:'https://example.org/picture.jpg'},{privateValue:'unexpected'}]) {
      assert.throws(()=>checkFacebookReview({...result,...change},target,draft));
    }
    const receipt = {success:true,pageId:page.pageId,postId:page.pageId+'_99'};
    assert.equal(checkFacebookReceipt(receipt,page.pageId),receipt.postId);
    assert.throws(()=>checkFacebookReceipt({...receipt,postId:'1_99'},page.pageId));
  }
});
