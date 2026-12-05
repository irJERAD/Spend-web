// App logic: ingest new purchases, decide ask-or-auto-classify, rate, push, remind.
import { enc, dec, loadAll, getSettings } from './store.mjs';
import { isRateable, toRow, updateMerchantStats, removeFromStats, isFlagged, patternOf, sameDayBand } from './ingest.mjs';
import { buildModel, looAccuracy, suggest, learningStatus } from './model.mjs';

const needsRank = (r) => !(r && r.rank);
const money = (a) => '$' + a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ---------- state ----------
let cache = { sig: '', acc: null };
export async function loadState(ctx) {
  const [P, R, N] = await Promise.all([loadAll(ctx.store, 'p/'), loadAll(ctx.store, 'r/'), loadAll(ctx.store, 'n/')]);
  const purchases = P.map(([, v]) => v), ratings = Object.fromEntries(R), notify = Object.fromEntries(N);
  const cfg = await getSettings(ctx.store);
  const model = buildModel(purchases, ratings);
  const sig = model.rated.map((p) => p.id + ratings[p.id].rank + (ratings[p.id].impulse ? 1 : 0)).sort().join('|');
  if (cache.sig !== sig) cache = { sig, acc: looAccuracy(model.rated, ratings) };
  const status = learningStatus(model, cache.acc, cfg);
  return { purchases, ratings, notify, cfg, model, status };
}

export function viewOf(state) {
  const { purchases, ratings, notify, model, status } = state;
  const list = purchases
    .map((p) => ({ ...p, rating: ratings[p.id] || null, suggestion: ratings[p.id]?.by === 'user' ? null : suggest(model, p), asked: !!notify[p.id] }))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const needs = Object.keys(notify).filter((id) => needsRank(ratings[id])).length;
  return { purchases: list, status, needs, settings: state.cfg };
}

async function needsCount(ctx) {
  const [N, R] = await Promise.all([ctx.store.list('n/'), loadAll(ctx.store, 'r/')]);
  const rated = new Set(R.filter(([, v]) => v && v.rank).map(([k]) => k));
  return N.filter((k) => !rated.has(dec(k.slice(2)))).length;
}

// ---------- push ----------
async function subs(ctx) {
  const [W, I] = await Promise.all([loadAll(ctx.store, 's/web/'), loadAll(ctx.store, 's/ios/')]);
  return { web: W, ios: I };
}

export async function pushToAll(ctx, { title, body, id, tag, badge, silentClear = false }) {
  if (!ctx.push) return { web: 0, ios: 0 };
  const s = await subs(ctx);
  let web = 0, ios = 0;
  if (!silentClear) {
    for (const [k, sub] of s.web) {
      const r = await ctx.push.sendWeb(sub, { title, body, id, tag, badge, url: id ? `/#p=${encodeURIComponent(id)}` : '/' });
      if (r === 'ok') web++; else if (r === 'gone') await ctx.store.del('s/web/' + k);
    }
  }
  for (const [k, sub] of s.ios) {
    const payload = silentClear
      ? { aps: { 'content-available': 1, badge }, clear: id }
      : { aps: { alert: { title, body }, sound: 'default', badge, category: 'CLASSIFY', 'thread-id': 'purchases', 'interruption-level': 'time-sensitive' }, id };
    const r = await ctx.push.sendApns(sub.token, payload, { silent: silentClear });
    if (r === 'ok') ios++; else if (r === 'gone') await ctx.store.del('s/ios/' + k);
  }
  return { web, ios };
}

async function notifyPurchase(ctx, row, state, { reminder }) {
  const sug = state ? suggest(state.model, row) : null;
  const hint = sug && state.model.rated.length >= 10 ? ` Guess: ${sug.rank} (${Math.round(sug.p * 100)}%).` : '';
  const badge = await needsCount(ctx);
  return pushToAll(ctx, {
    title: `${row.merchant} ${money(row.amount)}`,
    body: (reminder ? 'Still needs a rating.' : 'New purchase. Rate it now.') + hint,
    id: row.id, tag: 'txn-' + row.id, badge,
  });
}

export async function clearPush(ctx, id) {
  const badge = await needsCount(ctx);
  return pushToAll(ctx, { id, badge, silentClear: true });
}

// ---------- ingest ----------
export async function ingest(ctx, txs, { live = true } = {}) {
  const out = { added: 0, updated: 0, skipped: 0, auto: 0, asked: 0 };
  const now = ctx.now ? ctx.now() : Date.now();
  for (const t of txs) {
    if (!isRateable(t)) { out.skipped++; continue; }
    const base = toRow(t);
    let prev = await ctx.store.get('p/' + enc(base.id));
    if (!prev && base.pendingId) prev = await supersede(ctx, base.pendingId, base.id);
    const mKey = 'm/' + enc(base.merchant);
    const stats = updateMerchantStats(await ctx.store.get(mKey), base);
    await ctx.store.set(mKey, stats);
    const dKey = 'd/' + base.date;
    const day = (await ctx.store.get(dKey)) || [];
    if (!day.includes(base.id)) { day.push(base.id); await ctx.store.set(dKey, day); }
    const row = {
      ...base,
      first_time: prev ? prev.first_time : Object.keys(stats.items).length === 1 ? 1 : 0,
      same_day_band: prev && prev.same_day_band ? prev.same_day_band : sameDayBand(day.length),
      flagged: isFlagged(base, stats),
      pattern: patternOf(stats),
      live: prev ? prev.live : live,
      createdAt: prev ? prev.createdAt : now,
    };
    await ctx.store.set('p/' + enc(row.id), row);
    if (prev) { out.updated++; continue; }
    out.added++;
    if (!live) continue;
    // New purchase: auto-classify if the app has earned that, otherwise ask.
    const state = await loadState(ctx);
    const sug = suggest(state.model, row);
    if (state.status.ready && sug && sug.p >= state.cfg.confidence) {
      await ctx.store.set('r/' + enc(row.id), { rank: sug.rank, impulse: sug.impulse, by: 'auto', at: now, p: sug.p });
      out.auto++;
    } else {
      await ctx.store.set('n/' + enc(row.id), { c: 1, last: now });
      await notifyPurchase(ctx, row, state, { reminder: false });
      out.asked++;
    }
  }
  return out;
}

// A posted transaction replaces the pending one it came from; keep its rating and reminder state.
async function supersede(ctx, oldId, newId) {
  const old = await ctx.store.get('p/' + enc(oldId));
  if (!old) return null;
  for (const pre of ['r/', 'n/']) {
    const v = await ctx.store.get(pre + enc(oldId));
    if (v) { await ctx.store.set(pre + enc(newId), v); await ctx.store.del(pre + enc(oldId)); }
  }
  const mKey = 'm/' + enc(old.merchant);
  const stats = await ctx.store.get(mKey);
  if (stats) await ctx.store.set(mKey, removeFromStats(stats, oldId));
  const dKey = 'd/' + old.date;
  const day = (await ctx.store.get(dKey)) || [];
  await ctx.store.set(dKey, day.filter((i) => i !== oldId));
  await ctx.store.del('p/' + enc(oldId));
  return old;
}

// ---------- rating ----------
export async function rate(ctx, id, patch) {
  const p = await ctx.store.get('p/' + enc(id));
  if (!p) return { error: 'unknown purchase', status: 404 };
  const cur = (await ctx.store.get('r/' + enc(id))) || {};
  const rank = patch.rank !== undefined ? patch.rank : cur.rank || '';
  const impulse = patch.impulse !== undefined ? !!patch.impulse : !!cur.impulse;
  if (rank && !['regret', 'neutral', 'positive', 'investment'].includes(rank)) return { error: 'bad rank', status: 400 };
  if (!rank && !impulse) await ctx.store.del('r/' + enc(id));
  else await ctx.store.set('r/' + enc(id), { rank, impulse, by: 'user', at: ctx.now ? ctx.now() : Date.now() });
  if (rank) await clearPush(ctx, id);
  return { ok: true };
}

// Accept the app's current guesses as your own ratings (used by "accept confident suggestions").
export async function acceptSuggestions(ctx, ids, minP) {
  const state = await loadState(ctx);
  const byId = Object.fromEntries(state.purchases.map((p) => [p.id, p]));
  let n = 0;
  for (const id of ids) {
    const p = byId[id], r = state.ratings[id];
    if (!p || (r && r.by === 'user' && r.rank)) continue;
    const sug = suggest(state.model, p);
    if (!sug || sug.p < minP) continue;
    await rate(ctx, id, { rank: sug.rank, impulse: sug.impulse || !!(r && r.impulse) });
    n++;
  }
  return n;
}

// ---------- reminders and digest ----------
export function localParts(ms, tz) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hour: 'numeric', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' });
  const o = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { hour: Number(o.hour), date: `${o.year}-${o.month}-${o.day}` };
}

export async function runReminders(ctx) {
  const now = ctx.now ? ctx.now() : Date.now();
  const state = await loadState(ctx);
  const { cfg } = state;
  const { hour, date } = localParts(now, cfg.tz);
  const quiet = cfg.quietStart > cfg.quietEnd ? hour >= cfg.quietStart || hour < cfg.quietEnd : hour >= cfg.quietStart && hour < cfg.quietEnd;
  const out = { reminded: 0, digest: false };
  if (!quiet) {
    for (const [id, st] of Object.entries(state.notify)) {
      if (!needsRank(state.ratings[id]) || st.c >= cfg.maxReminders || now - st.last < cfg.reminderHours * 3600e3) continue;
      const row = state.purchases.find((p) => p.id === id);
      if (!row) continue;
      await notifyPurchase(ctx, row, state, { reminder: true });
      await ctx.store.set('n/' + enc(id), { c: st.c + 1, last: now });
      out.reminded++;
    }
  }
  const dg = (await ctx.store.get('digest')) || {};
  if (hour === cfg.digestHour && dg.date !== date) {
    const auto = state.purchases.filter((p) => state.ratings[p.id]?.by === 'auto' && now - state.ratings[p.id].at < 26 * 3600e3);
    await ctx.store.set('digest', { date });
    if (auto.length) {
      const total = auto.reduce((s, p) => s + p.amount, 0);
      await pushToAll(ctx, {
        title: `${auto.length} purchase${auto.length > 1 ? 's' : ''} sorted for you`,
        body: `${money(total)} classified automatically. Tap to check them.`, tag: 'digest', badge: await needsCount(ctx),
      });
      out.digest = true;
    }
  }
  return out;
}
