import { z } from "zod";
import { getRequestAuthContext } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/server";
import {
  addressSchema, decryptShipping, encryptShipping, errorResponse, eventRpc,
  fail, json, readMutation,
} from "@/lib/socks-server";

const form = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("note"),
    note: z.string().trim().min(1).max(160).regex(/^[^\p{Cc}\p{Cs}]*$/u),
  }),
  z.strictObject({ action: z.literal("address"), consent: z.literal(true), address: addressSchema }),
]);

async function handle(req: Request) {
  if (process.env.NEXT_PUBLIC_YEAR_END_SOCKS_ENABLED !== "1") return fail(404, "공개된 이벤트가 아니에요.");
  try {
    const { user } = await getRequestAuthContext(req);
    if (!user) return fail(401, "로그인해 주세요.");
    const admin = createAdminClient();
    if (req.method === "POST") {
      const body = await readMutation(req, form);
      if (body.action === "note") {
        await eventRpc(admin, user.id, "note", { note: body.note });
      } else {
        await eventRpc(admin, user.id, "address", { shipment: encryptShipping(user.id, body.address) });
      }
      return json({ ok: true });
    }
    const { phase, existing, eligible, entered, noteSent, winner } = await eventRpc(admin, user.id, "status");
    return json({
      ok: true, phase, existing, eligible, entered, noteSent,
      winner: winner ? {
        track: winner.track, orderNo: winner.orderNo, submitted: winner.submitted,
        tracking: winner.tracking, editable: winner.editable,
        address: winner.editable && winner.shipment ? decryptShipping(user.id, winner.shipment) : null,
      } : null,
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export { handle as GET, handle as POST };
