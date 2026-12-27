// Merchant server only. No ad-group or asset approximation. An unavailable
// click_view row is not evidence of a direct visit. Do not log the query.
// https://developers.google.com/google-ads/api/fields/v26/click_view
import { createHash } from 'node:crypto';

export function googleCampaignVerifier({ accountId, destinations, observation, readClicks, now = Date.now }) {
  if (typeof accountId !== 'string' || !/^[1-9]\d{9}$/.test(accountId) ||
      !Array.isArray(destinations) || !destinations.length || destinations.length > 200 ||
      ![observation, readClicks, now].every(fn => typeof fn === 'function')) throw Error('invalid-config');
  const routes = destinations.map(({ campaignId, approvedLanding }) => {
    if (typeof campaignId !== 'string' || !/^[1-9]\d{0,24}$/.test(campaignId) ||
        typeof approvedLanding !== 'string' || approvedLanding.length > 2048) throw Error('invalid-route');
    const url = new URL(approvedLanding);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
        [...url.searchParams.keys()].some(k => /^(?:gclid|wbraid|gbraid|fbclid)$/i.test(k) ||
          url.searchParams.getAll(k).length !== 1)) throw Error('invalid-route');
    url.searchParams.sort();
    return Object.freeze({host:url.hostname, platform:'google', accountId, campaignId,
      campaignType:'PERFORMANCE_MAX', approvedLanding:url.href});
  });
  return async ({ host, platform, request, signal, trackingId } = {}) => {
    try {
      if (platform !== 'google' || request?.method !== 'GET' || request.url.length > 2048) return null;
      const url = new URL(request.url);
      const gclid = url.searchParams.get('gclid');
      if (url.hostname !== host || !gclid || !/^[a-zA-Z0-9_-]{8,256}$/.test(gclid) ||
          url.searchParams.getAll('gclid').length !== 1 ||
          (trackingId ?? null) !== url.searchParams.get('utm_id')) return null;
      url.searchParams.delete('gclid');
      url.searchParams.sort();
      const possible = routes.filter(r => r.approvedLanding === url.href);
      if (!possible.length || signal?.aborted || request.signal?.aborted) return null;
      // One landing can belong to multiple campaigns. Choose it only after
      // Google has returned one matching campaign from the authorized account.
      const context = Object.freeze({request,signal,route:Object.freeze({host,platform,accountId,
        approvedLanding:url.href,trackingId:trackingId ?? null})});
      const {consent, sessionKey, observedAt} = await observation(context) || {};
      const fresh = () => {
        const ms = now();
        return !signal?.aborted && !request.signal?.aborted && Number.isSafeInteger(ms) &&
          Number.isSafeInteger(observedAt) && ms >= observedAt && ms - observedAt <= 300000;
      };
      if (consent !== true || typeof sessionKey !== 'string' ||
          !/^[A-Za-z0-9_-]{16,128}$/.test(sessionKey) || !fresh()) return null;
      const date = new Date(observedAt + 32400000).toISOString().slice(0, 10);
      if (!/^20\d{2}-\d\d-\d\d$/.test(date)) return null;
      const query = "SELECT customer.id, customer.currency_code, customer.time_zone, campaign.id, " +
        "campaign.advertising_channel_type, click_view.gclid, segments.date, metrics.clicks " +
        "FROM click_view WHERE segments.date = '" + date + "' AND click_view.gclid = '" + gclid + "' LIMIT 2";
      const rows = await readClicks({accountId, query, signal});
      if (!Array.isArray(rows) || rows.length !== 1 || !fresh()) return null;
      const {campaign, customer, segments, clickView, metrics} = rows[0] || {};
      const exact = possible.filter(r => r.campaignId === campaign?.id);
      if (exact.length !== 1 || campaign?.advertisingChannelType !== 'PERFORMANCE_MAX' ||
          customer?.id !== accountId || customer?.timeZone !== 'Asia/Seoul' || customer?.currencyCode !== 'KRW' ||
          clickView?.gclid !== gclid || segments?.date !== date || ![1,'1'].includes(metrics?.clicks)) return null;
      const route = exact[0];
      const check = await observation({...context,route});
      if (!fresh() || check?.consent !== true || check.sessionKey !== sessionKey || check.observedAt !== observedAt)
        return null;
      return Object.freeze({
        approvedLanding:route.approvedLanding, sameSession:true, unique:true, sessionKey,
        fingerprint:createHash('sha256').update(gclid).digest('hex'),
        click:Object.freeze({host,platform,accountId,campaignId:route.campaignId,
          campaignType:route.campaignType, clickedAt:observedAt, verified:true, consent:true}),
      });
    } catch { return null; }
  };
}
