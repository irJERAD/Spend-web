(() => {
  const RANKS = [['regret', 'Regret'], ['neutral', 'Neutral'], ['positive', 'Good'], ['investment', 'Investment']];
  const LBL = Object.fromEntries(RANKS);
  const app = document.getElementById('app');
  const S = { token: localStorage.getItem('pft_token') || '', data: null, tab: 'rate', filter: 'needs', focus: null, skipped: new Set(), imp: {}, undo: null, msg: '', busy: false };
  const money = (a) => '$' + Number(a).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const day = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v == null) continue;
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'value') e.value = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
    return e;
  }

  async function api(method, path, body) {
    const r = await fetch(path, { method, headers: { authorization: 'Bearer ' + S.token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 401) { S.token = ''; localStorage.removeItem('pft_token'); S.data = null; render(); throw new Error('Wrong access token'); }
    if (!r.ok) throw new Error('Server said ' + r.status);
    return r.json();
  }

  async function load() {
    try { S.data = await api('GET', '/api/state'); S.msg = ''; } catch (e) { S.msg = e.message; }
    if (navigator.setAppBadge) navigator.setAppBadge(S.data ? S.data.needs : 0).catch(() => {});
    render();
  }

  async function act(fn) {
    if (S.busy) return;
    S.busy = true;
    try { await fn(); } catch (e) { S.msg = e.message; }
    S.busy = false;
    await load();
  }

  async function closeNotification(id) {
    try { const reg = await navigator.serviceWorker.ready; (await reg.getNotifications({ tag: 'txn-' + id })).forEach((n) => n.close()); } catch { /* not supported */ }
  }

  // ---------- which purchase to show ----------
  function queue() {
    const d = S.data, learning = !d.status.ready;
    const seenG = new Set(), seenM = new Set();
    d.purchases.forEach((p) => { if (p.rating && p.rating.by === 'user' && p.rating.rank) { seenG.add(p.group); seenM.add(p.merchant); } });
    const todo = d.purchases.filter((p) => !(p.rating && p.rating.by === 'user' && p.rating.rank));
    const score = (p) => {
      let s = 0;
      if (S.skipped.has(p.id)) s -= 1000;
      if (p.asked && !p.rating) s += 500;           // new purchases you were notified about come first
      else if (p.rating) s -= 200;                    // auto-classified ones are for review, after the unrated
      if (p.suggestion) s += (1 - p.suggestion.p) * 4 + Math.log(p.amount + 1) * 0.4;
      else s += Math.log(p.amount + 1) + (seenG.has(p.group) ? 0 : 2) + (seenM.has(p.merchant) ? 0 : 1);
      return s + (learning ? 0 : 0);
    };
    return todo.map((p) => [p, score(p)]).sort((a, b) => b[1] - a[1]).map((x) => x[0]);
  }

  // ---------- views ----------
  function progress() {
    const st = S.data.status, total = S.data.purchases.length;
    const pct = Math.min(100, (st.rated / Math.max(1, st.minRated)) * 100);
    const acc = st.accuracy == null ? 'not enough ratings yet' : Math.round(st.accuracy * 100) + '% right on your own ratings';
    return h('div', { class: 'card' },
      h('div', { class: 'row between' }, h('span', { class: 'big' }, `${st.rated} rated`), h('span', { class: 'muted' }, `of ${total}`)),
      h('div', { class: 'bar', role: 'img', 'aria-label': `${st.rated} of ${st.minRated} ratings needed` }, h('i', { style: `width:${pct}%` })),
      h('p', { class: 'muted' }, st.ready
        ? `Auto mode is on. The app classifies what it is sure about and only asks about the rest. ${acc}.`
        : `Learning mode: every new purchase sends you a notification until you rate it. Auto mode starts at ${st.minRated} ratings and ${Math.round(st.minAccuracy * 100)}% accuracy; now ${acc}.`));
  }

  function card(p) {
    const imp = p.id in S.imp ? S.imp[p.id] : (p.rating ? !!p.rating.impulse : !!(p.suggestion && p.suggestion.impulse));
    const cur = p.rating && p.rating.rank;
    const sug = p.suggestion;
    return h('div', { class: 'card' },
      h('div', { class: 'row between' }, h('strong', { style: 'font-size:1.2rem' }, p.merchant, p.flagged ? h('span', { class: 'flag' }, 'looks impulsive') : null), h('span', { class: 'amt big' }, money(p.amount))),
      h('p', { class: 'muted' }, [day(p.date), p.group, p.channel.toLowerCase(), p.dow, p.first_time ? 'first time here' : 'repeat merchant'].join(' · ')),
      p.rating && p.rating.by === 'auto' ? h('p', { class: 'muted' }, `Auto-classified as ${LBL[p.rating.rank]}. Confirm or change it.`) : null,
      sug && !(p.rating && p.rating.by === 'user') ? h('p', null, 'Best guess: ', h('strong', { class: 'r-' + sug.rank }, LBL[sug.rank]), ` (${Math.round(sug.p * 100)}%)`, sug.impulse ? ', impulse' : '') : null,
      h('div', { class: 'ranks' }, RANKS.map(([k, label]) => h('button', { class: 'r-' + k + (cur === k ? ' on' : ''), onclick: () => rateCard(p, k, imp) }, label))),
      h('div', { class: 'row between wrap' },
        h('button', { class: imp ? 'on' : '', 'aria-pressed': String(imp), onclick: () => { S.imp[p.id] = !imp; render(); } }, 'Impulse buy: ' + (imp ? 'yes' : 'no')),
        S.focus ? h('button', { onclick: () => { S.focus = null; render(); } }, 'Back') : h('button', { onclick: () => { S.skipped.add(p.id); render(); } }, 'Skip')));
  }

  function rateCard(p, rank, imp) {
    act(async () => {
      S.undo = { id: p.id, prev: p.rating ? { rank: p.rating.rank || '', impulse: !!p.rating.impulse } : { rank: '', impulse: false }, label: p.merchant };
      await api('POST', '/api/rate', { id: p.id, rank, impulse: imp });
      delete S.imp[p.id]; S.focus = null;
      closeNotification(p.id);
    });
  }

  function rateTab() {
    const d = S.data, q = queue();
    const target = S.focus ? d.purchases.find((p) => p.id === S.focus) : q[0];
    const confident = d.purchases.filter((p) => !p.rating && p.suggestion && p.suggestion.p >= d.settings.confidence);
    return h('div', null,
      progress(),
      d.needs ? h('div', { class: 'notice' }, `${d.needs} new purchase${d.needs > 1 ? 's' : ''} waiting for your rating.`) : null,
      S.undo ? h('div', { class: 'row between' }, h('span', { class: 'muted' }, `Rated ${S.undo.label}.`), h('button', { class: 'small', onclick: () => act(async () => { await api('POST', '/api/rate', { id: S.undo.id, ...S.undo.prev }); S.undo = null; }) }, 'Undo')) : null,
      target ? card(target) : h('div', { class: 'card' }, h('p', null, 'Everything is rated. New purchases will show up here and send you a notification.')),
      !S.focus && confident.length >= 3 ? h('button', { class: 'primary', style: 'width:100%', onclick: () => act(async () => { await api('POST', '/api/accept', { ids: confident.map((p) => p.id) }); }) }, `Accept ${confident.length} confident suggestions`) : null,
      !S.focus && q.length > 1 ? h('p', { class: 'muted' }, `${q.length - 1} more to go.`) : null);
  }

  function listTab() {
    const d = S.data, f = S.filter;
    const rows = d.purchases.filter((p) => f === 'all' || (f === 'needs' && !(p.rating && p.rating.rank)) || (f === 'auto' && p.rating && p.rating.by === 'auto') || (f === 'rated' && p.rating && p.rating.by === 'user' && p.rating.rank));
    const chips = [['needs', 'Needs rating'], ['auto', 'Auto'], ['rated', 'Rated'], ['all', 'All']];
    return h('div', null,
      h('h1', null, 'Purchases'),
      h('div', { class: 'chips' }, chips.map(([k, l]) => h('button', { class: f === k ? 'on' : '', onclick: () => { S.filter = k; render(); } }, l))),
      h('div', { class: 'card' }, rows.length ? rows.slice(0, 150).map((p) => h('div', { class: 'item', onclick: () => { S.focus = p.id; S.tab = 'rate'; render(); window.scrollTo(0, 0); } },
        h('div', { class: 'row between' },
          h('span', null, h('strong', null, p.merchant), p.rating && p.rating.rank ? h('span', { class: 'pill r-' + p.rating.rank }, LBL[p.rating.rank] + (p.rating.by === 'auto' ? ' · auto' : '')) : null, p.rating && p.rating.impulse ? h('span', { class: 'flag' }, 'impulse') : null),
          h('span', { class: 'amt' }, money(p.amount))),
        h('div', { class: 'muted' }, day(p.date) + ' · ' + p.group))) : h('p', { class: 'muted' }, 'Nothing here.')));
  }

  const b64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), (c) => c.charCodeAt(0));
  async function enablePush() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('Push is not available here. On iPhone, add this app to your Home Screen first, then open it from there.');
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications were not allowed. Turn them on in Settings > Notifications.');
    const cfg = await (await fetch('/api/config')).json();
    if (!cfg.vapidPublicKey) throw new Error('The server has no push keys yet. Add the VAPID keys in Netlify.');
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(cfg.vapidPublicKey) }));
    await api('POST', '/api/subscribe/web', { subscription: sub.toJSON() });
    S.msg = 'Notifications are on for this device.';
  }

  function settingsTab() {
    const c = S.data.settings, standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    const num = (key, label, scale = 1, step = 1) => h('label', { class: 'field' }, h('span', null, label),
      h('input', { type: 'number', step: String(step), value: String(Math.round(c[key] * scale * 100) / 100), onchange: (e) => act(async () => { await api('PUT', '/api/settings', { [key]: Number(e.target.value) / scale }); }) }));
    return h('div', null,
      h('h1', null, 'Settings'),
      h('div', { class: 'card' }, h('h2', { style: 'margin-top:0' }, 'Notifications'),
        !standalone ? h('div', { class: 'notice' }, 'On iPhone, tap Share, then Add to Home Screen, and open the app from the new icon. Notifications only work from there.') : null,
        h('p', { class: 'muted' }, 'Permission: ' + (window.Notification ? Notification.permission : 'unsupported')),
        h('div', { class: 'row wrap' }, h('button', { class: 'primary', onclick: () => act(enablePush) }, 'Turn on notifications'), h('button', { onclick: () => act(async () => { const r = await api('POST', '/api/test-push', {}); S.msg = `Sent to ${r.web} browser and ${r.ios} iPhone devices.`; }) }, 'Send a test'))),
      h('div', { class: 'card' }, h('h2', { style: 'margin-top:0' }, 'When the app takes over'),
        h('p', { class: 'muted' }, 'Until both numbers are met, every new purchase asks you. After that, only purchases it is unsure about do.'),
        num('minRated', 'Ratings needed from you'), num('minAccuracy', 'Accuracy needed (%)', 100), num('confidence', 'Confidence to classify without asking (%)', 100)),
      h('div', { class: 'card' }, h('h2', { style: 'margin-top:0' }, 'Reminders'),
        h('p', { class: 'muted' }, 'Unrated purchases keep reminding you. New-purchase alerts are never held back; reminders pause overnight.'),
        num('reminderHours', 'Hours between reminders'), num('maxReminders', 'Most reminders per purchase'), num('quietStart', 'Quiet from (hour, 0-23)'), num('quietEnd', 'Quiet until (hour, 0-23)'), num('digestHour', 'Daily summary hour (0-23)')),
      h('div', { class: 'card' }, h('button', { onclick: () => { localStorage.removeItem('pft_token'); S.token = ''; S.data = null; render(); } }, 'Sign out of this device')));
  }

  function login() {
    let v = '';
    return h('div', null, h('h1', null, 'Spend'), h('p', { class: 'muted' }, 'Enter the access token you set in Netlify (APP_TOKEN).'),
      S.msg ? h('div', { class: 'notice' }, S.msg) : null,
      h('label', { class: 'field' }, h('span', null, 'Access token'), h('input', { type: 'password', autocomplete: 'current-password', oninput: (e) => { v = e.target.value.trim(); } })),
      h('button', { class: 'primary', onclick: () => { if (!v) return; S.token = v; localStorage.setItem('pft_token', v); S.msg = ''; load(); } }, 'Connect'));
  }

  function render() {
    const keep = window.scrollY;
    app.replaceChildren();
    if (!S.token) { app.append(login()); return; }
    if (!S.data) { app.append(h('p', { class: 'muted', style: 'margin-top:40px' }, S.msg || 'Loading...')); return; }
    if (S.msg) app.append(h('div', { class: 'notice', role: 'status' }, S.msg));
    app.append(S.tab === 'rate' ? rateTab() : S.tab === 'list' ? listTab() : settingsTab());
    const tab = (k, label, extra) => h('button', { class: S.tab === k ? 'on' : '', onclick: () => { S.tab = k; S.focus = null; render(); window.scrollTo(0, 0); } }, label, extra);
    app.append(h('nav', null, tab('rate', 'Rate', S.data.needs ? h('span', { class: 'badge' }, S.data.needs) : null), tab('list', 'Purchases'), tab('settings', 'Settings')));
    window.scrollTo(0, keep);
  }

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  const fromHash = () => { const m = /[#&]p=([^&]+)/.exec(location.hash); if (m) { S.focus = decodeURIComponent(m[1]); S.tab = 'rate'; } };
  window.addEventListener('hashchange', () => { fromHash(); render(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.token) load(); });
  setInterval(() => { if (!document.hidden && S.token && !S.busy) load(); }, 60000);
  fromHash();
  if (S.token) load(); else render();
})();
