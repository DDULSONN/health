/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), ts = require("typescript");
const { PGlite } = require("@electric-sql/pglite");
const read = file => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
function load(file, imports = {}, scope = {}) {
  const options = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX };
  const code = ts.transpileModule(read(file), { compilerOptions: options }).outputText;
  const exports = {};
  new Function("exports", "require", ...Object.keys(scope), code)(
    exports, name => imports[name] ?? require(name), ...Object.values(scope));
  return exports;
}
const guidance = load("lib/payment-guidance.ts", { "@/lib/payment-card-notice": {}, "@/lib/dating-apply-return": {} });
const orderId = "test_order_123456";
const product = "one_on_one_contact_exchange";
const { readContactCheckoutDays, summarizeContactCheckout } = load("lib/admin-contact-checkout.ts");
const now = Date.parse("2026-12-17T00:10:00+09:00");
function order(id, minutes, status = "ready", ref = id) {
  return { id, product_type: product, product_ref_id: ref, status, created_at: new Date(now - minutes * 60000).toISOString() };
}

test("KST creation cohort, retries, no false timeout after approval or a return", async () => {
  const rows = [order("a", 8), order("b", 10, "paid"), order("c", 11), order("d", 30),
    order("e", 31), order("f", 35, "paid", "e"), order("g", 40), order("h", 50), order("i", 35),
    order("old", 1451), { ...order("other", 100), product_type: "paid_card" }];
  const signals = ["a","b","c","d","e","f","g","h"].flatMap(order_id =>
    ["redirect_requested","page_left"].map(stage => ({ order_id, stage })));
  signals.push({order_id:"h",stage:"auth_return"}, {order_id:"h",stage:"auth_return"});
  const failures = [{ order_id:"e", outcome:"user_canceled" }, {order_id:"g",outcome:"failed"}];
  const days = summarizeContactCheckout(rows, signals, failures, now);
  assert.deepEqual(days.map(d => [d.date,d.orders,d.pairs,d.paidPairs,d.missingReturn]), [
    ["2026-12-17",2,2,1,0], ["2026-12-16",7,6,1,1],
  ]);
  assert.equal(days[1].returned,1);
  assert.equal(days[1].canceled,1);
  assert.equal(days[1].error,1);
  assert.equal(days[1].left,6);
  const [, unavailable] = await readContactCheckoutDays({ from(){ throw Error("DB unavailable"); } },rows,now);
  assert.equal(unavailable.paid,1);
  assert.equal(unavailable.redirected,null);
  assert.equal(unavailable.missingReturn,null);
  const Panel = load("components/admin/AdminContactCheckout.tsx").default;
  const html = require("react-dom/server").renderToStaticMarkup(require("react").createElement(Panel,{ days }));
  assert.match(html,/1쌍 결제/);
  assert.doesNotMatch(html,/test_order|product_ref_id|auth_return/);
});

test("navigation is non-blocking, only stages and order IDs are sent, no query or referrer", async () => {
  const calls = [], listeners = {};
  const window = {
    addEventListener(name,cb,options) { assert.equal(options.once,true); listeners[name]=cb; },
    removeEventListener(name) { delete listeners[name]; }, setTimeout(cb){listeners.timeout=cb;},
  };
  const client=load("lib/contact-checkout-client.ts",{"@/lib/payment-guidance":guidance,"@/lib/growth-analytics":{recordCheckoutObservation:()=>{}}},{
    window,fetch(url,options){calls.push({ url,options }); throw Error("offline");}
  });
  client.observeContactRedirect(orderId);
  listeners.pagehide();
  listeners.timeout();
  assert.equal(listeners.pagehide,undefined);
  await client.observeContactCheckout(orderId,"auth_return");
  client.observeContactRedirect("bad?");
  assert.deepEqual(calls.map(c=>JSON.parse(c.options.body)),
    ["redirect_requested","page_left","auth_return"].map(stage=>({stage,orderId})));
  for (const {url,options} of calls) {
    assert.equal(url,"/api/analytics/contact-checkout");
    assert.equal(options.referrerPolicy,"origin");
    assert.equal(options.keepalive,true);
  }
  const analytics=load("lib/payment-analytics.ts",{"@/lib/growth-analytics":{growthAttribution:()=>({})}}, {window:{location:{origin:"https://example.invalid"},gtag(){throw Error("blocked");}}});
  assert.doesNotThrow(()=>analytics.trackCheckoutStarted({itemId:product,amount:18000}));
});

test("approved purchase has one safe attributed event even with storage blocked",()=>{
  const events=[];
  const client=load("lib/payment-analytics.ts",{"@/lib/growth-analytics":{growthAttribution:()=>({growth_source:"google"})}},{
    window:{location:{origin:"https://example.invalid",href:"https://example.invalid/payments/success?paymentKey=secret"},
      gtag(...args){events.push(args);},get localStorage(){throw Error("storage denied");}},
  });
  const purchase={orderId,itemId:product,itemName:"sensitive-name",amount:18000};
  client.trackPurchaseCompleted({...purchase,amount:0});
  client.trackPurchaseCompleted(purchase);
  client.trackPurchaseCompleted(purchase);
  assert.equal(events.length,1);
  const [,name,body]=events[0];
  assert.equal(name,"purchase");assert.equal(body.transaction_id,orderId);
  assert.equal(body.value,18000);assert.equal(body.growth_source,"google");
  assert.doesNotMatch(JSON.stringify(events),/secret|sensitive-name|paymentKey/);
});

test("server accepts only an owned, recent 1:1 order; reporter cannot grant anything", async () => {
  let user = null, originOK = true, exists = false;
  const writes=[], filters=[];
  const admin = {
    from(table) {
      if (table === "contact_checkout_events") return {
        upsert(data,options) {
          assert.deepEqual(options,{onConflict:"order_id,stage",ignoreDuplicates:true});
          writes.push(data);
          return {abortSignal:()=>({error:null})};
        },
      };
      assert.equal(table,"toss_test_payment_orders");
      return {
        select(columns){assert.equal(columns,"id");return this;},
        eq(k,v){filters.push([k,v]);return this;},
        gte(k){assert.equal(k,"created_at");return this;},
        abortSignal(){return this;},
        maybeSingle(){return {data:exists?{id:"internal"}:null};},
      };
    },
  };
  const {POST}=load("app/api/analytics/contact-checkout/route.ts",{
    "@/lib/payment-guidance":guidance,
    "@/lib/request-origin":{ensureAllowedMutationOrigin:()=>originOK?null:new Response(null,{status:403})},
    "@/lib/supabase/request":{getRequestAuthContext:async()=>({user})},
    "@/lib/supabase/server":{createAdminClient:()=>admin},
  });
  const post=(stage,extras={})=>POST(new Request("https://example.invalid/api/analytics/contact-checkout",
    {method:"POST",body:JSON.stringify({orderId,stage,...extras})}));
  assert.equal((await post("paid")).status,400);
  assert.equal((await post("page_left",{extra:"x".repeat(300)})).status,400);
  assert.equal((await post("auth_return")).status,204);
  user={id:"owner"};
  originOK=false;
  assert.equal((await post("page_left")).status,403);
  assert.equal(filters.length,0);
  originOK=true;
  await post("auth_return");
  assert.deepEqual(filters,[["user_id","owner"],["product_type",product],["toss_order_id",orderId]]);
  assert.equal(writes.length,0);
  exists=true;
  await post("auth_return",{paymentKey:"ignore",user_id:"not me",amount:1});
  assert.deepEqual(writes,[{order_id:"internal",stage:"auth_return"}]);
});

test("local SQL: idempotent, restricted to service, no duplicate or fabricated stages; cascades",async()=>{
  const db=new PGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create table toss_test_payment_orders(id uuid primary key);");
    await db.exec("alter default privileges in schema public grant all on tables to anon, authenticated, service_role");
    const sql=read("supabase/sql/contact_checkout_events.sql");
    await db.exec(sql);
    await db.exec(sql);
    const id="00000000-0000-4000-8000-000000000001";
    await db.exec("insert into toss_test_payment_orders values ('"+id+"')");
    const save="insert into contact_checkout_events(order_id,stage) values ('"+id+"','page_left') on conflict(order_id,stage) do nothing";
    for (const role of ["anon","authenticated"]) {
      await db.exec("set role "+role);
      await assert.rejects(db.exec(save), /permission denied/);
      await assert.rejects(db.exec("select * from contact_checkout_events"),/permission denied/);
      await db.exec("reset role");
    }
    await db.exec("set role service_role");
    for (const op of ["UPDATE", "DELETE", "TRUNCATE"]) {
      const rights = await db.query("select has_table_privilege('contact_checkout_events', $1) as allowed", [op]);
      assert.equal(rights.rows[0].allowed, false, op);
    }
    await db.exec(save);
    await db.exec(save);
    await assert.rejects(db.exec(save.replace("page_left","paid")),/violates check/);
    assert.equal((await db.query("select * from contact_checkout_events")).rows.length,1);
    await db.exec("reset role; delete from toss_test_payment_orders");
    assert.equal((await db.query("select * from contact_checkout_events")).rows.length,0);
  } finally { await db.close(); }
});
