// Merchant server only. No customer identifiers or raw responses in errors or logs.
import { measureGoogleVisit } from './gymtool-permission.mjs';
import { getAdsAccessToken } from './google-federation.mjs';
const clear = '__Host-gymtool-acq=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax';
const missing = () => ({ state:'unmatched', setCookie:clear });

// Google can append aggregate metadata in addition to a GCLID. Keep the
// browser URL intact. Match only the two numeric fields against a preapproved
// destination, with the campaign constrained by both the allowlist and the
// independently verified click_view response. No metadata grants a visit.
function matchDestinations(rows, url) {
  const source = url.searchParams.get('gad_source');
  const campaign = url.searchParams.get('gad_campaignid');
  if (source === null && campaign === null) return rows;
  if ((source !== null && !/^[0-9]{1,5}$/.test(source)) ||
      (campaign !== null && !/^[1-9][0-9]{0,24}$/.test(campaign)) ||
      url.searchParams.getAll('gad_source').length > 1 ||
      url.searchParams.getAll('gad_campaignid').length > 1) return [];
  return rows.filter(row => campaign === null || row.campaignId === campaign).map(row => {
    const target = new URL(row.approvedLanding);
    if (source !== null && !target.searchParams.has('gad_source'))
      target.searchParams.set('gad_source', source);
    if (campaign !== null && !target.searchParams.has('gad_campaignid'))
      target.searchParams.set('gad_campaignid', row.campaignId);
    return {...row, approvedLanding:target.href};
  });
}

export async function verifiedLanding(req, { env, user, createAdmin, send=fetch, getIdentity=async()=>'' }) {
  try {
    if (env.ADKEKE_OUTCOMES_ENABLED !== '1' || req.method !== 'GET' ||
        req.headers.get('sec-fetch-dest') !== 'document' || req.headers.has('purpose') ||
        req.headers.has('next-router-prefetch') || req.headers.has('sec-purpose')) return {state:'ignored'};
    const url=new URL(req.url);
    if (url.origin!=='https://helchang.com' ||
        ![...url.searchParams.keys()].some(k=>/^(utm_|moa_|gclid$|fbclid$|wbraid$|gbraid$)/i.test(k)))
      return {state:'ignored'};
    const digits = v => /^([0-9]{10}|[0-9]{3}-[0-9]{3}-[0-9]{4})$/.test(v) ? v.replaceAll('-','') : '';
    const accountId = digits(env.GOOGLE_ADS_CUSTOMER_ID);
    const manager = digits(env.GOOGLE_ADS_LOGIN_CUSTOMER_ID);
    const expires = Date.parse(env.ADKEKE_VERIFY_UNTIL);
    if (!user?.id || !accountId || !url.searchParams.has('gclid') || !(Date.now()<expires) ||
        (env.GOOGLE_ADS_LOGIN_CUSTOMER_ID && !manager)) return missing();
    const approved = JSON.parse(env.ADKEKE_GOOGLE_LANDINGS);
    if (approved.some(row=>new URL(row.approvedLanding).origin!==url.origin)) return missing();
    const destinations = matchDestinations(approved, url);
    if (!destinations.length) return missing();
    const grant = {client_id:env.GOOGLE_ADS_CLIENT_ID,client_secret:env.GOOGLE_ADS_CLIENT_SECRET,
      refresh_token:env.GOOGLE_ADS_REFRESH_TOKEN,grant_type:'refresh_token'};
    const federation = !!(env.GOOGLE_ADS_WIF_PROVIDER || env.GOOGLE_ADS_SERVICE_ACCOUNT);
    if (federation) {
      if (typeof getIdentity!=='function' || manager || env.VERCEL_ENV!=='production' ||
          expires > Date.parse('2027-01-23T14:27:00Z') || approved.length !== 1 ||
          approved[0].approvedLanding !== 'https://helchang.com/community/dating/cards' ||
          !/^[1-9]\d{0,18}$/.test(approved[0].campaignId)) return missing();
    } else if (!Object.values(grant).every(v=>typeof v==='string' && v.trim())) return missing();
    const readClicks = async ({query,signal,beforeQuery})=>{
      const post = async (address,headers,body)=>{
        signal.throwIfAborted();
        const reply=await send(address,{method:'POST',redirect:'error',cache:'no-store',headers,body,signal});
        if (!reply.ok || reply.redirected || !reply.headers.get('content-type')?.includes('application/json') ||
            Number(reply.headers.get('content-length'))>65536) throw Error('lookup unavailable');
        const data=await reply.json();
        if (!data || data.error || data.nextPageToken) throw Error('lookup unavailable');
        return data;
      };
      // Invoked only after the bridge checks current consent and the exact approved URL.
      const token = federation ? await getAdsAccessToken({
        env:{...env,VERCEL_OIDC_TOKEN:await getIdentity()}, send, signal,
      }) : (await post('https://oauth2.googleapis.com/token',
        {'Content-Type':'application/x-www-form-urlencoded'},new URLSearchParams(grant))).access_token;
      if (typeof token!=='string' || !token || /\s/.test(token) || Date.now()>=expires) return [];
      if (federation && (!await beforeQuery() || Date.now()>=expires)) return [];
      const result=await post('https://googleads.googleapis.com/v26/customers/'+accountId+'/googleAds:search',
        {'Content-Type':'application/json',Authorization:'Bearer '+token,
        ...(manager?{'login-customer-id':manager}:{})},JSON.stringify({query}));
      return result.results;
    };
    return await measureGoogleVisit(req, {enabled:true, auth:async()=>({authMode:'cookie',user}),
      createAdmin, accountId, destinations, readClicks, expires, atomic:federation});
  } catch { return missing(); }
}
