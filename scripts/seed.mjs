// Loads seed/purchases.json (your existing 6 months) into the deployed app without sending notifications.
// Usage: SITE=https://your-site.netlify.app APP_TOKEN=... node scripts/seed.mjs
import { readFileSync } from 'node:fs';
const { SITE, APP_TOKEN } = process.env;
if (!SITE || !APP_TOKEN) { console.error('Set SITE and APP_TOKEN'); process.exit(1); }
const rows = JSON.parse(readFileSync(new URL('../seed/purchases.json', import.meta.url))).rows;
for (let i = 0; i < rows.length; i += 50) {
  const r = await fetch(SITE + '/api/import', { method: 'POST', headers: { authorization: 'Bearer ' + APP_TOKEN, 'content-type': 'application/json' }, body: JSON.stringify({ rows: rows.slice(i, i + 50) }) });
  console.log(i, r.status, await r.text());
}
