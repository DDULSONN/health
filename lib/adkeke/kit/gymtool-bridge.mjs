// Node-only adapter. Install alongside acquisition.mjs or use the workspace import below.
import { createHash, randomBytes } from 'node:crypto';
import {
  buildReceipt,
  buildCampaignReceipt,
  buildOutcomeReceipt,
  captureAdClick,
  captureCampaignClick,
  carryAdClick,
  sendReceipt,
} from './acquisition.mjs';

const origin = 'https://helchang.com';
const cookie = '__Host-gymtool-acq';
const uuid = (v) => typeof v === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const digest = (s) => createHash('sha256').update(s).digest('hex');
const header = (s, age) => cookie + '=' + s + '; Max-Age=' + age + '; Path=/; Secure; HttpOnly; SameSite=Lax';
const clear = header('', 0);
const stop = () => {
  throw Error('gymtool-measurement-unavailable');
};
const day = (n) => new Date(n + 32400000).toISOString().slice(0, 10);
function ticket(req) {
  const values = (req.headers.get('cookie') || '')
    .split(';')
    .map((v) => v.trim())
    .filter((v) => v.startsWith(cookie + '='));
  if (values.length !== 1) return null;
  const value = values[0].slice(cookie.length + 1);
  return /^[a-f0-9]{64}$/.test(value) ? digest(value) : null;
}
async function limited(fn, ms, parent) {
  const controller = new AbortController();
  const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
  let abort;
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(() => {
        signal.throwIfAborted();
        return fn(signal);
      }),
      new Promise((_, reject) => {
        abort = () => reject(Error('stopped'));
        signal.addEventListener('abort', abort, { once: true });
        timer = setTimeout(() => {
          controller.abort();
          reject(Error('timeout'));
        }, ms);
      }),
    ]);
  } catch {
    stop();
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

// Reserve a verified Google click once across every worker and visitor. The
// observation reader must use the merchant's session record, not URL or form fields.
// Neither the session identifier nor the original click leaves the caller.
export function createGymtoolClickClaim({ admin, observation, expires }) {
  return async function claim({ request, sessionKey, observedAt, signal, route, fingerprint }) {
    try {
      if (
        !signal ||
        signal.aborted ||
        request.method !== 'GET' ||
        new URL(request.url).origin !== origin ||
        route.host !== 'helchang.com' ||
        route.platform !== 'google' ||
        typeof fingerprint !== 'string' ||
        !/^[a-f0-9]{64}$/.test(fingerprint) ||
        typeof sessionKey !== 'string' ||
        sessionKey.length < 16 ||
        sessionKey.length > 256 ||
        !Number.isSafeInteger(observedAt) ||
        !Number.isSafeInteger(expires)
      )
        return false;
      const current = await observation({ request, route, signal });
      const now = Date.now();
      if (
        current?.consent !== true ||
        current.sessionKey !== sessionKey ||
        current.observedAt !== observedAt ||
        signal.aborted ||
        observedAt > now ||
        now - observedAt > 300000 ||
        now >= expires
      )
        return false;
      const { data, error } = await admin
        .rpc('adkeke_gymtool_v1', {
          op: 'claim',
          payload: {
            marker: digest('gymtool/v1/click/' + fingerprint),
            moment: observedAt,
            expires,
          },
        })
        .abortSignal(signal);
      if (error || data !== true || signal.aborted || Date.now() >= expires) return false;
      const latest = await observation({ request, route, signal });
      return (
        latest?.consent === true &&
        latest.sessionKey === sessionKey &&
        latest.observedAt === observedAt &&
        !signal.aborted &&
        Date.now() < expires
      );
    } catch {
      return false;
    }
  };
}

export function createGymtoolBridge({
  admin,
  getRequestAuthContext,
  verify,
  campaignOnly = false,
  claim,
  verifyOther,
  loadConfirmations,
  consent,
  timeoutMs = 1200,
}) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 10 || timeoutMs > 5000 || typeof campaignOnly !== 'boolean')
    stop();
  const rpc = async (op, payload, signal) => {
    signal.throwIfAborted();
    const { data, error } = await admin.rpc('adkeke_gymtool_v1', { op, payload }).abortSignal(signal);
    if (error || data == null) stop();
    return data;
  };
  async function handle(op, req, order) {
    try {
      const url = new URL(req.url);
      if (url.origin !== origin || url.username || url.password || url.hash) stop();
      if (op === 'visit') {
        if (
          req.method !== 'GET' ||
          req.headers.has('purpose') ||
          req.headers.has('next-router-prefetch') ||
          req.headers.has('sec-purpose') ||
          req.headers.get('sec-fetch-dest') !== 'document'
        )
          stop();
      } else if (req.method !== 'POST' || req.headers.get('origin') !== origin) stop();
      return await limited(async (signal) => {
        const key = ticket(req);
        const { user, authMode } = await getRequestAuthContext(req);
        if (authMode !== 'cookie' && authMode !== 'anonymous') stop();
        if (authMode === 'cookie' ? !uuid(user?.id) : user !== null) stop();
        const owner = user?.id ?? null;
        const granted = op === 'withdraw' ? false : await consent(req, signal);
        // A missing response or consent store outage is not a revocation.
        if (granted !== true && granted !== false) stop();
        const withdraw = async () => {
          if ((key || owner) && (await rpc('withdraw', { ticket: key, user: owner }, signal)) !== true)
            stop();
          return { state: 'cleared', setCookie: clear };
        };
        if (!granted) return withdraw();
        if (op === 'visit') {
          const now = Date.now();
          const tagged = [...url.searchParams.keys()].some((k) =>
            /^(utm_|moa_|gclid$|fbclid$|gbraid$|wbraid$)/i.test(k),
          );
          let source;
          if (tagged) {
            const capture = campaignOnly ? captureCampaignClick : captureAdClick;
            const click = await capture({
              landing: req.url,
              consent: true,
              now,
              verify: (input) => verify({ ...input, signal, request: req }),
              claim:
                campaignOnly && typeof claim === 'function'
                  ? (input) => claim({ ...input, signal, request: req })
                  : undefined,
            });
            if (click)
              source = campaignOnly
                ? click
                : carryAdClick({ incoming: click, consent: true, sameSession: true, now });
          } else if (!key && typeof verifyOther === 'function') {
            // A missing UTM or an empty referrer alone is never proof of direct traffic.
            const other = await verifyOther({ request: req, signal });
            if (other?.verified === true && other?.sameSession === true && other?.nonAd === true)
              source = 'other';
          }
          if (!source) return tagged ? { state: 'unmatched', setCookie: clear } : { state: 'unchanged' };
          const current = await consent(req, signal);
          if (current === false) return withdraw();
          if (current !== true) stop();
          const raw = randomBytes(32).toString('hex');
          const moment = source === 'other' ? now : source.clickedAt;
          if ((await rpc('visit', { ticket: digest(raw), user: owner, source, moment }, signal)) !== true)
            stop();
          const expires = Date.parse(day(moment) + 'T00:00:00+09:00') + 8 * 86400000;
          return { state: 'captured', setCookie: header(raw, Math.floor((expires - now) / 1000)) };
        }
        if (!key || !owner) return { state: 'unmatched' };
        if (op === 'checkout' && (typeof order !== 'string' || !/^[-A-Za-z0-9_]{6,64}$/.test(order))) stop();
        if (op === 'application' && !uuid(order)) stop();
        const stored = await rpc(
          op,
          {
            ticket: key,
            user: owner,
            ...(op === 'checkout' ? { order } : {}),
            ...(op === 'application' ? { proposal: order } : {}),
          },
          signal,
        );
        return { state: stored === true ? 'linked' : 'unmatched' };
      }, timeoutMs);
    } catch {
      // A failed new ad visit must never silently reuse a previous ad's ticket.
      if (
        op === 'visit' &&
        req?.headers?.get('sec-fetch-dest') === 'document' &&
        typeof req.url === 'string' &&
        /[?&](utm_|moa_|gclid=|fbclid=|wbraid=|gbraid=)/i.test(req.url)
      )
        return { state: 'unavailable', setCookie: clear };
      return { state: 'unavailable' };
    }
  }
  async function receipt({
    asOf,
    accountId,
    platform,
    delivery,
    complete,
    settled,
    testsReviewed,
    testUsers,
    confirmations = false,
    allRequestsReviewed,
    confirmationsThrough,
    signal: parent,
  }) {
    const builtIn = confirmations && loadConfirmations === undefined;
    if (
      typeof confirmations !== 'boolean' ||
      (confirmations && !builtIn && typeof loadConfirmations !== 'function') ||
      (builtIn && (allRequestsReviewed !== true || confirmationsThrough !== day(Date.now() - 86400000))) ||
      testsReviewed !== true ||
      !Array.isArray(testUsers) ||
      !testUsers.every(uuid) ||
      asOf !== day(Date.now()) ||
      complete !== true ||
      settled !== true
    )
      stop();
    const snapshot = await limited(
      (signal) => rpc('receipt', { asOf, tests: testUsers, ...(builtIn && { confirmations: true }) }, signal),
      15000,
      parent,
    );
    if (snapshot.valid !== true || !Array.isArray(snapshot.rows)) stop();
    const customers = snapshot.rows.map((row) => ({
      customerKey: row.buyer,
      paymentKey: row.payment,
      paidAt: row.moment,
      netAmount: row.net,
      status: 'paid',
      click: row.source,
    }));
    const input = {
      asOf,
      host: 'helchang.com',
      accountId,
      platform,
      delivery,
      complete,
      settled,
      customers,
    };
    if (!confirmations) return (campaignOnly ? buildCampaignReceipt : buildReceipt)(input);
    const scope = { host: input.host, accountId, platform, asOf, level: campaignOnly ? 'campaign' : 'ad' };
    if (builtIn) {
      const ledger = snapshot.confirmed;
      if (
        asOf !== day(Date.now()) ||
        ledger?.valid !== true ||
        ledger.through !== confirmationsThrough ||
        !Array.isArray(ledger.rows)
      )
        stop();
      return buildOutcomeReceipt({
        ...input,
        level: scope.level,
        allRequestsReviewed,
        confirmationsThrough,
        confirmations: ledger.rows.map((row) => ({
          customerKey: row.applicant,
          requestKey: row.request,
          status: 'confirmed',
          confirmedAt: row.moment,
          click: row.source,
        })),
      });
    }
    const prior = await limited(
      (signal) => loadConfirmations({ ...scope, testUsers: [...testUsers], signal }),
      15000,
      parent,
    );
    if (!prior || Object.keys(scope).some((k) => prior[k] !== scope[k]) || asOf !== day(Date.now())) stop();
    return buildOutcomeReceipt({
      ...input,
      level: scope.level,
      confirmations: prior.confirmations,
      confirmationsThrough: prior.confirmationsThrough,
      allRequestsReviewed: prior.allRequestsReviewed,
    });
  }
  async function claimDay({ asOf, host, accountId, platform, signal }) {
    if (
      host !== 'helchang.com' ||
      asOf !== day(Date.now()) ||
      typeof accountId !== 'string' ||
      !/^[1-9]\d{0,24}$/.test(accountId) ||
      !['google', 'meta'].includes(platform) ||
      (platform === 'google' && accountId.length !== 10) ||
      (campaignOnly && platform !== 'google')
    )
      stop();
    const marker = digest(JSON.stringify(['gymtool/v1/day', host, platform, accountId, asOf]));
    const claimed = await limited((s) => rpc('day', { marker, asOf }, s), 5000, signal);
    if (typeof claimed !== 'boolean') stop();
    return claimed;
  }
  return Object.freeze({
    visit: (req) => handle('visit', req),
    login: (req) => handle('login', req),
    checkout: (req, serverOrderId) => handle('checkout', req, serverOrderId),
    application: (req, proposalId) => handle('application', req, proposalId),
    withdraw: (req) => handle('withdraw', req),
    sweep: () => limited((signal) => rpc('sweep', {}, signal), 15000),
    receipt,
    claimDay,
    send: async (scope, token) => sendReceipt(await receipt(scope), token),
  });
}
