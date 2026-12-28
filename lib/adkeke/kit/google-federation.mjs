// Merchant server only. The caller supplies a fresh Vercel runtime identity
// after checking the measurement window and consent. Never accept a browser
// credential or persist a token between visits.
const sts = 'https://sts.googleapis.com/v1/token';
const iam = 'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/';
const tokenType = 'urn:ietf:params:oauth:token-type:access_token';
const lifetime = 300;
const providerPattern = /^\/\/iam\.googleapis\.com\/projects\/[1-9]\d{0,18}\/locations\/global\/workloadIdentityPools\/[a-z0-9-]{4,32}\/providers\/[a-z0-9-]{4,32}$/;
const accountPattern = /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$/;
const valid = (value, pattern) => typeof value === 'string' && pattern.test(value);
const bearer = value => valid(value, /^[a-zA-Z0-9._~+/-]{1,12288}={0,2}$/);

function decode(part) {
  const bytes = atob(part.replaceAll('-', '+').replaceAll('_', '/'));
  return JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(Uint8Array.from(bytes, c => c.charCodeAt(0))));
}

// Preflight only. Google STS verifies the signature and provider trust policy.
// Configure that policy to also pin the team ID, project ID and production.
function runtimeIdentity(env) {
  const {VERCEL_OIDC_TOKEN: token, GOOGLE_ADS_VERCEL_TEAM: team,
    GOOGLE_ADS_VERCEL_PROJECT_ID: projectId} = env;
  if (env.VERCEL_ENV !== 'production' ||
      !valid(team, /^[a-z0-9][a-z0-9-]{0,99}$/) || !valid(projectId, /^prj_[a-zA-Z0-9]{1,96}$/) ||
      typeof token !== 'string' || token.length > 16384 ||
      !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return null;
  const [header, payload] = token.split('.');
  const {alg,kid} = decode(header);
  const p = decode(payload);
  if (!['RS256','ES256'].includes(alg) || !valid(kid, /^[\w.-]{1,256}$/) ||
      p.iss !== 'https://oidc.vercel.com/' + team || p.aud !== 'https://vercel.com/' + team ||
      p.owner !== team || p.project_id !== projectId || p.environment !== 'production' ||
      !valid(p.project, /^[a-z0-9_.-]{1,100}$/) ||
      p.sub !== 'owner:' + team + ':project:' + p.project + ':environment:production' ||
      (env.VERCEL_PROJECT_ID !== undefined && env.VERCEL_PROJECT_ID !== projectId) ||
      (env.VERCEL_DEPLOYMENT_ID !== undefined && env.VERCEL_DEPLOYMENT_ID !== p.deployment_id) ||
      ![p.iat, p.exp, p.nbf ?? p.iat].every(Number.isSafeInteger) ||
      p.exp <= p.iat || p.exp - p.iat > 7200) return null;
  return {token, from: Math.max(p.iat, p.nbf ?? p.iat) * 1000, until: p.exp * 1000};
}

async function post(send, signal, url, params, token) {
  const response = await send(url, {
    method:'POST', signal, redirect:'error', cache:'no-store', credentials:'omit',
    headers:{'Content-Type':'application/json', ...(token ? {Authorization:'Bearer ' + token} : {})},
    body: JSON.stringify(params),
  });
  if (signal?.aborted || response.status !== 200 || response.redirected ||
      !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')) ||
      Number(response.headers.get('content-length')) > 32768) return null;
  const body = await response.text();
  if (body.length > 32768) return null;
  const result = JSON.parse(body);
  return result && !Object.hasOwn(result, 'error') ? result : null;
}

export async function getAdsAccessToken({env, send = fetch, signal, now = Date.now}) {
  try {
    const {GOOGLE_ADS_WIF_PROVIDER: provider, GOOGLE_ADS_SERVICE_ACCOUNT: account} = env;
    if (!valid(provider, providerPattern) || !valid(account, accountPattern)) return null;
    const identity = runtimeIdentity(env);
    const active = ms => identity && !signal?.aborted && Number.isSafeInteger(ms) &&
      ms >= identity.from && ms < identity.until;
    const start = now();
    if (!active(start)) return null;
    const exchanged = await post(send, signal, sts, {
      audience:provider,
      grantType:'urn:ietf:params:oauth:grant-type:token-exchange',
      requestedTokenType:tokenType,
      scope:'https://www.googleapis.com/auth/iam',
      subjectTokenType:'urn:ietf:params:oauth:token-type:jwt',
      subjectToken:identity.token,
    });
    const issued = now();
    if (!active(issued) || !bearer(exchanged?.access_token) ||
        exchanged.issued_token_type !== tokenType || exchanged.token_type !== 'Bearer' ||
        !Number.isSafeInteger(exchanged.expires_in) || exchanged.expires_in <= 0 ||
        issued >= start + exchanged.expires_in * 1000) return null;
    const grant = await post(send, signal, iam + account + ':generateAccessToken', {
      scope:['https://www.googleapis.com/auth/adwords'], lifetime:lifetime + 's',
    }, exchanged.access_token);
    const end = now();
    if (!active(end) || !bearer(grant?.accessToken) ||
        !valid(grant.expireTime, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3,9})?Z$/)) return null;
    const expires = Date.parse(grant.expireTime);
    return expires > end && expires <= end + (lifetime + 5) * 1000 ? grant.accessToken : null;
  } catch {
    return null;
  }
}
