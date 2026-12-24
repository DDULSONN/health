import { z } from "zod";
import { requireAdminRoute } from "@/lib/admin-route";
import { SOCKS_TOTAL } from "@/lib/socks-event";
import {
  decryptShipping, errorResponse, eventRpc, fail, json, privateHeaders, readMutation, shippingKey,
} from "@/lib/socks-server";
import { socksWorkbook } from "@/lib/socks-xlsx";

const orderNo = z.string().regex(/^GT26-\d{3}$/);
const tracking = z.string().regex(/^\d{10,14}$/);
const mutation = z.discriminatedUnion("action", [
  z.strictObject({ action: z.enum(["draw", "export", "purge"]), confirmed: z.literal(true) }),
  z.strictObject({
    action: z.literal("ship"), confirmed: z.literal(true),
    items: z.array(z.strictObject({ orderNo, tracking })).min(1).max(SOCKS_TOTAL),
  }),
]);
const rows = z.array(z.object({
  orderNo, userId: z.uuid(), shipment: z.string().min(40).max(4096),
})).min(1).max(SOCKS_TOTAL);

async function handle(req: Request) {
  try {
    const auth = await requireAdminRoute();
    if (!auth.ok) return fail(auth.response.status, "관리자 로그인이 필요합니다.");
    const { admin, user } = auth;
    if (req.method === "GET") return json(await eventRpc(admin, user.id, "admin"));

    const body = await readMutation(req, mutation);
    if (body.action === "draw" && process.env.NEXT_PUBLIC_YEAR_END_SOCKS_ENABLED !== "1") {
      return fail(409, "당첨자가 배송지를 입력할 수 있도록 이벤트 페이지를 먼저 열어 주세요.");
    }
    if (body.action === "draw" || body.action === "export") shippingKey();
    if (body.action === "export") {
      const result = await eventRpc(admin, user.id, "export");
      const recipients = rows.parse(result.rows).map(row => ({
        orderNo: row.orderNo, ...decryptShipping(row.userId, row.shipment),
      }));
      return new Response(new Uint8Array(socksWorkbook(recipients)), {
        headers: {
          ...privateHeaders,
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": 'attachment; filename="gymtools-socks-hanjin.xlsx"',
        },
      });
    }
    await eventRpc(admin, user.id, body.action, body.action === "ship" ? { items: body.items } : {});
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}

export { handle as GET, handle as POST };
