import { memoryStore } from '../lib/store.mjs';
import { signWebhook } from '../lib/verify.mjs';
import { readFileSync } from 'node:fs';

export function makeTestCtx(start = Date.UTC(2026, 11, 4, 18, 0, 0)) {
  const sent = [];
  const t = { now: start };
  const ctx = {
    store: memoryStore(),
    env: { APP_TOKEN: 'tok', BANKSYNC_WEBHOOK_SECRET: 'whsec_D5doCUTCCd+WDIyrh5MvLoiJDyRc3FMpc8zFMpeZSPA=' + Buffer.from('s3cret-key-for-tests').toString('base64'), VAPID_PUBLIC_KEY: 'pub' },
    now: () => t.now,
    push: {
      async sendWeb(sub, p) { sent.push({ kind: 'web', p }); return 'ok'; },
      async sendApns(tok, p, o) { sent.push({ kind: 'ios', p, silent: !!o?.silent }); return 'ok'; },
    },
  };
  return { ctx, sent, t };
}

export async function subscribeBoth(ctx) {
  await ctx.store.set('s/web/a', { endpoint: 'https://push.example/a' });
  await ctx.store.set('s/ios/' + 'ab'.repeat(32), { token: 'ab'.repeat(32) });
}

export const seedRows = () => JSON.parse(readFileSync(new URL('../seed/purchases.json', import.meta.url))).rows;

let n = 0;
export const tx = (o) => ({
  id: 'tx' + ++n, date: '2026-12-04', authorizedDate: '2026-12-04', description: 'Some Shop', merchantName: 'Some Shop',
  amount: -20, category: 'General Merchandise Other', type: 'In Store', pending: false, accountName: 'Visa', ...o,
});

export function webhookRequest(ctx, data, id = 'evt_' + ++n) {
  const body = JSON.stringify({ id, type: 'transactions.delta', data });
  const ts = String(Math.floor(ctx.now() / 1000));
  return { body, headers: { 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': signWebhook(id, ts, body, ctx.env.BANKSYNC_WEBHOOK_SECRET) } };
}
