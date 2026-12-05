import { requireAdminRoute } from "@/lib/admin-route";
import {
  readAdminSpotlight, readSpotlightMutation, reviewAdminSpotlight,
  spotlightDisabledResponse, spotlightErrorResponse, spotlightJson,
} from "@/lib/instagram-spotlight-server";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const disabled = spotlightDisabledResponse();
  if (disabled) return disabled;
  try {
    const auth = await requireAdminRoute();
    if (!auth.ok) {
      auth.response.headers.set("Cache-Control", "private, no-store");
      return auth.response;
    }
    return spotlightJson({ ok: true, ...await readAdminSpotlight(auth.admin, req.url) });
  } catch (error) {
    return spotlightErrorResponse(error);
  }
}

export async function PATCH(req: Request) {
  const disabled = spotlightDisabledResponse();
  if (disabled) return disabled;
  try {
    const form = await readSpotlightMutation(req);
    const auth = await requireAdminRoute();
    if (!auth.ok) {
      auth.response.headers.set("Cache-Control", "private, no-store");
      return auth.response;
    }
    return spotlightJson({ ok: true, application: await reviewAdminSpotlight(auth.admin, auth.user.id, form) });
  } catch (error) {
    return spotlightErrorResponse(error);
  }
}
