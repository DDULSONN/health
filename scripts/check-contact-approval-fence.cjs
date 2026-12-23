/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { runtime, id } = require("./fixtures/contact-checkout-runtime.cjs");

const checkout = { productType: "one_on_one_contact_exchange", matchId: id(10), offerPlacement: "test" };
const create = (f, user = id(1)) => f.routes(user).create(f.request(checkout));
const confirm = (f, orderId) => f.routes().confirm(f.request({
  paymentKey: "test_" + orderId, orderId, amount: 18000,
}, "/api/payments/toss/confirm"));

// Interleave a real SQL write between the route's last read and its UPDATE.
function raceNextUpdate(f, matches, beforeWrite) {
  const from = f.admin.from;
  f.admin.from = table => {
    const query = from(table);
    if (table === "toss_test_payment_orders") {
      const update = query.update;
      query.update = values => {
        if (matches(values)) {
          f.admin.from = from;
          const run = query.then;
          query.then = (resolve, reject) => beforeWrite().then(() => run(resolve, reject), reject);
        }
        return update(values);
      };
    }
    return query;
  };
}

test("voucher retirement wins the last race: stale success callbacks never reach provider or disclose", async () => {
  const f = await runtime();
  try {
    const { orderId } = await (await create(f)).json();
    raceNextUpdate(f, values => values.product_meta?.contactConfirmStartedAt, () =>
      f.db.exec(`update toss_test_payment_orders set status='canceled'
        where status='ready' and product_meta->>'contactConfirmStartedAt' is null`));
    assert.equal((await confirm(f, orderId)).status, 409);
    assert.equal((await confirm(f, orderId)).status, 409);
    const recovery = await f.routes().create(f.request({ ...checkout, recoveryOrderId: orderId }));
    assert.equal(recovery.status, 409);
    assert.equal(f.provider.calls.filter(c => c.type === "create").length, 1);
    assert.equal(f.provider.calls.filter(c => c.type === "confirm").length, 0);
    assert.equal((await f.db.query("select status from toss_test_payment_orders")).rows[0].status, "canceled");
    assert.equal((await f.db.query("select contact_exchange_approved_at from dating_1on1_match_proposals")).rows[0].contact_exchange_approved_at, null);
  } finally { await f.db.close(); }
});

test("claim survives ambiguous failure, blocks switch and both replacement paths, permits same-order recovery", async () => {
  const f = await runtime();
  try {
    const { orderId } = await (await create(f)).json();
    const metadata = async () => (await f.db.query("select product_meta from toss_test_payment_orders")).rows[0].product_meta;
    const initial = await metadata();
    const capture = f.provider.confirmTossPayment;
    let seen;
    f.provider.confirmTossPayment = async input => {
      seen = await metadata();
      return capture(input);
    };
    f.flags.failPaidWriteOnce = true;
    assert.equal((await confirm(f, orderId)).status, 500);
    assert.ok(Number.isFinite(Date.parse(seen.contactConfirmStartedAt)));
    assert.deepEqual(seen, { ...initial, contactConfirmStartedAt: seen.contactConfirmStartedAt });
    assert.deepEqual(await metadata(), seen);
    const retired = await f.db.query(`update toss_test_payment_orders set status='canceled'
      where status='ready' and product_meta->>'contactConfirmStartedAt' is null returning id`);
    assert.equal(retired.rows.length, 0);
    for (const user of [id(1), id(2)]) assert.equal((await create(f, user)).status, 409);
    assert.equal((await confirm(f, orderId)).status, 200);
    assert.deepEqual(await metadata(), seen);
    assert.deepEqual((await f.db.query("select status from toss_test_payment_orders")).rows, [{ status: "paid" }]);
    assert.equal(f.provider.calls.filter(c => c.type === "create").length, 1);
  } finally { await f.db.close(); }
});

test("terminal confirmation is retryable only with matching provider evidence", async () => {
  const f = await runtime();
  try {
    const { orderId } = await (await create(f)).json();
    f.provider.flags.failure = true;
    assert.ok((await confirm(f, orderId)).status >= 400);
    f.provider.flags.failure = false;
    const payment = f.provider.payments.get(orderId);
    assert.equal((await create(f)).status, 409);
    Object.assign(payment, {status:"ABORTED",totalAmount:9999});
    assert.equal((await create(f)).status, 409);
    payment.totalAmount = 18000;
    assert.equal((await create(f)).status, 200);
    assert.equal(f.provider.calls.filter(c => c.type === "create").length, 2);
  } finally { await f.db.close(); }
});

test("claim between duplicate check and local retirement prevents replacement order", async () => {
  const f = await runtime();
  try {
    assert.equal((await create(f)).status, 200);
    raceNextUpdate(f, values => values.status === "canceled", () =>
      f.db.exec(`update toss_test_payment_orders set product_meta=product_meta ||
        jsonb_build_object('contactConfirmStartedAt', now()) where status='ready'`));
    const result = await create(f, id(2));
    assert.equal(result.status, 409);
    assert.equal((await result.json()).code, "CONTACT_CONFIRM_PENDING");
    assert.deepEqual((await f.db.query("select status from toss_test_payment_orders")).rows, [{ status: "ready" }]);
    assert.equal(f.provider.calls.filter(c => c.type === "create").length, 1);
  } finally { await f.db.close(); }
});
