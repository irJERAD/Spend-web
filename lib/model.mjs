// Naive Bayes classifier over purchase features. Trained only on ratings the user gave themselves.

export const RANKS = ['regret', 'neutral', 'positive', 'investment'];
export const FEATS = [
  ['merchant', 3], ['group', 1.5], ['amount_band', 1], ['channel', 0.5],
  ['dow', 0.5], ['first_time', 0.7], ['same_day_band', 0.5], ['dom_band', 0.3],
];

export function train(rows, label, classes) {
  const cc = {}, fc = {};
  classes.forEach((c) => { cc[c] = 0; fc[c] = {}; });
  let n = 0;
  for (const p of rows) {
    const c = label(p);
    if (!(c in cc)) continue;
    cc[c]++; n++;
    for (const [f] of FEATS) { const k = f + '=' + p[f]; fc[c][k] = (fc[c][k] || 0) + 1; }
  }
  return { cc, fc, n, classes };
}

export function predict(m, p) {
  const lg = {}; let mx = -Infinity;
  for (const c of m.classes) {
    let l = Math.log((m.cc[c] + 1) / (m.n + m.classes.length));
    for (const [f, w] of FEATS) l += w * Math.log(((m.fc[c][f + '=' + p[f]] || 0) + 0.5) / (m.cc[c] + 1.5));
    lg[c] = l; if (l > mx) mx = l;
  }
  const pr = {}; let sum = 0;
  for (const c of m.classes) { pr[c] = Math.exp(lg[c] - mx); sum += pr[c]; }
  let best = null;
  for (const c of m.classes) { pr[c] /= sum; if (!best || pr[c] > pr[best]) best = c; }
  return { c: best, p: pr[best], pr };
}

// purchases: [{...row}], ratings: {id: {rank, impulse, by}}
export function userRated(purchases, ratings) {
  return purchases.filter((p) => { const r = ratings[p.id]; return r && r.by === 'user' && r.rank; });
}

export function buildModel(purchases, ratings) {
  const rated = userRated(purchases, ratings);
  const mr = rated.length ? train(rated, (p) => ratings[p.id].rank, RANKS) : null;
  const mi = rated.length ? train(rated, (p) => (ratings[p.id].impulse ? 'yes' : 'no'), ['yes', 'no']) : null;
  return { rated, mr, mi };
}

// Leave-one-out accuracy: how often the app would have guessed your rank for a purchase it had not seen.
export function looAccuracy(rated, ratings) {
  if (rated.length < 5) return null;
  let ok = 0;
  for (const q of rated) {
    const m = train(rated.filter((x) => x !== q), (p) => ratings[p.id].rank, RANKS);
    if (predict(m, q).c === ratings[q.id].rank) ok++;
  }
  return ok / rated.length;
}

export function suggest(model, p) {
  if (!model.mr) return null;
  const a = predict(model.mr, p), b = predict(model.mi, p);
  return { rank: a.c, p: Math.round(a.p * 1000) / 1000, impulse: b.c === 'yes' && b.p >= 0.6, ip: Math.round(b.p * 1000) / 1000 };
}

export function learningStatus(model, acc, cfg) {
  const n = model.rated.length;
  return {
    rated: n,
    accuracy: acc,
    minRated: cfg.minRated,
    minAccuracy: cfg.minAccuracy,
    ready: n >= cfg.minRated && acc !== null && acc >= cfg.minAccuracy,
  };
}
