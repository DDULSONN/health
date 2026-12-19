import { NextResponse } from "next/server";
import { ensureAllowedMutationOrigin } from "@/lib/request-origin";
import { getRequestAuthContext } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/server";
import { normalizeOneOnOneMatchId } from "@/lib/dating-1on1-match-navigation";

// Same-origin verification only. Never expose the first request id or its recipient.
export async function POST(request: Request) {
  const forbidden = ensureAllowedMutationOrigin(request);
  if (forbidden) return forbidden;
  const skip = () => new NextResponse(null, { status: 204 });
  try {
    const raw = await request.text();
    if (raw.length > 128) return skip();
    const id = normalizeOneOnOneMatchId(JSON.parse(raw)?.id);
    if (!id) return skip();
    const { user } = await getRequestAuthContext(request);
    if (!user || user.deleted_at) return skip();
    const { data, error } = await createAdminClient().from("dating_1on1_match_proposals")
      .select("id,source_selected_at").eq("source_user_id", user.id).not("source_selected_at", "is", null)
      .order("source_selected_at").order("id").limit(1).abortSignal(AbortSignal.timeout(1800));
    if (error || !data?.length) return skip();
    const elapsed = Date.now() - Date.parse(data[0].source_selected_at);
    const first = data[0].id === id && elapsed >= -5000 && elapsed < 300000;
    return NextResponse.json({ first }, { headers: { "Cache-Control": "private, no-store" } });
  } catch { return skip(); }
}
