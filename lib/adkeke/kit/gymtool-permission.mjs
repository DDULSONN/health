// Server only. Every request derives the owner from a verified site cookie.
import { randomUUID } from 'node:crypto';
import { createGymtoolBridge, createGymtoolClickClaim } from './gymtool-bridge.mjs';
import { googleCampaignVerifier } from './pmax-click.mjs';

const site = 'https://helchang.com';
const clear = '__Host-gymtool-acq=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax';
const allowed = (req) => new URL(req.url).origin === site && !req.headers.has('authorization');
async function ownerContext(req, auth) {
  const state = await auth(req);
  return state?.authMode === 'cookie' && state.user?.id ? state : null;
}
async function preference(admin, chosen, decision, signal) {
  const result = await admin.rpc('adkeke_preference_v1', { chosen, decision }).abortSignal(signal);
  if (result.error || typeof result.data !== 'boolean' || signal.aborted) throw Error('unavailable');
  return result.data;
}

// A framework may expose a bodyless POST as a closed stream. Only an
// immediate end-of-stream is valid. Never buffer or parse a submitted body.
async function emptyBody(req) {
  const length = req.headers.get("content-length");
  if ((length !== null && length !== "0") || req.headers.has("transfer-encoding")) return false;
  if (req.body === null) return true;
  if (req.bodyUsed || req.body.locked) return false;
  const reader = req.body.getReader();
  let timer;
  try {
    return await Promise.race([
      reader.read().then(({ done }) => done === true),
      new Promise(resolve => { timer = setTimeout(() => resolve(false), 1000); }),
    ]);
  } catch { return false; }
  finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
}

// No user id or toggle state in query strings. Custom header and exact origin on changes.
export async function measurementPreference(req, { auth, createAdmin, enabled }) {
  const respond = (status, result = {}, revoke = false) => Response.json(result, {
    status, headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie',
      ...(revoke ? { 'Set-Cookie': clear } : {}) },
  });
  try {
    const write = req.method === 'POST';
    if (!allowed(req) || new URL(req.url).search ||
        (req.headers.has('sec-fetch-site') && req.headers.get('sec-fetch-site') !== 'same-origin') ||
        (write ? req.headers.get('origin') !== site : req.method !== 'GET') ||
        !(await emptyBody(req))) return respond(403);
    const decision = write ? req.headers.get('x-measurement') : 'status';
    if (write && !['accept-v1', 'withdraw'].includes(decision)) return respond(400);
    if (decision === 'accept-v1' && !enabled) return respond(409);
    const ctx = await ownerContext(req, auth);
    if (!ctx) return respond(401);
    const active = await preference(createAdmin(), ctx.user.id, decision, AbortSignal.timeout(3000));
    if (write && active !== (decision === 'accept-v1')) throw Error('unconfirmed');
    return respond(200, { active, enabled: !!enabled }, decision === 'withdraw');
  } catch {
    return respond(503);
  }
}

// Call only on the original document request. No click, email or user id leaves this handler
// except a lookup of the Google click in the merchant's own authorized account.
export async function measureGoogleVisit(req, { enabled, auth, createAdmin, accountId,
  destinations, readClicks, expires }) {
  try {
    if (!enabled || !allowed(req) || req.method !== 'GET' ||
        req.headers.get('sec-fetch-dest') !== 'document' ||
        !Number.isSafeInteger(expires) || Date.now() >= expires) return { state: 'ignored' };
    const url = new URL(req.url);
    if (!url.searchParams.has('gclid')) {
      return url.searchParams.has('fbclid') || [...url.searchParams.keys()].some(k => /^(utm_|moa_|wbraid|gbraid)/i.test(k))
        ? { state: 'unmatched', setCookie: clear } : { state: 'ignored' };
    }
    const observedAt = Date.now(), sessionKey = randomUUID();
    const ctx = await ownerContext(req, auth);
    if (!ctx) return { state: 'unmatched', setCookie: clear };
    const admin = createAdmin();
    const consent = (_, signal) => preference(admin, ctx.user.id, 'status', signal);
    const observation = async ({ request, signal }) => request === req && Date.now() < expires &&
        await consent(req, signal) ? { consent: true, sessionKey, observedAt } : null;
    const bridge = createGymtoolBridge({ admin, consent, getRequestAuthContext: async () => ctx,
      campaignOnly: true, verify: googleCampaignVerifier({ accountId, destinations, observation, readClicks }),
      claim: createGymtoolClickClaim({ admin, observation, expires }),
    });
    const result = await bridge.visit(req);
    return result.state === 'captured' ? result : { state: 'unmatched', setCookie: clear };
  } catch { return { state: 'unavailable', setCookie: clear }; }
}
