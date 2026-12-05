import { getRequestAuthContext } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/server";
import {
  readMemberSpotlight, readSpotlightMutation, spotlightDisabledResponse, spotlightErrorResponse,
  spotlightJson, submitMemberSpotlight, withdrawMemberSpotlight,
} from "@/lib/instagram-spotlight-server";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const disabled = spotlightDisabledResponse();
  if (disabled) return disabled;
  try {
    const { user } = await getRequestAuthContext(req);
    if (!user) return spotlightJson({ ok: false, code: "UNAUTHORIZED", error: "로그인이 필요해요." }, 401);
    return spotlightJson({ ok: true, ...await readMemberSpotlight(createAdminClient(), user.id) });
  } catch (error) {
    return spotlightErrorResponse(error);
  }
}

export async function POST(req: Request) {
  const disabled = spotlightDisabledResponse();
  if (disabled) return disabled;
  try {
    const form = await readSpotlightMutation(req);
    const { user } = await getRequestAuthContext(req);
    if (!user) return spotlightJson({ ok: false, code: "UNAUTHORIZED", error: "로그인이 필요해요." }, 401);
    return spotlightJson({ ok: true, application: await submitMemberSpotlight(createAdminClient(), user.id, form) });
  } catch (error) {
    return spotlightErrorResponse(error);
  }
}

export async function PATCH(req: Request) {
  const disabled = spotlightDisabledResponse();
  if (disabled) return disabled;
  try {
    const form = await readSpotlightMutation(req);
    const { user } = await getRequestAuthContext(req);
    if (!user) return spotlightJson({ ok: false, code: "UNAUTHORIZED", error: "로그인이 필요해요." }, 401);
    return spotlightJson({ ok: true, application: await withdrawMemberSpotlight(createAdminClient(), user.id, form) });
  } catch (error) {
    return spotlightErrorResponse(error);
  }
}
