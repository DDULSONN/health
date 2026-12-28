// Server-only setup check. No environment, file, CLI, logging or default network access.
// https://developers.google.com/google-ads/api/fields/v26/asset_group
// https://developers.google.com/google-ads/api/reference/rpc/v26/SearchGoogleAdsRequest
const landing = 'https://helchang.com/community/dating/cards';
const customerNumber = value => typeof value === 'string' &&
  /^(?:[1-9]\d{9}|[1-9]\d\d-\d{3}-\d{4})$/.test(value) ? value.replaceAll('-', '') : null;
const resourceNumber = value => typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) &&
  BigInt(value) <= 9223372036854775807n;
const unmodified = entity => ['trackingUrlTemplate', 'finalUrlSuffix'].every(
  key => entity[key] === undefined || entity[key] === ''
);
const fail = status => ({ok:false, status});

const customerQuery = 'SELECT customer.id, customer.currency_code, customer.time_zone, ' +
  'customer.status, customer.manager, customer.test_account, customer.auto_tagging_enabled, ' +
  'customer.tracking_url_template, customer.final_url_suffix FROM customer LIMIT 2';

function groupsQuery(campaignId, assetGroupId) {
  const conditions = [
    "campaign.advertising_channel_type = 'PERFORMANCE_MAX'",
    "campaign.status = 'ENABLED'", "asset_group.status = 'ENABLED'",
  ];
  if (campaignId) conditions.push('campaign.id = ' + campaignId);
  if (assetGroupId) conditions.push('asset_group.id = ' + assetGroupId);
  // A second row is sufficient to require explicit operator selection.
  return 'SELECT customer.id, campaign.id, campaign.advertising_channel_type, campaign.status, ' +
    'campaign.serving_status, campaign.tracking_url_template, campaign.final_url_suffix, ' +
    'asset_group.id, asset_group.campaign, asset_group.status, asset_group.primary_status, ' +
    'asset_group.final_urls, asset_group.final_mobile_urls, asset_group.tracking_url_template, ' +
    'asset_group.final_url_suffix FROM asset_group WHERE ' + conditions.join(' AND ') + ' LIMIT 2';
}

// Kept byte-for-byte in step with the merchant verifier by a fixture test.
// No user input is accepted for the identifier. Never fall back to executing this query.
function clickQuery() {
  const date = new Date(Date.now() + 32400000).toISOString().slice(0,10);
  return 'SELECT customer.id, customer.currency_code, customer.time_zone, campaign.id, ' +
    'campaign.advertising_channel_type, click_view.gclid, segments.date, metrics.clicks ' +
    "FROM click_view WHERE segments.date = '" + date + "' AND click_view.gclid = 'gymtool_preflight_only' LIMIT 2";
}

/**
 * Supply a trusted fetch implementation and getAccessToken({signal}) returning a
 * short-lived bearer. Optional onValidated(routes) receives only the allowlist,
 * in-process. A ready result proves configuration and query validation only.
 */
export async function preflightGymtoolGoogle(options) {
  let failure = 'invalid_config';
  let signal;
  try {
    const {campaignId, assetGroupId, getAccessToken, send, onValidated} = options;
    const id = customerNumber(options.accountId);
    const manager = customerNumber(options.managerId);
    if (!id || (options.managerId !== undefined && (!manager || manager === id)) ||
        (campaignId !== undefined && !resourceNumber(campaignId)) ||
        (assetGroupId !== undefined && !resourceNumber(assetGroupId)) ||
        typeof send !== 'function' || typeof getAccessToken !== 'function' ||
        (onValidated !== undefined && typeof onValidated !== 'function')) return fail(failure);

    const deadline = AbortSignal.timeout(20000);
    signal = options.signal === undefined ? deadline : AbortSignal.any([deadline, options.signal]);
    signal.throwIfAborted();
    failure = 'auth_unavailable';
    const token = await getAccessToken({signal});
    if (typeof token !== 'string' || token.length > 8192 || !/^[a-zA-Z0-9._~+\/-]+=*$/.test(token))
      return fail(failure);
    const endpoint = 'https://googleads.googleapis.com/v26/customers/' + id + '/googleAds:search';
    const search = async body => {
      signal.throwIfAborted();
      const reply = await send(endpoint, {
        method:'POST', redirect:'error', cache:'no-store', signal,
        headers:{'Content-Type':'application/json', Authorization:'Bearer ' + token,
          ...(manager ? {'login-customer-id':manager} : {})},
        body:JSON.stringify(body),
      });
      if (reply.status === 401 || reply.status === 403) failure = 'auth_unavailable';
      if (reply.status !== 200 || !reply.ok || reply.redirected ||
          !/^application\/json(?:;|$)/i.test(reply.headers.get('content-type')) ||
          Number(reply.headers.get('content-length')) > 65536) throw Error();
      const json = await reply.json();
      signal.throwIfAborted();
      if (!json || typeof json !== 'object' || Array.isArray(json) || json.error || json.nextPageToken ||
          (json.results !== undefined && !Array.isArray(json.results))) throw Error();
      if (body.validateOnly && Object.keys(json).some(key =>
        !['results','fieldMask','queryResourceConsumption','totalResultsCount'].includes(key))) throw Error();
      return json.results || [];
    };

    failure = 'customer_query_failed';
    const accounts = await search({query:customerQuery});
    const customer = accounts[0]?.customer;
    if (accounts.length !== 1 || customer?.id !== id || customer.manager !== false ||
        customer.testAccount !== false || customer.status !== 'ENABLED' ||
        customer.timeZone !== 'Asia/Seoul' || customer.currencyCode !== 'KRW') return fail('account_mismatch');
    if (customer.autoTaggingEnabled !== true) return fail('auto_tagging_unavailable');
    if (!unmodified(customer)) return fail('tracking_unsupported');

    failure = 'group_query_failed';
    const groups = await search({query:groupsQuery(campaignId, assetGroupId)});
    if (groups.length !== 1) return fail(groups.length ? 'group_ambiguous' : 'group_missing');
    const {customer:owner, campaign, assetGroup} = groups[0];
    if (owner?.id !== id) return fail('account_mismatch');
    if (!resourceNumber(campaign?.id) || !resourceNumber(assetGroup?.id) ||
        (campaignId && campaign.id !== campaignId) || (assetGroupId && assetGroup.id !== assetGroupId) ||
        assetGroup.campaign !== 'customers/' + id + '/campaigns/' + campaign.id ||
        campaign.advertisingChannelType !== 'PERFORMANCE_MAX' || campaign.status !== 'ENABLED' ||
        campaign.servingStatus !== 'SERVING' || assetGroup.status !== 'ENABLED' ||
        !['ELIGIBLE','LIMITED'].includes(assetGroup.primaryStatus)) return fail('group_mismatch');
    if (!unmodified(campaign) || !unmodified(assetGroup)) return fail('tracking_unsupported');
    const {finalUrls, finalMobileUrls = []} = assetGroup;
    if (!Array.isArray(finalUrls) || finalUrls.length !== 1 || finalUrls[0] !== landing ||
        !Array.isArray(finalMobileUrls) || finalMobileUrls.length > 1 ||
        finalMobileUrls.some(url => url !== landing)) return fail('landing_mismatch');

    failure = 'click_query_failed';
    const rows = await search({query:clickQuery(), validateOnly:true});
    if (rows.length) return fail(failure);
    signal.throwIfAborted();
    failure = 'callback_failed';
    if (onValidated) await onValidated(Object.freeze([
      Object.freeze({campaignId:campaign.id, approvedLanding:landing}),
    ]));
    return {ok:true,status:'ready'};
  } catch {
    return fail(signal?.aborted ? 'aborted' : failure);
  }
}
