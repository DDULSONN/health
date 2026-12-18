/* eslint-disable @typescript-eslint/no-require-imports */
// Real PostgreSQL migration, orders route and unchanged Toss confirmation
// handler. No network, credentials, customer records or real money.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { runtime, read, load, id } = require("./fixtures/contact-checkout-runtime.cjs");

test("saju payments: private snapshots, duplicate requests, confirmation, recovery and refunds", async t => {
  const { db, provider, admin, routes, request, flags } = await runtime();
  t.after(() => db.close());
  const sql = read("supabase/sql/saju_reports.sql");
  await db.exec(sql);
  await db.exec(sql);
  const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
  assert.equal((await one("select has_function_privilege('authenticated','read_saju_orders(uuid,text)','execute') as ok")).ok,false);
  assert.equal((await one("select has_table_privilege('authenticated','saju_reports','select') as ok")).ok,false);
  await db.exec("grant insert on toss_test_payment_orders to authenticated; create policy legacy on toss_test_payment_orders for insert to authenticated with check (true); set role authenticated");
  await assert.rejects(db.exec("insert into toss_test_payment_orders(user_id,product_type,toss_order_id,order_name,amount,status) values('" + id(1) + "','saju_report','fake','fake',1000,'paid')"), /row-level security/);
  await db.exec("reset role");

  const env = { NEXT_PUBLIC_SITE_URL: "https://example.test", SAJU_FINGERPRINT_KEY: "x".repeat(32), TOSS_TEST_SECRET_KEY: "test_sk_fixture" };
  let current = null, authMode = "cookie";
  const report = { title: "private", sections: ["sample"] };
  const input = { date: "1994-02-10", time: "12:45" };
  const adminAdapter = {
    from: admin.from,
    async rpc(name, params) {
      if (name === "read_saju_orders") {
        return await one("select read_saju_orders($1,$2) as data",[params.p_user_id,params.p_order_id]);
      }
      assert.equal(name,"reserve_saju_order");
      return await one("select reserve_saju_order($1,$2,$3) as data",[params.p_user_id,params.p_fingerprint,JSON.stringify(params.p_report)]);
    },
  };
  const deps = {
    "@/lib/toss-payments": provider,
    "@/lib/supabase/server": { createAdminClient: () => adminAdapter },
    "@/lib/supabase/request": { getRequestAuthContext: async () => ({ user: current ? {id: current} : null, authMode }) },
    "@/lib/saju/report": { buildSajuReport: () => report },
    "@/lib/saju/input": { parseSajuInput: raw => raw?.date === input.date ? raw : null },
  };
  const hidden = load("app/api/saju/orders/route.ts",deps,{process:{env:{...env,SAJU_CHECKOUT_ENABLED:"true"}}});
  env.NEXT_PUBLIC_SAJU_VISIBLE = "true";
  const route = load("app/api/saju/orders/route.ts",deps,{process:{env}});
  const post = (value = input) => route.POST(request({ input:value, amount:10, status:"paid", userId:id(2) },"/api/saju/orders"));
  const get = order => route.GET(new Request("https://example.test/api/saju/orders" + (order ? "?orderId=" + order : "")));
  assert.equal((await post()).status,401);
  assert.deepEqual(await (await get()).json(),{ok:true,enabled:false,authenticated:false,orders:[]});
  current = id(1);
  assert.equal((await hidden.POST(request({input},"/api/saju/orders"))).status,503);
  assert.equal((await (await hidden.GET(new Request("https://example.test/api/saju/orders"))).json()).enabled,false);
  assert.equal((await post()).status,503);
  env.SAJU_CHECKOUT_ENABLED="true";
  authMode="bearer";
  assert.equal((await post()).status,503);
  authMode="cookie";
  for (const headers of [
    {"user-agent":"Android 14; wv)"},
    {"user-agent":"iPhone AppleWebKit/605.1.15 Mobile"},
    {"x-requested-with":"com.gymtools.somefit"},
    {"x-app-platform":"ios"},
  ]) {
    const req = request({input},"/api/saju/orders");
    for (const [key,value] of Object.entries(headers)) req.headers.set(key,value);
    const info = await route.GET(new Request(req.url,{ headers:req.headers }));
    assert.equal((await info.json()).enabled,false);
    assert.equal((await route.POST(req)).status,503);
  }
  assert.equal(provider.payments.size,0);
  assert.equal((await post({})).status,400);
  const [first, second] = await Promise.all([post(),post()]);
  const ticket = await first.json();
  const { orderId, checkoutUrl } = ticket;
  assert.deepEqual(ticket, { ok:true, orderId, checkoutUrl, alreadyPaid:false });
  assert.match(checkoutUrl,/^https:\/\/api\.tosspayments\.com\//);
  assert.equal((await second.json()).orderId,orderId);
  assert.equal(provider.payments.size,1);
  const row = await one("select * from toss_test_payment_orders where toss_order_id=$1",[orderId]);
  assert.equal(row.user_id,id(1));
  assert.equal(row.amount,1000);
  assert.equal(row.status,"ready");
  assert.ok(!JSON.stringify(row).includes(input.date));
  const unpaid = await get(orderId);
  assert.equal(unpaid.status,404);
  assert.match(unpaid.headers.get("cache-control"),/private, no-store/);
  assert.doesNotMatch(await unpaid.text(), /"report"|"preview"|"pillars"|"ai"|"private"/);
  assert.deepEqual((await (await get()).json()).orders,[]);
  // Even a malformed "success" from the provider must not unlock a reading.
  await assert.rejects(db.exec("update toss_test_payment_orders set status='paid',approved_at=now(),payment_key='x',raw_response='{}'"), /SAJU_ORDER_INVALID/);
  const approval = { orderId, amount:1000, paymentKey:provider.payments.get(orderId).paymentKey };
  const confirm = routes(id(1)).confirm;
  assert.equal((await routes(id(2)).confirm(request(approval))).status,404);
  assert.equal((await confirm(request({...approval,amount:500}))).status,400);
  assert.equal((await confirm(request(approval))).status,200);
  assert.equal((await (await confirm(request(approval))).json()).alreadyConfirmed,true);
  assert.equal((await (await post()).json()).alreadyPaid,true);
  env.SAJU_CHECKOUT_ENABLED="false";
  assert.equal((await post()).status,503);
  assert.deepEqual((await (await get(orderId)).json()).report,report);
  const list = (await (await get()).json()).orders;
  assert.equal(list.length,1);
  assert.deepEqual(Object.keys(list[0]).sort(),["approvedAt","orderId"]);
  delete env.SAJU_FINGERPRINT_KEY;
  delete env.SAJU_CHECKOUT_ENABLED;
  assert.deepEqual(await (await get()).json(),{ok:true,enabled:false,authenticated:true,orders:list});
  assert.equal((await post()).status,503);
  assert.deepEqual((await (await get(orderId)).json()).report,report);
  env.SAJU_FINGERPRINT_KEY = "x".repeat(32);
  current=null;
  assert.equal((await get(orderId)).status,401);
  current=id(2);
  assert.equal((await get(orderId)).status,404);
  current=id(1);
  await db.query("update toss_test_payment_orders set status='canceled' where toss_order_id=$1",[orderId]);
  assert.equal((await get(orderId)).status,404);
  assert.equal((await one("select count(*)::int as n from saju_reports")).n,0);
  assert.equal((await confirm(request(approval))).status,409);

  env.SAJU_CHECKOUT_ENABLED="true";
  const fresh = await (await post()).json();
  assert.notEqual(fresh.orderId,orderId);
  const inProgress = provider.payments.get(fresh.orderId);
  inProgress.checkout.url="https://api.tosspayments.com.evil.example/not-allowed";
  assert.equal((await post()).status,503);
  inProgress.status="EXPIRED";
  const retry=await (await post()).json();
  assert.notEqual(retry.orderId,fresh.orderId);
  flags.failPaidWriteOnce=true;
  const key=provider.payments.get(retry.orderId).paymentKey;
  assert.equal((await confirm(request({orderId:retry.orderId,paymentKey:key,amount:1000}))).status,500);
  assert.equal((await get(retry.orderId)).status,404);
  assert.equal((await (await post()).json()).alreadyPaid,true);
  assert.deepEqual((await (await get(retry.orderId)).json()).report,report);
  assert.equal(provider.payments.size,3);
});
