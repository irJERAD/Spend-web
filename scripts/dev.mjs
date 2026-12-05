// Local dev server: in-memory store, fake push (logged), seeded with real history. APP_TOKEN=dev
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { memoryStore } from '../lib/store.mjs';
import { handle } from '../lib/router.mjs';

const ctx = {
  store: memoryStore(),
  env: { APP_TOKEN: 'dev', VAPID_PUBLIC_KEY: '' },
  now: () => Date.now(),
  push: { async sendWeb(s, p) { console.log('[push web]', p.title, '-', p.body); return 'ok'; }, async sendApns(t, p) { console.log('[push ios]', JSON.stringify(p.aps?.alert)); return 'ok'; } },
};
const auth = { authorization: 'Bearer dev' };
const seed = new URL('../seed/purchases.json', import.meta.url);
if (existsSync(seed)) {
  const rows = JSON.parse(readFileSync(seed)).rows;
  await handle(ctx, { method: 'POST', path: '/api/import', headers: auth, body: { rows } });
  console.log('seeded', rows.length, 'rows');
}
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const port = Number(process.env.PORT || 8888);
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname.startsWith('/api/')) {
    let raw = ''; for await (const c of req) raw += c;
    let body = null; try { body = raw ? JSON.parse(raw) : null; } catch {}
    const r = await handle(ctx, { method: req.method, path: u.pathname, headers: req.headers, body });
    res.writeHead(r.status, { 'content-type': 'application/json' }); return res.end(JSON.stringify(r.body));
  }
  const f = join('public', u.pathname === '/' ? 'index.html' : u.pathname);
  if (!existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': types[extname(f)] || 'application/octet-stream' }); res.end(readFileSync(f));
}).listen(port, () => console.log('http://localhost:' + port));
