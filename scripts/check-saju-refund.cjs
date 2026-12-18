/* eslint-disable @typescript-eslint/no-require-imports */
// Offline only: real handler, inert provider and in-memory query recorder.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("./fixtures/contact-checkout-runtime.cjs");

const live = {
  NEXT_PUBLIC_SAJU_VISIBLE: "true",
  VERCEL_ENV: "production", TOSS_SECRET_KEY: "live_sk_fixture",
  NEXT_PUBLIC_SITE_URL: "https://helchang.com", SAJU_CHECKOUT_ENABLED: "true",
  SAJU_FINGERPRINT_KEY: "x".repeat(32),
};
const orderId = "a".repeat(32);
const approval = { orderId, paymentKey: "fixture-payment", totalAmount: 1000, status: "DONE" };
const canceled = {
  ...approval, status: "CANCELED", balanceAmount: 0,
  cancels: [{ cancelAmount: 1000, cancelStatus: "DONE", transactionKey: "first" }],
};
const partial = {
  ...approval, status: "PARTIAL_CANCELED", balanceAmount: 750,
  cancels: [{ cancelAmount: 250, cancelStatus: "DONE", transactionKey: "first" }],
};

test("saju checkout: production requires the canonical site and live key, preview uses only test keys", async () => {
  const env = { ...live };
  const sent = [];
  const checkout = load("lib/saju/checkout.ts", {
    "@/lib/saju/report": { buildSajuReport: () => ({}) },
    "@/lib/toss-payments": {
      isTossConfigured: () => true, getTossCheckoutOptions: () => ({}),
      createTossPayment: async data => {
        sent.push(data);
        return { checkout: { url: "https://api.tosspayments.com/fixture" } };
      },
    },
  }, { process: { env } });
  for (const site of ["https://helchang.com.evil.test", "https://www.helchang.com", "https://evil.test@helchang.com",
    "https://helchang.com:5000", "https://helchang.com/saju", "https://helchang.com?q=1", "http://helchang.com", ""]) {
    env.NEXT_PUBLIC_SITE_URL = site;
    assert.equal(checkout.sajuSales(), null);
  }
  env.NEXT_PUBLIC_SITE_URL = "https://helchang.com/";
  env.TOSS_TEST_SECRET_KEY = "test_sk_fixture";
  for (const key of [undefined, "", "test_sk_fixture", "live_ck_fixture", "live_sk_"]) {
    env.TOSS_SECRET_KEY = key;
    assert.equal(checkout.sajuSales(), null);
  }
  env.TOSS_SECRET_KEY = live.TOSS_SECRET_KEY;
  env.VERCEL_ENV = "preview";
  env.NODE_ENV = "production";
  assert.equal(checkout.sajuSales(), null);
  delete env.TOSS_SECRET_KEY;
  env.NEXT_PUBLIC_SITE_URL = "https://example.test";
  assert.equal(checkout.sajuSales().origin, "https://example.test");
  delete env.VERCEL_ENV;
  assert.equal(checkout.sajuSales(), null);
  Object.assign(env, live);
  const admin = { rpc: async () => ({ data: { status: "ready", orderId, reused: false } }) };
  await checkout.createSajuCheckout(admin, "user", { date: "2000-01-01", time: null });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].successUrl, "https://helchang.com/payments/success?productType=saju_report");
  assert.equal(sent[0].failUrl, "https://helchang.com/payments/fail?productType=saju_report&failedOrderId=" + orderId);
});

async function refund({ result = canceled, row = {}, env = {}, amount, errors = [] } = {}) {
  const calls = [], writes = [], audit = [];
  const order = {
    id: "order", user_id: "user", product_type: "saju_report", status: "paid",
    amount: 1000, payment_key: approval.paymentKey, toss_order_id: orderId,
    updated_at: "fixture", raw_response: approval, ...row,
  };
  const admin = {
    from(name) {
      assert.equal(name, "toss_test_payment_orders");
      const where = {};
      return {
        select() { return this; },
        eq(k, v) { where[k] = v; return this; },
        maybeSingle() { assert.deepEqual(where, { id: "order" }); return { data: order }; },
        update(patch) { writes.push({ patch, where }); return this; },
        single() { return { error: errors.shift() ?? null }; },
      };
    },
  };
  const route = load("app/api/admin/payments/toss-refund/route.ts", {
    "@/lib/admin-route": { requireAdminRoute: async () => ({ ok: true, user: { id: "admin" }, admin }) },
    "@/lib/admin-audit": { recordAdminAuditEvent: data => audit.push(data) },
    "@/lib/toss-payments": {
      isTossConfigured: () => true,
      cancelTossPayment: async data => { calls.push(data); return result; },
    },
  }, { process: { env: { ...live, SAJU_CHECKOUT_ENABLED: "false", ...env } } });
  const res = await route.POST(new Request("https://example.test", {
    method: "POST", body: JSON.stringify({ orderId: order.id, cancelAmount: amount }),
  }));
  return { status: res.status, body: await res.json(), writes, audit, calls };
}

test("saju: invalid approval, refund input or test secret never reaches the provider", async () => {
  for (const config of [
    { row: { raw_response: null } }, { row: { amount: 1001 } },
    { row: { payment_key: "wrong" } }, { row: { toss_order_id: "wrong" } },
    { env: { TOSS_SECRET_KEY: "test_sk_fixture" } },
    { amount: -30 }, { amount: "1.5" }, { amount: 1001 }, { amount: [1000] },
  ]) {
    const check = await refund(config);
    assert.ok(check.status >= 400);
    assert.equal(check.calls.length + check.writes.length, 0);
  }
});

test("saju: ambiguous cancellation is audited, never interpreted as a full refund", async () => {
  for (const result of [
    null, {}, { ...canceled, orderId: "wrong" }, { ...canceled, paymentKey: "wrong" },
    { ...canceled, totalAmount: 2000 }, { ...canceled, status: "DONE" },
    { ...canceled, cancels: [] }, { ...canceled, balanceAmount: 1 },
    { ...canceled, cancels: [{ cancelAmount: "1000" }] },
    { ...canceled, cancels: [{ cancelAmount: 1000, cancelStatus: "PENDING" }] },
    { ...canceled, cancels: [{ cancelAmount: 500, transactionKey: "x" }, { cancelAmount: 500, transactionKey: "x" }] },
    { ...partial, status: "CANCELED" }, { ...canceled, status: "PARTIAL_CANCELED" },
  ]) {
    const check = await refund({ result });
    assert.equal(check.status, 502);
    assert.equal(check.writes.length, 0);
    assert.equal(check.audit[0].metadata.reason, "saju_refund_unverified");
    assert.equal(check.body.tossPayment, undefined);
  }
});

test("saju: partial stays paid, complete cumulative refund cancels even when sales paused", async () => {
  const first = await refund({ result: partial, amount: 250 });
  assert.equal(first.status, 200);
  assert.equal(first.writes[0].patch.status, "paid");
  assert.equal(first.writes[0].patch.cancel_amount, 250);
  assert.equal(first.writes[0].where.updated_at, "fixture");
  const full = await refund({
    row: { raw_response: first.writes[0].patch.raw_response },
    result: { ...canceled, cancels: [...partial.cancels, { cancelAmount: 750, transactionKey: "second" }] },
  });
  assert.equal(full.status, 200);
  assert.equal(full.writes[0].patch.status, "canceled");
  assert.equal(full.writes[0].patch.cancel_amount, 1000);
  assert.equal(full.writes[0].where.status, "paid");
  assert.equal(full.writes[0].where.product_type, "saju_report");
  assert.equal(full.calls[0].idempotencyKey, "admin-refund:order:full");
});

test("saju: replayed or older partial refunds cannot lower the stored cumulative refund", async () => {
  for (const canceledTotal of [250, 500]) {
    const replay = await refund({
      row: { raw_response: { ...approval, admin_refund: { canceledTotal } } },
      result: partial, amount: 250,
    });
    assert.equal(replay.status, 502);
    assert.equal(replay.writes.length, 0);
  }
});

test("saju: conditional write errors are surfaced, legacy schema fallback keeps guards", async () => {
  const stale = await refund({ errors: [{ code: "PGRST116", message: "no matching order" }] });
  assert.equal(stale.status, 500);
  assert.equal(stale.audit[0].metadata.reason, "order_update_failed");
  const legacy = await refund({ errors: [{ code: "42703", message: "missing column" }] });
  assert.equal(legacy.status, 200);
  assert.equal(legacy.writes.length, 2);
  assert.deepEqual(legacy.writes[1].where, legacy.writes[0].where);
  assert.equal(legacy.calls.length, 1);
});

test("other products retain original refund path and fallback", async () => {
  const other = await refund({
    row: { product_type: "one_on_one_contact_exchange", amount: 18000, raw_response: null },
    env: { TOSS_SECRET_KEY: undefined }, result: {},
  });
  assert.equal(other.status, 200);
  assert.equal(other.writes[0].patch.cancel_amount, 18000);
  assert.deepEqual(other.writes[0].where, { id: "order" });
});
