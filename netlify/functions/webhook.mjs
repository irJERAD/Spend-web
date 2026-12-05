import { makeCtx } from '../../lib/ctx.mjs';
import { handleWebhook } from '../../lib/router.mjs';

// BankSync posts signed transaction updates here. Add it as a webhook destination on a transactions feed.
export default async (req) => {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  const raw = await req.text();
  const r = await handleWebhook(await makeCtx(), raw, Object.fromEntries(req.headers));
  return Response.json(r.body, { status: r.status });
};

export const config = { path: '/hooks/banksync' };
