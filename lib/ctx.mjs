import { blobStore } from './store.mjs';
import { realPush } from './push.mjs';

let shared;
export async function makeCtx(env = process.env) {
  if (!shared) shared = { store: await blobStore(), push: realPush(env), env };
  return shared;
}
