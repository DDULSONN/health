// Server only. Every request derives the owner from a verified site cookie.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { captureCampaignClick } from './acquisition.mjs';
import { createGymtoolBridge, createGymtoolClickClaim } from './gymtool-bridge.mjs';
import { googleCampaignVerifier } from './pmax-click.mjs';

const site = 'https://helchang.com';
const cookie = (value,age) => '__Host-gymtool-acq='+value+'; Max-Age='+age+'; Path=/; Secure; HttpOnly; SameSite=Lax';
const clear = cookie('',0);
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

// One cookie for one committed, verified visit. There is no fallback to the
// two-RPC writer on an ambiguous response, and no retry of a Google query.
async function atomicGoogleVisit(req, {owner, admin, accountId, destinations, readClicks, expires, observedAt, sessionKey}) {
  const missing = {state:'unmatched', setCookie:clear};
  const remaining = Math.min(1200, expires - Date.now());
  if (remaining <= 0 || expires > Date.parse('2027-01-23T14:27:00Z') ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(owner)) return missing;
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, req.signal]);
  const active = () => !signal.aborted && Date.now() < expires && Date.now() - observedAt < 1200;
  const consent = async () => active() && await preference(admin,owner,'status',signal) && active();
  const hash = s => createHash('sha256').update(s).digest('hex');
  const run = async () => {
    if (!(await consent())) return missing;
    let first = true;
    const verify = googleCampaignVerifier({accountId, destinations,
      observation:async ({request}) => {
        if (request !== req || !active() || (!first && !(await consent()))) return null;
        first = false;
        return {consent:true, sessionKey, observedAt};
      },
      readClicks:input=>readClicks({...input,beforeQuery:consent}),
    });
    const raw = randomBytes(32).toString('hex');
    const click = await captureCampaignClick({
      landing:req.url, consent:true, now:observedAt,
      verify:input=>verify({...input,request:req,signal}),
      claim:async ({fingerprint,sessionKey:key,observedAt:moment,route})=>{
        if (!active() || key !== sessionKey || moment !== observedAt || route.accountId !== accountId ||
            route.host !== 'helchang.com' || route.platform !== 'google' || route.campaignType !== 'PERFORMANCE_MAX') return false;
        const {host,platform,campaignId,campaignType} = route;
        const {data,error} = await admin.rpc('adkeke_verified_visit_v1',{payload:{
          ticket:hash(raw), user:owner, marker:hash('gymtool/v1/click/'+fingerprint), moment, expires,
          source:{host,platform,accountId,campaignId,campaignType,clickedAt:moment,verified:true,consent:true},
        }}).abortSignal(signal);
        return !error && data === true && active();
      },
    });
    if (!click || !active()) return missing;
    const midnight = Math.floor((observedAt+32400000)/86400000)*86400000-32400000;
    const age = Math.floor((midnight+8*86400000-Date.now())/1000);
    return { state:'captured', setCookie:cookie(raw,age) };
  };
  let timer;
  try {
    return await Promise.race([run(),new Promise(resolve=>{
      timer = setTimeout(()=>{ controller.abort(); resolve(missing); },remaining);
    })]);
  } finally { clearTimeout(timer); controller.abort(); }
}

// Call only on the original document request. No click, email or user id leaves this handler
// except a lookup of the Google click in the merchant's own authorized account.
export async function measureGoogleVisit(req, { enabled, auth, createAdmin, accountId,
  destinations, readClicks, expires, atomic = false }) {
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
    if (atomic) return await atomicGoogleVisit(req, {owner:ctx.user.id, admin, accountId,
      destinations, readClicks, expires, observedAt, sessionKey});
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
