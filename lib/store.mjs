// Tiny key/value store. Netlify Blobs in production, a Map in tests and local dev.
// Keys: p/<id> purchase, r/<id> rating, n/<id> notify state, m/<merchant> merchant stats,
//       s/web/<hash> and s/ios/<token> push subscriptions, cfg settings, ev/<id> handled webhook events.

export function memoryStore(seed = {}) {
  const m = new Map(Object.entries(seed).map(([k, v]) => [k, JSON.stringify(v)]));
  return {
    async get(k) { return m.has(k) ? JSON.parse(m.get(k)) : null; },
    async set(k, v) { m.set(k, JSON.stringify(v)); },
    async del(k) { m.delete(k); },
    async list(prefix) { return [...m.keys()].filter((k) => k.startsWith(prefix)).sort(); },
  };
}

export async function blobStore() {
  const { getStore } = await import('@netlify/blobs');
  const s = getStore('pft');
  return {
    async get(k) { return (await s.get(k, { type: 'json' })) ?? null; },
    async set(k, v) { await s.setJSON(k, v); },
    async del(k) { await s.delete(k); },
    async list(prefix) {
      const out = [];
      for await (const page of s.list({ prefix, paginate: true })) for (const b of page.blobs) out.push(b.key);
      return out.sort();
    },
  };
}

export const enc = (s) => encodeURIComponent(s).replace(/%/g, '~');
export const dec = (s) => decodeURIComponent(s.replace(/~/g, '%'));

// Read many keys with limited concurrency.
export async function getMany(store, keys, limit = 20) {
  const out = new Array(keys.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, keys.length) }, async () => {
    while (i < keys.length) { const j = i++; out[j] = await store.get(keys[j]); }
  }));
  return out;
}

export async function loadAll(store, prefix) {
  const keys = await store.list(prefix);
  const vals = await getMany(store, keys);
  return keys.map((k, i) => [dec(k.slice(prefix.length)), vals[i]]).filter(([, v]) => v);
}

export const DEFAULTS = {
  minRated: 50,        // how many purchases you must rate yourself before auto-classifying
  minAccuracy: 0.8,    // how often the app must be right on your own ratings (leave-one-out)
  confidence: 0.8,     // how sure it must be before it classifies a new purchase without asking
  reminderHours: 3,    // hours between reminders for an unclassified purchase
  maxReminders: 6,     // reminders stop after this many pushes per purchase
  quietStart: 22,      // no reminders from this local hour...
  quietEnd: 8,         // ...until this one (new-purchase alerts are never held back)
  digestHour: 8,       // local hour for the daily summary of auto-classified purchases
  tz: 'America/Los_Angeles',
};

export async function getSettings(store) {
  return { ...DEFAULTS, ...((await store.get('cfg')) || {}) };
}
