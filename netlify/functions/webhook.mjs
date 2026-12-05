import { makeCtx } from '../../lib/ctx.mjs';
import { handleWebhook } from '../../lib/router.mjs';

// BankSync posts signed transaction updates here. Add it as a webhook destination on a transactions feed.
export default async (req) => {
  if (req.method === 'GET') {
    // Visit this URL in a browser to check the secret is set (shows its shape, never its value).
    const s = (process.env.BANKSYNC_WEBHOOK_SECRET || '').trim();
    return Response.json({ secretSet: !!s, startsWithWhsec: s.startsWith('whsec_'), length: s.length, hasQuotesOrSpaces: /["'\s]/.test(s) });
  }
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  const raw = await req.text();
  const r = await handleWebhook(await makeCtx(), raw, Object.fromEntries(req.headers));
  if (r.status >= 400) console.log('webhook rejected:', JSON.stringify(r.body));
  return Response.json(r.body, { status: r.status });
};

export const config = { path: '/hooks/banksync' };
