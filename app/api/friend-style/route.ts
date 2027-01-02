import { createHash, randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { ensureAllowedMutationOrigin } from "@/lib/request-origin";
import { checkRouteRateLimit, extractClientIp } from "@/lib/request-rate-limit";
import { createAdminClient } from "@/lib/supabase/server";
import { getRequestAuthContext } from "@/lib/supabase/request";
import { reviewNickname } from "@/lib/nickname-review";
import { normalizeNickname } from "@/lib/nickname";
import { channels, compareVotes, nicknameError, validAnswers, validId, validKey } from "@/lib/friend-style";

const reply = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store" },
});
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const invalid = () => reply({ code: "invalid" }, 400);

export async function POST(req: NextRequest) {
  const blocked = ensureAllowedMutationOrigin(req);
  if (blocked) return blocked;
  if (req.headers.get("sec-fetch-site") === "cross-site" ||
      req.headers.get("content-type")?.split(";")[0] !== "application/json" ||
      Number(req.headers.get("content-length")) > 2048) return invalid();
  try {
    const raw = await req.text();
    if (raw.length > 2048) return invalid();
    const b = JSON.parse(raw);
    const action = b?.action;
    if (!["start","visit","create","vote","share","manage","stop","delete","signup"].includes(action)) return invalid();
    const owner = ["create","share","manage","stop","delete"].includes(action);
    if (owner && !validKey(b.key)) return invalid();
    if ((["visit","vote"].includes(action) || (action === "start" && b.id !== undefined)) && !validId(b.id)) return invalid();
    if (["create","vote"].includes(action) && (!validId(b.nonce) || !validAnswers(b.answers))) return invalid();
    const name = typeof b.name === "string" ? normalizeNickname(b.name) : "";
    if (action === "create" && (nicknameError(name) || reviewNickname(name)?.level === "high")) {
      return reply({ code: "nickname" }, 400);
    }
    if (action === "share" && !channels.includes(b.channel)) return invalid();

    const prior = req.cookies.get("fs_device")?.value;
    const device = validId(prior) ? prior : randomUUID();
    const cap = action === "create" ? 6 : action === "vote" ? 20 : 60;
    const limit = await checkRouteRateLimit({
      requestId: randomUUID(), scope: "friend-style-" + action, userId: null,
      ip: extractClientIp(req), userLimitPerMin: cap, ipLimitPerMin: cap,
    });
    if (!limit.allowed) return reply({ code: "limit" }, 429);
    const id = action === "create" ? randomUUID() : ["start","visit","vote"].includes(action) ? b.id : undefined;
    const voteTag = digest("vote:" + id + ":" + device);
    const params: Record<string, unknown> = {
      p_action: action, p_id: id, p_owner: owner ? digest(b.key) : undefined,
      p_viewer: id && action !== "create" ? voteTag : digest("form:" + device),
    };
    if (action === "create" || action === "vote") {
      params.p_nonce = b.nonce;
      params.p_answers = b.answers;
      if (action === "create") {
        params.p_name = name;
        params.p_browser = voteTag;
      }
    }
    if (action === "share") params.p_channel = b.channel;
    if (action === "visit" || action === "signup") {
      params.p_browser = digest("arrival:" + device);
      if (action === "signup") {
        if (!prior || !req.cookies.has("fs_touch")) return invalid();
        const { user } = await getRequestAuthContext(req);
        if (!user || user.is_anonymous || !(user.confirmed_at || user.email_confirmed_at)) return reply({ code: "auth" }, 401);
        params.p_user = user.id;
        params.p_joined = user.created_at;
      } else {
        params.p_fresh = !prior && !req.cookies.getAll().some(({ name }) =>
          ["gt_seen", "jimtool_landing_seen", "_ga"].includes(name) || name.startsWith("sb-"));
      }
    }
    const { data, error } = await createAdminClient().rpc("friend_style_action", params);
    if (error || !data) return reply({ code: "offline" }, 503);
    if (data.code) return reply({ code: data.code }, data.code === "missing" ? 404 : 409);
    if (action === "manage") {
      const { id, nickname, answers, stopped, votes } = data;
      return reply({ id, nickname, answers, stopped, ...compareVotes(answers, votes) });
    }
    const response = reply(data);
    const opts = { path: "/", sameSite: "lax" as const, secure: req.nextUrl.protocol === "https:", maxAge: 90 * 86400 };
    if (!prior || action === "visit" || action === "start") {
      response.cookies.set("fs_device", device, { ...opts, httpOnly: true });
    }
    if (action === "visit") {
      response.cookies.set("fs_touch", "1", { ...opts, maxAge: 30 * 86400 });
      response.cookies.set("gt_seen", "1", opts);
    }
    if (action === "signup") response.cookies.delete("fs_touch");
    return response;
  } catch (e) {
    return e instanceof SyntaxError ? invalid() : reply({ code: "offline" }, 503);
  }
}
