// Merchant server only. Inject an existing authorized Google Ads reader, a
// server-side visit+consent lookup and a durable atomic claim. Never log the
// request, GAQL, provider reply or error. Nothing is sent to AdKeke here.
// https://developers.google.com/google-ads/api/fields/v26/click_view
// https://developers.google.com/google-ads/api/reference/rpc/v26/ClickView
import { createHash } from 'node:crypto';

const id = (value) => typeof value === 'string' && /^[1-9]\d{0,24}$/.test(value);
const stamp = (ms) => Number.isSafeInteger(ms) && ms >= Date.UTC(2000, 0, 1) && ms < Date.UTC(2100, 0, 1);
const recent = (time, now) => stamp(time) && stamp(now) && time <= now && now - time <= 300000;

function landing(request, route) {
  if (
    request?.method !== 'GET' ||
    typeof request.url !== 'string' ||
    request.url.length > 2048 ||
    route.platform !== 'google' ||
    !id(route.accountId) ||
    route.accountId.length !== 10 ||
    !id(route.campaignId) ||
    !id(route.adId) ||
    typeof route.trackingId !== 'string' ||
    !/^moa_[a-f0-9]{32}$/.test(route.trackingId) ||
    typeof route.approvedLanding !== 'string' ||
    route.approvedLanding.length > 2048
  )
    return null;
  const approved = new URL(route.approvedLanding);
  const actual = new URL(request.url);
  for (const u of [approved, actual]) {
    if (
      u.protocol !== 'https:' ||
      u.port ||
      u.username ||
      u.password ||
      u.hash ||
      u.hostname !== route.host ||
      !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+$/.test(route.host)
    )
      return null;
    for (const name of u.searchParams.keys()) {
      if (
        u.searchParams.getAll(name).length !== 1 ||
        /^(?:fbclid|wbraid|gbraid)$/i.test(name) ||
        (name.toLowerCase() === 'gclid' && name !== 'gclid')
      )
        return null;
    }
  }
  const p = actual.searchParams,
    gclid = p.get('gclid');
  if (
    !gclid ||
    !/^[a-zA-Z0-9_-]{8,256}$/.test(gclid) ||
    p.get('utm_id') !== route.trackingId ||
    p.get('utm_source') !== 'google' ||
    p.get('utm_medium') !== 'cpc' ||
    !p.get('utm_campaign')?.startsWith('moa_') ||
    (p.has('moa_source') && p.get('moa_source') !== 'google') ||
    (p.has('moa_campaign') && p.get('moa_campaign') !== route.trackingId)
  )
    return null;
  p.delete('gclid');
  p.sort();
  approved.searchParams.sort();
  return actual.href === approved.href ? gclid : null;
}

function queryFor(date, gclid) {
  // Do not filter out unexpected campaigns or zeroes. A second row means
  // ambiguous click evidence. The only interpolation uses validated alphabets.
  return `SELECT customer.id, customer.currency_code, customer.time_zone,
    campaign.id, campaign.advertising_channel_type, click_view.gclid,
    click_view.ad_group_ad, segments.date, segments.ad_network_type, metrics.clicks
    FROM click_view WHERE segments.date = '${date}' AND click_view.gclid = '${gclid}' LIMIT 2`;
}
function matches(rows, route, date, gclid) {
  if (!Array.isArray(rows) || rows.length !== 1) return false;
  const { customer, campaign, clickView, segments, metrics } = rows[0] || {};
  if (typeof clickView?.adGroupAd !== 'string') return false;
  const ad = /^customers\/(\d{10})\/adGroupAds\/[1-9]\d{0,24}~([1-9]\d{0,24})$/.exec(clickView.adGroupAd);
  return (
    customer?.id === route.accountId &&
    customer.currencyCode === 'KRW' &&
    customer.timeZone === 'Asia/Seoul' &&
    campaign?.id === route.campaignId &&
    campaign.advertisingChannelType === 'SEARCH' &&
    segments?.date === date &&
    ['SEARCH', 'SEARCH_PARTNERS'].includes(segments.adNetworkType) &&
    clickView.gclid === gclid &&
    ad?.[1] === route.accountId &&
    ad[2] === route.adId &&
    (metrics?.clicks === '1' || metrics?.clicks === 1)
  );
}

// consent must read the actual server-observed arrival timestamp for this
// session and landing. ClickView supplies the date only, not a click timestamp.
// claim must atomically revalidate consent and session, and reserve fingerprint
// globally exactly once. Callbacks should honor signal and have short timeouts.
export function googleClickAttestor({ readClicks, claim, consent, now = Date.now }) {
  return async ({ request, signal, route } = {}) => {
    try {
      if (
        signal?.aborted ||
        request?.signal?.aborted ||
        ![consent, readClicks, claim, now].every((f) => typeof f === 'function')
      )
        return null;
      const { host, platform, accountId, campaignId, adId, approvedLanding, trackingId } = route;
      const fixed = Object.freeze({
        host,
        platform,
        accountId,
        campaignId,
        adId,
        approvedLanding,
        trackingId,
      });
      const gclid = landing(request, fixed);
      if (!gclid) return null;
      const context = Object.freeze({ request, route: fixed, signal });
      const observed = await consent(context);
      const { sessionKey, observedAt: clickedAt } = observed || {};
      const fresh = () => !signal?.aborted && !request.signal?.aborted && recent(clickedAt, now());
      if (
        observed?.consent !== true ||
        typeof sessionKey !== 'string' ||
        !/^[a-zA-Z0-9_-]{1,128}$/.test(sessionKey) ||
        !fresh()
      )
        return null;
      const date = new Date(clickedAt + 9 * 3600000).toISOString().slice(0, 10);
      const rows = await readClicks({ accountId, query: queryFor(date, gclid), signal });
      if (!matches(rows, fixed, date, gclid) || !fresh()) return null;
      const current = await consent(context);
      if (
        current?.consent !== true ||
        current.sessionKey !== sessionKey ||
        current.observedAt !== clickedAt ||
        !fresh()
      )
        return null;
      const fingerprint = createHash('sha256').update(gclid).digest('hex');
      const ok = await claim({ ...context, sessionKey, observedAt: clickedAt, fingerprint });
      if (ok !== true || !fresh()) return null;
      return Object.freeze({
        verified: true,
        consent: true,
        host,
        platform,
        accountId,
        campaignId,
        adId,
        clickedAt,
      });
    } catch {
      return null;
    }
  };
}
