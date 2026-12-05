// Request handling, independent of Netlify so it can be tested and run locally.
import { timingSafeEqual, createHash } from 'node:crypto';
import { enc, DEFAULTS, getSettings } from './store.mjs';
import { loadState, viewOf, rate, acceptSuggestions, ingest, pushToAll, runReminders } from './core.mjs';
import { updateMerchantStats } from './ingest.mjs';
import { verifyWebhook } from './verify.mjs';

const json = (status, body) => ({ status, body });
const safeEq = (a, b) => {
  const x = createHash('sha256').update(String(a)).digest(), y = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(x, y);
};

export async function handleWebhook(ctx, rawBody, headers) {
  if (!verifyWebhook(rawBody, headers, ctx.env.BANKSYNC_WEBHOOK_SECRET, ctx.now ? ctx.now() : Date.now())) return json(400, { error: 'bad signature' });
  let ev;
  try { ev = JSON.parse(rawBody); } catch { return json(400, { error: 'bad json' }); }
  if (await ctx.store.get('ev/' + enc(ev.id))) return json(200, { duplicate: true });
  await ctx.store.set('ev/' + enc(ev.id), { at: Date.now() });
  if (ev.type !== 'transactions.delta') return json(200, { ignored: ev.type });
  return json(200, await ingest(ctx, ev.data || [], { live: true }));
}

export async function handle(ctx, { method, path, headers = {}, body }) {
  const route = path.replace(/^\/api/, '') || '/';
  if (method === 'GET' && route === '/health') return json(200, { ok: true });
  if (method === 'GET' && route === '/config') {
    return json(200, { vapidPublicKey: ctx.env.VAPID_PUBLIC_KEY || null, push: { web: !!ctx.env.VAPID_PUBLIC_KEY, ios: !!ctx.env.APNS_KEY } });
  }
  const token = (headers.authorization || headers.Authorization || '').replace(/^Bearer /i, '');
  if (!ctx.env.APP_TOKEN || !token || !safeEq(token, ctx.env.APP_TOKEN)) return json(401, { error: 'unauthorized' });

  if (method === 'GET' && route === '/state') return json(200, viewOf(await loadState(ctx)));

  if (method === 'POST' && route === '/rate') {
    if (!body || typeof body.id !== 'string') return json(400, { error: 'id required' });
    const patch = {};
    if ('rank' in body) patch.rank = String(body.rank || '');
    if ('impulse' in body) patch.impulse = !!body.impulse;
    const r = await rate(ctx, body.id, patch);
    return r.error ? json(r.status, { error: r.error }) : json(200, { ok: true });
  }

  if (method === 'POST' && route === '/accept') {
    const cfg = await getSettings(ctx.store);
    const n = await acceptSuggestions(ctx, Array.isArray(body?.ids) ? body.ids : [], Number(body?.minP) || cfg.confidence);
    return json(200, { accepted: n });
  }

  if (method === 'PUT' && route === '/settings') {
    const cur = await getSettings(ctx.store), next = { ...cur };
    for (const k of Object.keys(DEFAULTS)) {
      if (!(k in (body || {}))) continue;
      if (k === 'tz') { if (typeof body.tz === 'string') next.tz = body.tz; } else if (Number.isFinite(Number(body[k]))) next[k] = Number(body[k]);
    }
    await ctx.store.set('cfg', next);
    return json(200, next);
  }

  if (route === '/subscribe/web') {
    const sub = body?.subscription;
    if (!sub?.endpoint) return json(400, { error: 'subscription required' });
    const key = createHash('sha256').update(sub.endpoint).digest('hex').slice(0, 32);
    if (method === 'POST') await ctx.store.set('s/web/' + key, sub);
    else if (method === 'DELETE') await ctx.store.del('s/web/' + key);
    else return json(405, { error: 'method' });
    return json(200, { ok: true });
  }
  if (route === '/subscribe/ios') {
    const t = body?.token;
    if (typeof t !== 'string' || !/^[0-9a-fA-F]{32,200}$/.test(t)) return json(400, { error: 'token required' });
    if (method === 'POST') await ctx.store.set('s/ios/' + t, { token: t });
    else if (method === 'DELETE') await ctx.store.del('s/ios/' + t);
    else return json(405, { error: 'method' });
    return json(200, { ok: true });
  }

  if (method === 'POST' && route === '/test-push') {
    const r = await pushToAll(ctx, { title: 'Test notification', body: 'Push is working.', tag: 'test', badge: 0 });
    return json(200, r);
  }

  if (method === 'POST' && route === '/remind') return json(200, await runReminders(ctx));

  // Load existing purchases (from the dashboard export) without notifying about them.
  if (method === 'POST' && route === '/import') {
    const rows = Array.isArray(body?.rows) ? body.rows : [];
    let n = 0;
    for (const r of rows) {
      if (!r?.id || !r.merchant || !r.date) continue;
      const row = { ...r, live: false, createdAt: Date.now() };
      await ctx.store.set('p/' + enc(row.id), row);
      await ctx.store.set('m/' + enc(row.merchant), updateMerchantStats(await ctx.store.get('m/' + enc(row.merchant)), row));
      const day = (await ctx.store.get('d/' + row.date)) || [];
      if (!day.includes(row.id)) await ctx.store.set('d/' + row.date, [...day, row.id]);
      n++;
    }
    return json(200, { imported: n });
  }

  return json(404, { error: 'not found' });
}
