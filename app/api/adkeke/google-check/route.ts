import { createHash, timingSafeEqual } from "node:crypto";
import { getVercelOidcToken } from "@vercel/oidc";
import { getAdsAccessToken } from "@/lib/adkeke/kit/google-federation.mjs";
import { preflightGymtoolGoogle } from "@/lib/adkeke/kit/gymtool-google-preflight.mjs";

export const dynamic = "force-dynamic";

// Short-lived installation check. This endpoint never accepts queries, user
// identifiers or click IDs. A client cannot choose the account or destination.
export async function POST(request: Request) {
  const env = process.env;
  const respond = (status: string, code = 200) => Response.json({status}, {
    status: code, headers: {"Cache-Control":"private, no-store", "X-Robots-Tag":"noindex"},
  });
  const [end, digest] = (env.ADKEKE_GOOGLE_CHECK || "").split(".");
  const now = Date.now();
  const header = request.headers.get("authorization") ?? "";
  if (env.VERCEL_ENV !== "production" || !/^\d{13}$/.test(end) || now >= Number(end) ||
    Number(end) - now > 2*3600000 || !/^[0-9a-f]{64}$/.test(digest ?? "") ||
    !/^Bearer [0-9a-f]{64}$/.test(header) || request.headers.has("origin") ||
    !timingSafeEqual(createHash("sha256").update(header.slice(7)).digest(),Buffer.from(digest,"hex")))
    return respond("not_found",404);
  const until=Date.parse(env.ADKEKE_VERIFY_UNTIL ?? "");
  if (!(now < until && until <= Date.parse("2027-01-23T14:27:00Z"))) return respond("expired");
  let stage = "runtime_identity";
  try {
    const routes=JSON.parse(env.ADKEKE_GOOGLE_LANDINGS ?? "[]");
    if(routes.length !== 1 || routes[0]?.approvedLanding !== "https://helchang.com/community/dating/cards")
      return respond("route_configuration");
    const identity = await getVercelOidcToken();
    const inspect: typeof fetch = async (url, init) => {
      const endpoint = new URL(String(url)).hostname;
      const kind=endpoint === "sts.googleapis.com" ? "trust" :
        endpoint === "iamcredentials.googleapis.com" ? "impersonation" : "ads";
      stage=kind + "_network";
      const reply = await fetch(url,init);
      stage=kind + "_" + reply.status;
      if(!reply.ok) {
        const fault=await reply.clone().json().catch(()=>null);
        const reason=fault?.error?.details?.[0]?.reason;
        if (reason === "SERVICE_DISABLED") stage=kind+"_service_disabled";
        const errorCode=fault?.error?.details?.[0]?.errors?.[0]?.errorCode;
        const name=Object.values(errorCode??{})[0];
        if (typeof name==="string" && /^[A-Z_]{3,60}$/.test(name)) stage=kind+"_"+name;
      }
      return reply;
    };
    const result=await preflightGymtoolGoogle({
      accountId:env.GOOGLE_ADS_CUSTOMER_ID, campaignId:routes[0].campaignId,
      assetGroupId:env.ADKEKE_GOOGLE_ASSET_GROUP, send:inspect,
      getAccessToken:({signal}:{signal:AbortSignal})=>getAdsAccessToken({
        env:{...env, VERCEL_OIDC_TOKEN:identity}, send:inspect, signal,
      }),
    });
    return respond(result.ok ? "ready" : result.status + "." + stage);
  } catch { return respond("failed."+stage); }
}
