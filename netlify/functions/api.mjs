import { makeCtx } from '../../lib/ctx.mjs';
import { handle } from '../../lib/router.mjs';

export default async (req) => {
  const url = new URL(req.url);
  let body = null;
  if (!['GET', 'HEAD'].includes(req.method)) { try { body = await req.json(); } catch { body = null; } }
  const r = await handle(await makeCtx(), { method: req.method, path: url.pathname, headers: Object.fromEntries(req.headers), body });
  return Response.json(r.body, { status: r.status, headers: { 'cache-control': 'no-store' } });
};

export const config = { path: '/api/*' };
