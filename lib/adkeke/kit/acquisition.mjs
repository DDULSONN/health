// Node 20+ server adapter. Never serve a customer ledger or the configured adapter to a browser.
// No file access. The CLI sends only via "send". The module also supports
// explicit opt-in lookup of the merchant's approved ad destinations.
import { createHash } from 'node:crypto';

const endpoint = 'https://adkeke.com/integrations/acquisition';
const DAY = 86400000;
const KST = 9 * 3600000;
const MAX_ROWS = 1400;
const MAX_COUNT = 100000000;
const issued = new WeakMap();

class Refusal extends Error {}
function need(condition, code = 'invalid-ledger') {
  if (!condition) throw new Refusal(code);
}
const plain = (v) => v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
function exact(value, keys) {
  need(plain(value) && Reflect.ownKeys(value).length === keys.length);
  for (const key of keys) {
    const desc = Object.getOwnPropertyDescriptor(value, key);
    need(desc && desc.enumerable && Object.hasOwn(desc, 'value'));
  }
}
function validDate(value) {
  return (
    typeof value === 'string' &&
    /^20\d{2}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
const stamp = (v) =>
  Number.isSafeInteger(v) && v >= Date.UTC(2000, 0, 1) - KST && v < Date.UTC(2100, 0, 1) - KST;
const day = (ms) => new Date(ms + KST).toISOString().slice(0, 10);
const shift = (date, n) => day(Date.parse(date) + n * DAY);
const id = (value) => typeof value === 'string' && /^[1-9]\d{0,24}$/.test(value);
const key = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const validHost = (host) =>
  typeof host === 'string' &&
  host.length <= 253 &&
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/.test(host) &&
  !/(?:^|\.)(?:local|localhost|localdomain|internal|onion|invalid|test|example|home|lan|intranet|corp|arpa)$/.test(
    host,
  );
const account = (platform, accountId) =>
  id(accountId) && (platform === 'google' ? accountId.length === 10 : platform === 'meta');
const rowKey = ({ campaignId, adId }, date) =>
  (adId === undefined ? campaignId : campaignId + ':' + adId) + ':' + date;
const clickFields = [
  'verified',
  'consent',
  'host',
  'platform',
  'accountId',
  'campaignId',
  'adId',
  'clickedAt',
];

function readClick(value) {
  exact(value, clickFields);
  const { verified, consent, host, platform, accountId, campaignId, adId, clickedAt } = value;
  need(
    verified === true &&
      consent === true &&
      validHost(host) &&
      account(platform, accountId) &&
      id(campaignId) &&
      id(adId) &&
      stamp(clickedAt),
    'unverified-click',
  );
  return Object.freeze({ verified, consent, host, platform, accountId, campaignId, adId, clickedAt });
}

const campaignFields = clickFields.map((field) => (field === 'adId' ? 'campaignType' : field));
function readCampaignClick(value) {
  exact(value, campaignFields);
  const { verified, consent, host, platform, accountId, campaignId, campaignType, clickedAt } = value;
  need(
    verified === true &&
      consent === true &&
      validHost(host) &&
      platform === 'google' &&
      account(platform, accountId) &&
      id(campaignId) &&
      campaignType === 'PERFORMANCE_MAX' &&
      stamp(clickedAt),
    'unverified-campaign-click',
  );
  return Object.freeze({ verified, consent, host, platform, accountId, campaignId, campaignType, clickedAt });
}

// The GCLID identifies a candidate only. The merchant must independently
// resolve one consented session, provider click and approved final page.
// Even a matching URL is insufficient without a durable one-use claim.
export async function captureCampaignClick({ landing, consent, verify, claim, now = Date.now() }) {
  if (
    consent !== true ||
    typeof verify !== 'function' ||
    typeof claim !== 'function' ||
    typeof landing !== 'string' ||
    landing.length > 2048 ||
    !stamp(now)
  )
    return null;
  try {
    const actual = new URL(landing);
    const host = actual.hostname;
    if (
      actual.protocol !== 'https:' ||
      !validHost(host) ||
      actual.port ||
      actual.username ||
      actual.password ||
      actual.hash
    )
      return null;
    const params = actual.searchParams;
    for (const name of params.keys()) {
      if (
        params.getAll(name).length !== 1 ||
        /^(?:fbclid|wbraid|gbraid)$/i.test(name) ||
        (/^(?:gclid|utm_|moa_)/i.test(name) && name !== name.toLowerCase())
      )
        return null;
    }
    const gclid = params.get('gclid');
    const trackingId = params.get('utm_id');
    if (
      !gclid ||
      !/^[A-Za-z0-9_-]{8,256}$/.test(gclid) ||
      (params.has('utm_source') && params.get('utm_source') !== 'google') ||
      (params.has('moa_source') && params.get('moa_source') !== 'google') ||
      (trackingId !== null && !/^moa_[a-f0-9]{32}$/.test(trackingId)) ||
      (params.has('moa_campaign') && params.get('moa_campaign') !== trackingId)
    )
      return null;
    const proof = await verify(Object.freeze({ host, platform: 'google', trackingId }));
    if (
      proof?.sameSession !== true ||
      proof.unique !== true ||
      typeof proof.approvedLanding !== 'string' ||
      proof.approvedLanding.length > 2048 ||
      typeof proof.sessionKey !== 'string' ||
      !/^[A-Za-z0-9_-]{16,128}$/.test(proof.sessionKey)
    )
      return null;
    const approved = new URL(proof.approvedLanding);
    params.delete('gclid');
    params.sort();
    approved.searchParams.sort();
    if (actual.href !== approved.href) return null;
    const click = readCampaignClick(proof.click);
    if (click.host !== host || click.clickedAt > now || now - click.clickedAt > 300000) return null;
    const fingerprint = createHash('sha256').update(gclid).digest('hex');
    if (proof.fingerprint !== fingerprint) return null;
    const { platform, accountId, campaignId, campaignType } = click;
    const route = Object.freeze({
      host,
      platform,
      accountId,
      campaignId,
      campaignType,
      trackingId,
      approvedLanding: proof.approvedLanding,
    });
    const reserved = await claim({
      route,
      sessionKey: proof.sessionKey,
      observedAt: click.clickedAt,
      fingerprint,
    });
    return reserved === true ? click : null;
  } catch {
    return null;
  }
}

// Never derive the account, campaign, ad or time from browser parameters. The server
// callback must resolve a verified, unique, consented click tied to THIS session.
// Existing AdKeke utm_id values may identify an entire campaign, not a single ad.
export async function captureAdClick({ landing, consent, verify, now = Date.now() }) {
  if (
    consent !== true ||
    typeof verify !== 'function' ||
    typeof landing !== 'string' ||
    !stamp(now) ||
    landing.length > 2048
  )
    return null;
  try {
    const actual = new URL(landing);
    const host = actual.hostname;
    if (actual.protocol !== 'https:' || !validHost(host) || actual.port || actual.username || actual.password)
      return null;
    const one = (name) =>
      actual.searchParams.getAll(name).length === 1 ? actual.searchParams.get(name) : null;
    const platform = one('utm_source'),
      trackingId = one('utm_id'),
      campaign = one('utm_campaign');
    if (
      !['google', 'meta'].includes(platform) ||
      !/^moa_[a-f0-9]{32}$/.test(trackingId) ||
      !campaign?.startsWith('moa_') ||
      (actual.searchParams.has('moa_source') && one('moa_source') !== platform) ||
      (actual.searchParams.has('moa_campaign') && one('moa_campaign') !== trackingId)
    )
      return null;
    const proof = await verify(Object.freeze({ host, platform, trackingId }));
    if (!proof || typeof proof.approvedLanding !== 'string') return null;
    const approved = new URL(proof.approvedLanding);
    if (
      approved.origin !== actual.origin ||
      approved.pathname !== actual.pathname ||
      approved.username ||
      approved.password
    )
      return null;
    // Ignore only network-added click parameters. No product selectors, duplicated
    // parameters or invented tracking names may change the approved destination.
    const clickKeys = platform === 'google' ? ['gclid', 'wbraid', 'gbraid'] : ['fbclid'];
    for (const name of clickKeys) {
      if (approved.searchParams.has(name) || actual.searchParams.getAll(name).length > 1) return null;
      actual.searchParams.delete(name);
    }
    for (const name of actual.searchParams.keys())
      if (actual.searchParams.getAll(name).length !== 1) return null;
    actual.searchParams.sort();
    approved.searchParams.sort();
    if (actual.search !== approved.search) return null;
    const record = readClick(proof.click);
    if (
      record.host !== host ||
      record.platform !== platform ||
      record.clickedAt > now ||
      now - record.clickedAt > 5 * 60000
    )
      return null;
    return record;
  } catch {
    return null;
  }
}

// Call only on the merchant server with records loaded from trusted storage.
// Transfer from the verified anonymous session to the signed-in account and
// from there to a server-created order. Never merge unverified identities.
export function carryAdClick({ existing = null, incoming = null, consent, sameSession, now = Date.now() }) {
  if (consent !== true || sameSession !== true || !stamp(now)) return null;
  const records = [existing, incoming].filter((x) => x !== null).map(readClick);
  if (records.some((r) => r.clickedAt > now)) return null;
  if (
    records.length === 2 &&
    (records[0].host !== records[1].host ||
      (records[0].clickedAt === records[1].clickedAt &&
        JSON.stringify(records[0]) !== JSON.stringify(records[1])))
  )
    return null;
  return (
    records
      .filter((r) => Date.parse(day(now)) - Date.parse(day(r.clickedAt)) <= 7 * DAY)
      .sort((a, b) => a.clickedAt - b.clickedAt)[0] ?? null
  );
}

function roster(delivery, start, end, campaignOnly) {
  need(Array.isArray(delivery) && delivery.length > 0 && delivery.length <= MAX_ROWS, 'invalid-delivery');
  const campaigns = new Map(),
    rows = new Map();
  for (const record of delivery) {
    exact(record, campaignOnly ? ['campaignId', 'date'] : ['campaignId', 'adId', 'date']);
    const { campaignId, adId, date } = record;
    need(
      id(campaignId) && (campaignOnly || id(adId)) && validDate(date) && date >= start && date <= end,
      'invalid-delivery',
    );
    const identity = campaignOnly ? campaignId : adId;
    need(!campaigns.has(identity) || campaigns.get(identity) === campaignId, 'conflicting-ad');
    campaigns.set(identity, campaignId);
    const k = rowKey(record, date);
    need(!rows.has(k), 'duplicate-delivery');
    rows.set(k, { campaignId, ...(campaignOnly ? {} : { adId }), date, customers: 0 });
  }
  need(rows.size === campaigns.size * 7, 'incomplete-delivery');
  return rows;
}

function firstEvents(customers, through, readSource, confirmations) {
  need(Array.isArray(customers), 'invalid-customers');
  const payments = new Map(),
    first = new Map();
  for (const item of customers) {
    exact(
      item,
      confirmations
        ? ['customerKey', 'requestKey', 'status', 'confirmedAt', 'click']
        : ['customerKey', 'paymentKey', 'status', 'paidAt', 'netAmount', 'click'],
    );
    const { customerKey, status, click } = item;
    const eventKey = confirmations ? item.requestKey : item.paymentKey;
    const at = confirmations ? item.confirmedAt : item.paidAt;
    const accepted = confirmations ? status === 'confirmed' : status === 'paid';
    const netAmount = confirmations ? undefined : item.netAmount;
    need(
      key(customerKey) &&
        key(eventKey) &&
        (confirmations || (Number.isSafeInteger(netAmount) && netAmount >= 0)),
    );
    need(
      (confirmations
        ? ['confirmed', 'cancelled', 'test']
        : ['paid', 'cancelled', 'refunded', 'test']
      ).includes(status),
      'unsettled-or-unsupported',
    );
    need(
      (at === null && !accepted) || (stamp(at) && day(at) <= through),
      confirmations ? 'invalid-confirmation-period' : 'invalid-payment-period',
    );
    const source = click === null || click === 'other' ? click : readSource(click);
    const fingerprint = JSON.stringify([customerKey, status, at, netAmount, source]);
    if (payments.has(eventKey)) {
      need(
        payments.get(eventKey) === fingerprint,
        confirmations ? 'conflicting-confirmation' : 'conflicting-payment',
      );
      continue;
    }
    payments.set(eventKey, fingerprint);
    if (!accepted || netAmount === 0) continue;
    const previous = first.get(customerKey);
    if (!previous || at < previous.at) first.set(customerKey, { at, source });
    else if (previous.at === at && JSON.stringify(previous.source) !== JSON.stringify(source))
      previous.source = null;
  }
  return first.values();
}

// Build from a complete, settled, single merchant history through yesterday.
// Unknown acquisition anywhere in the 14-day settlement window can affect this cohort.
export function buildReceipt(input) {
  return aggregate(input, false);
}

export function buildCampaignReceipt(input) {
  return aggregate(input, true);
}

// Opt-in only. A first confirmed request is an independent outcome, never a
// synonym for an order. Both histories must use the very same click roster.
export function buildOutcomeReceipt(input) {
  const campaign = input?.level === 'campaign';
  need(campaign || input?.level === 'ad', 'invalid-scope');
  return aggregate(input, campaign, true);
}

function matchEvents(input, map, events, start, end, field) {
  const { host, platform, accountId } = input;
  let unmatched = 0;
  for (const { at, source } of events) {
    const eventDay = day(at);
    if (eventDay < start || source === 'other') continue;
    if (!source || source.host !== host || source.clickedAt >= at) {
      unmatched++;
      continue;
    }
    const date = day(source.clickedAt);
    if (date < start || date > end || Date.parse(eventDay) - Date.parse(date) > 7 * DAY) continue;
    if (source.platform !== platform || source.accountId !== accountId) continue;
    const row = map.get(rowKey(source, date));
    if (!row) {
      unmatched++;
      continue;
    }
    need(++row[field] <= MAX_COUNT, 'invalid-count');
  }
  need(unmatched <= MAX_COUNT, 'invalid-count');
  return unmatched;
}
function aggregate(input, campaignOnly, paired = false) {
  exact(input, [
    'host',
    'platform',
    'accountId',
    'asOf',
    'customers',
    'delivery',
    'complete',
    'settled',
    ...(paired ? ['level', 'confirmations', 'confirmationsThrough', 'allRequestsReviewed'] : []),
  ]);
  const { host, platform, accountId, asOf, customers, delivery, complete, settled } = input;
  need(complete === true && settled === true, 'ledger-not-closed');
  need(
    validHost(host) &&
      account(platform, accountId) &&
      (!campaignOnly || platform === 'google') &&
      validDate(asOf) &&
      asOf <= day(Date.now()),
    'invalid-scope',
  );
  const start = shift(asOf, -14),
    end = shift(asOf, -8),
    through = shift(asOf, -1);
  const map = roster(delivery, start, end, campaignOnly);
  // A single merchant ledger can contain Google PMax campaigns and Meta ads.
  // Validate each proof in full before finding the first customer event across
  // channels. Never discard an earlier purchase to credit a later one here.
  const source = (value) => {
    const channel = plain(value) && Object.getOwnPropertyDescriptor(value, 'platform')?.value;
    if (campaignOnly && channel === 'meta') return readClick(value);
    if (platform === 'meta' && channel === 'google' && Object.hasOwn(value, 'campaignType'))
      return readCampaignClick(value);
    return campaignOnly ? readCampaignClick(value) : readClick(value);
  };
  const unmatched = matchEvents(
    input,
    map,
    firstEvents(customers, through, source, false),
    start,
    end,
    'customers',
  );
  let unassigned;
  if (paired) {
    need(input.allRequestsReviewed === true && input.confirmationsThrough === through, 'ledger-not-closed');
    for (const row of map.values()) row.confirmed = 0;
    unassigned = matchEvents(
      input,
      map,
      firstEvents(input.confirmations, through, source, true),
      start,
      end,
      'confirmed',
    );
  }
  const rows = Object.freeze(
    [...map.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, row]) => Object.freeze(row)),
  );
  const receipt = Object.freeze({
    version: (campaignOnly ? 2 : 1) + (paired ? 2 : 0),
    host,
    platform,
    accountId,
    start,
    end,
    through,
    unmatched,
    ...(paired && { unassigned }),
    rows,
  });
  const body = JSON.stringify(receipt);
  need(Buffer.byteLength(body) <= 256 * 1024, 'receipt-too-large');
  issued.set(receipt, body);
  return receipt;
}

export async function sendReceipt(receipt, token, signal) {
  const body = issued.get(receipt);
  need(body && JSON.stringify(receipt) === body, 'use-fresh-receipt');
  // A newly uncovered gap must invalidate the earlier actionable report.
  // Always forward its aggregate unmatched count, never the offending records.
  need(typeof token === 'string' && /^ak_acq_[a-zA-Z0-9_-]{43}$/.test(token), 'invalid-token');
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body,
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
    });
    await response.body?.cancel();
  } catch {
    throw new Refusal('transmission-unconfirmed');
  }
  if (response.status === 503 && receipt.version >= 2) throw new Refusal('transmission-unconfirmed');
  need(response.status !== 409, 'check-receipt-conflict');
  need(!response.redirected && response.status === 204, 'receipt-not-accepted');
  return { accepted: true };
}

// Refresh on the merchant server, away from the customer journey. Credentials
// issued without separate permission cannot read even these limited routes.
export async function loadApprovedRoutes(scope, token) {
  exact(scope, ['host', 'platform', 'accountId']);
  const { host, platform, accountId } = scope;
  need(validHost(host) && account(platform, accountId), 'invalid-scope');
  need(typeof token === 'string' && /^ak_acq_[a-zA-Z0-9_-]{43}$/.test(token), 'invalid-token');
  const started = Date.now();
  try {
    const response = await fetch(endpoint + '/links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ host, platform, accountId }),
      redirect: 'error',
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(8000),
    });
    need(response.status === 200 && !response.redirected);
    const data = await response.json();
    exact(data, ['version', 'host', 'platform', 'accountId', 'expires', 'routes']);
    need(
      data.version === 1 &&
        data.host === host &&
        data.platform === platform &&
        data.accountId === accountId &&
        stamp(data.expires) &&
        data.expires > Date.now() &&
        Array.isArray(data.routes) &&
        data.routes.length <= 13,
    );
    data.expires = Math.min(data.expires, started + 15 * 60000);
    return data;
  } catch {
    throw new Refusal('approved-routes-unavailable');
  }
}

// Registration alone proves no click. Only an independent, consented server
// attestation matching this request AND the reviewed destination may count.
export function approvedVisitResolver({ routes, attest, now = Date.now }) {
  need(typeof attest === 'function' && typeof now === 'function');
  exact(routes, ['version', 'host', 'platform', 'accountId', 'expires', 'routes']);
  const { host, platform, accountId, expires } = routes;
  need(
    routes.version === 1 &&
      validHost(host) &&
      account(platform, accountId) &&
      stamp(expires) &&
      expires > now() &&
      expires <= now() + 15 * 60000 &&
      Array.isArray(routes.routes) &&
      routes.routes.length <= 13,
  );
  const map = new Map(),
    ads = new Set();
  for (const item of routes.routes) {
    exact(item, ['campaignId', 'adId', 'trackingId', 'approvedLanding']);
    const { campaignId, adId, trackingId, approvedLanding } = item;
    need(
      id(campaignId) &&
        id(adId) &&
        typeof trackingId === 'string' &&
        /^moa_[a-f0-9]{32}$/.test(trackingId) &&
        !map.has(trackingId) &&
        !ads.has(adId) &&
        typeof approvedLanding === 'string' &&
        approvedLanding.length <= 1200,
    );
    const page = new URL(approvedLanding);
    need(
      page.origin === 'https://' + host &&
        !page.username &&
        !page.password &&
        !page.hash &&
        page.searchParams.get('utm_id') === trackingId &&
        page.searchParams.get('utm_source') === platform,
    );
    map.set(trackingId, Object.freeze({ ...item, host, platform, accountId }));
    ads.add(adId);
  }
  return async function resolveVisit(input) {
    try {
      const { request, signal, trackingId } = input,
        route = map.get(trackingId);
      if (!route || input.platform !== platform || input.host !== host || signal?.aborted || now() >= expires)
        return null;
      const actual = new URL(request.url),
        approved = new URL(route.approvedLanding);
      if (
        request.method !== 'GET' ||
        actual.origin !== approved.origin ||
        actual.pathname !== approved.pathname ||
        actual.username ||
        actual.password ||
        actual.hash
      )
        return null;
      for (const key of actual.searchParams.keys())
        if (actual.searchParams.getAll(key).length !== 1) return null;
      for (const key of platform === 'google' ? ['gclid', 'gbraid', 'wbraid'] : ['fbclid'])
        actual.searchParams.delete(key);
      actual.searchParams.sort();
      approved.searchParams.sort();
      if (actual.search !== approved.search) return null;
      const before = now();
      const click = readClick(await attest({ request, signal, route }));
      if (
        signal?.aborted ||
        now() >= expires ||
        click.clickedAt > before ||
        before - click.clickedAt > 300000 ||
        ['host', 'platform', 'accountId', 'campaignId', 'adId'].some((k) => route[k] !== click[k])
      )
        return null;
      return { approvedLanding: route.approvedLanding, click };
    } catch {
      return null;
    }
  };
}
