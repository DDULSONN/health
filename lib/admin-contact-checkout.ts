import type { SupabaseClient } from "@supabase/supabase-js";

const DAY = 86_400_000;
const KST = 9 * 3_600_000;
const CONTACT = "one_on_one_contact_exchange";

type Order = { id: string; product_type: string; created_at: string; status: string; product_ref_id: string | null };
type Signal = { order_id: string; stage: string };
type Failure = { order_id: string; outcome: string };

// Cohort by order creation, including returns after midnight. Orders are
// authoritative. A client signal is only evidence of a browser transition.
export function summarizeContactCheckout(
  orders: Order[], signals: Signal[] | null, failures: Failure[] | null, now: number,
) {
  const dayStart = Math.floor((now + KST) / DAY) * DAY - KST;
  const seen = new Set(signals?.map(row => row.order_id + ":" + row.stage));
  const failed = new Map(failures?.map(row => [row.order_id, row.outcome]));
  return [dayStart, dayStart - DAY].map(start => {
    const rows = orders.filter(o => {
      const t = Date.parse(o.created_at);
      return o.product_type === CONTACT && t >= start && t < start + DAY && t <= now;
    });
    const pairs = (list: Order[]) => new Set(list.map(o => o.product_ref_id).filter(Boolean)).size;
    const paid = rows.filter(o => o.status === "paid");
    const has = (o: Order, stage: string) => seen.has(o.id + ":" + stage);
    const pending = rows.filter(o => o.status !== "paid" && !failed.has(o.id) && !has(o, "auth_return") &&
      now - Date.parse(o.created_at) >= 30 * 60 * 1000);
    return {
      date: new Date(start + KST).toISOString().slice(0, 10),
      orders: rows.length, paid: paid.length, pairs: pairs(rows), paidPairs: pairs(paid),
      redirected: signals ? rows.filter(o => has(o, "redirect_requested")).length : null,
      left: signals ? rows.filter(o => has(o, "page_left")).length : null,
      returned: signals ? rows.filter(o => has(o, "auth_return")).length : null,
      canceled: failures ? rows.filter(o => failed.get(o.id) === "user_canceled").length : null,
      error: failures ? rows.filter(o => failed.get(o.id) === "failed").length : null,
      missingReturn: signals && failures
        ? pending.filter(o => has(o, "page_left")).length : null,
    };
  });
}

export type ContactCheckoutDays = ReturnType<typeof summarizeContactCheckout>;

export async function readContactCheckoutDays(admin: SupabaseClient, orders: Order[], now: number) {
  const start = Math.floor((now + KST) / DAY) * DAY - KST - DAY;
  const recent = orders.filter(o => o.product_type === CONTACT && Date.parse(o.created_at) >= start);
  // Keep optional diagnostics bounded; never present a truncated result as complete.
  if (!recent.length || recent.length > 300) return summarizeContactCheckout(recent, null, null, now);
  const ids = recent.map(row => row.id);
  const groups = Array.from({ length: Math.ceil(ids.length / 50) }, (_, i) => ids.slice(i * 50, i * 50 + 50));
  async function read<T>(table: string, fields: string) {
    try {
      const results = await Promise.all(groups.map(group => admin.from(table)
        .select(fields).in("order_id", group).abortSignal(AbortSignal.timeout(2500))));
      if (results.some(r => r.error || !r.data)) return null;
      return results.flatMap(r => r.data ?? []) as T[];
    } catch {
      return null;
    }
  }
  const [signals, failures] = await Promise.all([
    read<Signal>("contact_checkout_events", "order_id,stage"),
    read<Failure>("payment_checkout_failures", "order_id,outcome"),
  ]);
  return summarizeContactCheckout(recent, signals, failures, now);
}
