import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTestCtx, subscribeBoth, seedRows, tx, webhookRequest } from './helpers.mjs';
import { handle, handleWebhook } from '../lib/router.mjs';
import { verifyWebhook, signWebhook } from '../lib/verify.mjs';
import { runReminders, loadState } from '../lib/core.mjs';
import { isRateable, normMerchant, groupOf } from '../lib/ingest.mjs';

const auth = { authorization: 'Bearer tok' };
const api = (ctx, method, path, body) => handle(ctx, { method, path, headers: auth, body });

test('webhook signatures: valid, tampered, stale', () => {
  const secret = 'whsec_' + Buffer.from('abc').toString('base64'), body = '{"a":1}', now = 1_800_000_000_000, ts = String(now / 1000);
  const sig = signWebhook('e1', ts, body, secret);
  assert.equal(verifyWebhook(body, { 'webhook-id': 'e1', 'webhook-timestamp': ts, 'webhook-signature': sig }, secret, now), true);
  assert.equal(verifyWebhook(body + ' ', { 'webhook-id': 'e1', 'webhook-timestamp': ts, 'webhook-signature': sig }, secret, now), false);
  assert.equal(verifyWebhook(body, { 'webhook-id': 'e1', 'webhook-timestamp': ts, 'webhook-signature': sig }, secret, now + 400_000), false);
  assert.equal(verifyWebhook(body, { 'webhook-id': 'e1', 'webhook-timestamp': ts, 'webhook-signature': 'v1,AAAA ' + sig }, secret, now), true);
});

test('only optional purchases are rateable', () => {
  assert.equal(isRateable(tx({})), true);
  assert.equal(isRateable(tx({ amount: 50 })), false); // money in
  assert.equal(isRateable(tx({ category: 'Transfer Out Account Transfer' })), false);
  assert.equal(isRateable(tx({ category: 'Food And Drink Groceries' })), false);
  assert.equal(isRateable(tx({ category: 'Rent And Utilities Electric' })), false);
  assert.equal(groupOf('Food And Drink Restaurant')[0], 'Dining out');
  assert.equal(normMerchant({ description: 'TST*Kokage Sushi #1234 SAN DIEGO' }), 'Kokage Sushi');
});

test('API needs the token', async () => {
  const { ctx } = makeTestCtx();
  assert.equal((await handle(ctx, { method: 'GET', path: '/api/state', headers: {} })).status, 401);
  assert.equal((await handle(ctx, { method: 'GET', path: '/api/state', headers: { authorization: 'Bearer nope' } })).status, 401);
  assert.equal((await handle(ctx, { method: 'GET', path: '/api/config' })).status, 200);
});

test('webhook rejects bad signature and ignores duplicates', async () => {
  const { ctx } = makeTestCtx();
  const { body, headers } = webhookRequest(ctx, [tx({ merchantName: 'Dup Shop' })], 'evt_dup');
  assert.equal((await handleWebhook(ctx, body, { ...headers, 'webhook-signature': 'v1,AAAA' })).status, 400);
  assert.equal((await handleWebhook(ctx, body, headers)).body.added, 1);
  assert.equal((await handleWebhook(ctx, body, headers)).body.duplicate, true);
});

test('learning mode: a new purchase pushes to web and iPhone with a badge, until rated', async () => {
  const { ctx, sent } = makeTestCtx();
  await subscribeBoth(ctx);
  const { body, headers } = webhookRequest(ctx, [tx({ id: 'A1', merchantName: 'Brand New Place', amount: -45.5 })]);
  const r = await handleWebhook(ctx, body, headers);
  assert.deepEqual([r.body.added, r.body.asked, r.body.auto], [1, 1, 0]);
  assert.equal(sent.length, 2);
  const ios = sent.find((s) => s.kind === 'ios').p;
  assert.equal(ios.aps.category, 'CLASSIFY');
  assert.equal(ios.aps['interruption-level'], 'time-sensitive');
  assert.equal(ios.aps.badge, 1);
  assert.match(ios.aps.alert.title, /Brand New Place \$45\.50/);
  sent.length = 0;
  assert.equal((await api(ctx, 'POST', '/api/rate', { id: 'A1', rank: 'regret' })).status, 200);
  // rating clears: silent push to iPhone with badge 0
  const clear = sent.find((s) => s.silent);
  assert.equal(clear.p.clear, 'A1'); assert.equal(clear.p.aps.badge, 0);
  const st = (await api(ctx, 'GET', '/api/state')).body;
  assert.equal(st.needs, 0);
  assert.equal(st.purchases[0].rating.rank, 'regret');
});

test('impulse alone does not count as classified', async () => {
  const { ctx } = makeTestCtx();
  const { body, headers } = webhookRequest(ctx, [tx({ id: 'B1', merchantName: 'Whim Store' })]);
  await handleWebhook(ctx, body, headers);
  await api(ctx, 'POST', '/api/rate', { id: 'B1', impulse: true });
  assert.equal((await api(ctx, 'GET', '/api/state')).body.needs, 1);
  await api(ctx, 'POST', '/api/rate', { id: 'B1', rank: 'neutral' });
  const st = (await api(ctx, 'GET', '/api/state')).body;
  assert.equal(st.needs, 0); assert.equal(st.purchases[0].rating.impulse, true);
  await api(ctx, 'POST', '/api/rate', { id: 'B1', rank: '', impulse: false });
  assert.equal((await api(ctx, 'GET', '/api/state')).body.purchases[0].rating, null);
});

test('pending then posted: one purchase, rating and reminders carry over', async () => {
  const { ctx, sent } = makeTestCtx();
  await subscribeBoth(ctx);
  let w = webhookRequest(ctx, [tx({ id: 'PEND', merchantName: 'Cafe Pending', pending: true, amount: -12 })]);
  await handleWebhook(ctx, w.body, w.headers);
  await api(ctx, 'POST', '/api/rate', { id: 'PEND', rank: 'positive' });
  sent.length = 0;
  w = webhookRequest(ctx, [tx({ id: 'POSTED', pendingTransactionId: 'PEND', merchantName: 'Cafe Pending', pending: false, amount: -12.4 })]);
  const r = await handleWebhook(ctx, w.body, w.headers);
  assert.equal(r.body.updated, 1); assert.equal(r.body.added, 0); assert.equal(r.body.asked, 0); // same purchase, already rated, not asked again
  const st = (await api(ctx, 'GET', '/api/state')).body;
  const rows = st.purchases.filter((p) => p.merchant === 'Cafe Pending');
  assert.equal(rows.length, 1); assert.equal(rows[0].id, 'POSTED'); assert.equal(rows[0].rating.rank, 'positive');
});

test('import loads history silently', async () => {
  const { ctx, sent } = makeTestCtx();
  await subscribeBoth(ctx);
  const rows = seedRows();
  assert.equal((await api(ctx, 'POST', '/api/import', { rows })).body.imported, rows.length);
  assert.equal(sent.length, 0);
  const st = (await api(ctx, 'GET', '/api/state')).body;
  assert.equal(st.purchases.length, rows.length); assert.equal(st.needs, 0); assert.equal(st.status.ready, false);
});

test('after enough accurate ratings the app classifies on its own; unsure ones still ask', async () => {
  const { ctx, sent } = makeTestCtx();
  await subscribeBoth(ctx);
  const rows = seedRows();
  await api(ctx, 'POST', '/api/import', { rows });
  // A consistent rater: dining is neutral, shopping regret, travel investment, everything else good. Impulse = shopping.
  const rule = (p) => (p.group === 'Dining out' ? 'neutral' : p.group === 'Shopping' ? 'regret' : p.group === 'Travel' ? 'investment' : 'positive');
  for (const p of rows.slice(0, 120)) await api(ctx, 'POST', '/api/rate', { id: p.id, rank: rule(p), impulse: p.group === 'Shopping' });
  await api(ctx, 'PUT', '/api/settings', { minRated: 50, minAccuracy: 0.6 });
  const st = (await api(ctx, 'GET', '/api/state')).body;
  assert.equal(st.status.rated, 120);
  assert.ok(st.status.accuracy > 0.6, 'accuracy ' + st.status.accuracy);
  assert.equal(st.status.ready, true);
  sent.length = 0;
  const known = rows.find((p) => p.group === 'Dining out').merchant;
  let w = webhookRequest(ctx, [tx({ id: 'AUTO1', merchantName: known, category: 'Food And Drink Restaurant', amount: -30 })]);
  const r1 = (await handleWebhook(ctx, w.body, w.headers)).body;
  assert.equal(r1.auto, 1); assert.equal(sent.length, 0);
  const auto = (await api(ctx, 'GET', '/api/state')).body.purchases.find((p) => p.id === 'AUTO1');
  assert.equal(auto.rating.by, 'auto'); assert.equal(auto.rating.rank, 'neutral');
  // raise the bar so nothing is confident enough: it asks again
  await api(ctx, 'PUT', '/api/settings', { confidence: 0.9999 });
  w = webhookRequest(ctx, [tx({ id: 'ASK1', merchantName: 'Totally Unknown Co', amount: -80, category: 'Entertainment Other' })]);
  const r2 = (await handleWebhook(ctx, w.body, w.headers)).body;
  assert.equal(r2.asked, 1); assert.ok(sent.length >= 2);
  // auto ratings are not training data until you confirm them
  const s2 = await loadState(ctx);
  assert.equal(s2.model.rated.length, 120);
});

test('reminders: spaced, capped, quiet at night, stop once rated', async () => {
  const { ctx, sent, t } = makeTestCtx(Date.UTC(2026, 11, 4, 18, 0, 0)); // 10:00 Pacific
  await subscribeBoth(ctx);
  const w = webhookRequest(ctx, [tx({ id: 'R1', merchantName: 'Remind Me Shop' })]);
  await handleWebhook(ctx, w.body, w.headers);
  sent.length = 0;
  t.now += 1 * 3600e3; assert.equal((await runReminders(ctx)).reminded, 0); // too soon
  t.now += 2.1 * 3600e3; assert.equal((await runReminders(ctx)).reminded, 1); // 3h later
  assert.match(sent.find((s) => s.kind === 'ios').p.aps.alert.body, /Still needs a rating/);
  sent.length = 0;
  t.now = Date.UTC(2026, 11, 5, 8, 0, 0); // midnight Pacific: quiet hours
  assert.equal((await runReminders(ctx)).reminded, 0);
  t.now = Date.UTC(2026, 11, 5, 17, 0, 0); // 9:00 Pacific
  assert.equal((await runReminders(ctx)).reminded, 1);
  await api(ctx, 'POST', '/api/rate', { id: 'R1', rank: 'neutral' });
  sent.length = 0;
  t.now += 4 * 3600e3; assert.equal((await runReminders(ctx)).reminded, 0);
  // cap
  const w2 = webhookRequest(ctx, [tx({ id: 'R2', merchantName: 'Capped Shop' })]);
  await handleWebhook(ctx, w2.body, w2.headers);
  let total = 0;
  for (let i = 0; i < 12; i++) { t.now += 3.1 * 3600e3; if (new Date(t.now).getUTCHours() >= 6 && new Date(t.now).getUTCHours() < 16) t.now += 10 * 3600e3; total += (await runReminders(ctx)).reminded; }
  assert.ok(total <= 5, 'sent ' + total); // 1 initial + at most 5 reminders (maxReminders 6)
});

test('daily summary lists auto-classified purchases once', async () => {
  const { ctx, sent, t } = makeTestCtx(Date.UTC(2026, 11, 4, 16, 0, 0)); // 8:00 Pacific
  await subscribeBoth(ctx);
  await ctx.store.set('p/X', { id: 'X', amount: 20, merchant: 'M', date: '2026-12-04' });
  await ctx.store.set('r/X', { rank: 'neutral', impulse: false, by: 'auto', at: t.now - 3600e3 });
  assert.equal((await runReminders(ctx)).digest, true);
  assert.match(sent[0].p.title ?? sent[0].p.aps.alert.title, /1 purchase sorted/);
  sent.length = 0;
  assert.equal((await runReminders(ctx)).digest, false);
});

test('subscriptions: bad tokens refused, dead endpoints removed', async () => {
  const { ctx } = makeTestCtx();
  assert.equal((await api(ctx, 'POST', '/api/subscribe/ios', { token: 'nope' })).status, 400);
  assert.equal((await api(ctx, 'POST', '/api/subscribe/ios', { token: 'cd'.repeat(32) })).status, 200);
  assert.equal((await api(ctx, 'POST', '/api/subscribe/web', { subscription: { endpoint: 'https://x/y', keys: {} } })).status, 200);
  ctx.push.sendWeb = async () => 'gone';
  await api(ctx, 'POST', '/api/test-push', {});
  assert.equal((await ctx.store.list('s/web/')).length, 0);
});
