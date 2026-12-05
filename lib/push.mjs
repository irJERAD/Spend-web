// Sends pushes to browsers (Web Push) and to the iPhone app (APNs). Both are injected so tests can fake them.
import { createPrivateKey, sign as cSign } from 'node:crypto';
import http2 from 'node:http2';

export function realPush(env = process.env) {
  let webpush = null;
  const getWebpush = async () => {
    if (webpush) return webpush;
    webpush = (await import('web-push')).default;
    webpush.setVapidDetails(env.VAPID_SUBJECT || 'mailto:you@example.com', env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
    return webpush;
  };

  let jwt = null, jwtAt = 0;
  const apnsJwt = () => {
    const now = Math.floor(Date.now() / 1000);
    if (jwt && now - jwtAt < 3000) return jwt;
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const head = b64({ alg: 'ES256', kid: env.APNS_KEY_ID }), body = b64({ iss: env.APNS_TEAM_ID, iat: now });
    const key = createPrivateKey(env.APNS_KEY.replace(/\\n/g, '\n'));
    const sig = cSign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
    jwt = `${head}.${body}.${sig}`; jwtAt = now;
    return jwt;
  };

  return {
    web: !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY),
    apns: !!(env.APNS_KEY && env.APNS_KEY_ID && env.APNS_TEAM_ID && env.APNS_BUNDLE_ID),
    // Returns 'ok' | 'gone' | 'error'
    async sendWeb(subscription, payload) {
      try {
        const wp = await getWebpush();
        await wp.sendNotification(subscription, JSON.stringify(payload), { TTL: 60 * 60 * 24, urgency: 'high' });
        return 'ok';
      } catch (e) { return e.statusCode === 404 || e.statusCode === 410 ? 'gone' : 'error'; }
    },
    async sendApns(token, payload, { silent = false } = {}) {
      const host = env.APNS_ENV === 'production' ? 'https://api.push.apple.com' : 'https://api.sandbox.push.apple.com';
      return new Promise((resolve) => {
        const client = http2.connect(host);
        client.on('error', () => resolve('error'));
        const req = client.request({
          ':method': 'POST', ':path': '/3/device/' + token,
          authorization: 'bearer ' + apnsJwt(), 'apns-topic': env.APNS_BUNDLE_ID,
          'apns-push-type': silent ? 'background' : 'alert', 'apns-priority': silent ? '5' : '10',
        });
        let status = 0;
        req.on('response', (h) => { status = h[':status']; });
        req.on('data', () => {});
        req.on('end', () => { client.close(); resolve(status === 200 ? 'ok' : status === 410 ? 'gone' : 'error'); });
        req.on('error', () => { client.close(); resolve('error'); });
        req.end(JSON.stringify(payload));
      });
    },
  };
}
