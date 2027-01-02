export const signupPreferencePath = "/api/adkeke/signup-measurement";
export type Choice = "status" | "withdraw";
export type SignupState = "active" | "withdrawn" | "hidden";
export function isSignupState(value: unknown): value is SignupState {
  return value === "active" || value === "withdrawn" || value === "hidden";
}
type Context = {
  enabled: boolean;
  getSession: (req: Request) => Promise<{authMode: string; user: { id: string } | null}>;
  decide: (account: string, action: Choice) => Promise<unknown>;
};
export async function handleSignupMeasurement(req: Request, ctx: Context): Promise<Response> {
  function answer(status: number, state?: SignupState) {
    return Response.json(state ? { state } : {}, {
      status, headers: { "Cache-Control": "private, no-store", "Vary": "Cookie", "Referrer-Policy": "no-referrer" }
    });
  }
  const url = new URL(req.url);
  if (!ctx.enabled || url.origin !== "https://helchang.com" || url.pathname !== signupPreferencePath || url.search) return answer(404);
  const origin = req.headers.get("origin");
  const site = req.headers.get("sec-fetch-site");
  if ((site && site !== "same-origin") || (origin && origin !== url.origin) ||
      req.headers.has("authorization") || (req.method === "POST" && origin !== url.origin)) return answer(403);
  const action = req.headers.get("x-signup-choice");
  if (req.method === "GET" ? action !== "status" :
      req.method !== "POST" || action !== "withdraw") return answer(400);
  if (req.headers.has("transfer-encoding") || (req.headers.get("content-length") ?? "0") !== "0") return answer(400);
  try {
    if (req.body && !(await req.body.getReader().read()).done) return answer(400);
    const { user, authMode } = await ctx.getSession(req);
    if (authMode !== "cookie" || !user?.id) return answer(401);
    // Bind a stale tab to the account displayed by the site. The header cannot choose the RPC subject.
    if (req.headers.get("x-account-user-id") !== user.id) return answer(409);
    const state = await ctx.decide(user.id, action as Choice);
    return isSignupState(state) ? answer(200, state) : answer(503);
  } catch { return answer(503); }
}
