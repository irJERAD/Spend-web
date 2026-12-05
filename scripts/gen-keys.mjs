// Prints the secrets to paste into Netlify (Site configuration > Environment variables).
import webpush from 'web-push';
import { randomBytes } from 'node:crypto';
const v = webpush.generateVAPIDKeys();
console.log('APP_TOKEN=' + randomBytes(24).toString('base64url'));
console.log('VAPID_PUBLIC_KEY=' + v.publicKey);
console.log('VAPID_PRIVATE_KEY=' + v.privateKey);
console.log('VAPID_SUBJECT=mailto:you@example.com');
