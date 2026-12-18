/* eslint-disable @typescript-eslint/no-require-imports */
// Isolated PostgreSQL; no remote project, payment request or AI inference.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { runtime, read, id } = require("./fixtures/contact-checkout-runtime.cjs");

test("paid saju interpretations: isolation, bounded generation and deletion", async t => {
  const { db } = await runtime();
  t.after(() => db.close());
  const owner = id(1), other = id(2), first = id(11), second = id(12);
  const report = { version: 2, headline: "기본 풀이" };
  const reading = { love: "연애", partner: "잘 맞는 사람", marriage: "결혼", timing: "시기", caution: "주의점" };
  const saved = { status: "ready", reading };
  const missing = { status: "missing" };
  const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
  const rpc = async (call, params) => db.transaction(async tx => {
    await tx.exec("set local role service_role");
    return (await tx.query("select " + call + " as data", params)).rows[0].data;
  });
  const reserve = async key => (await rpc("reserve_saju_order($1,$2,$3)", [owner, key.repeat(64), JSON.stringify(report)])).orderId;
  const approve = order => db.query(`update toss_test_payment_orders set status='paid',approved_at=now(),payment_key='test',
    raw_response=jsonb_build_object('orderId',toss_order_id,'status','DONE','paymentKey','test','totalAmount',1000,'approvedAt',now())
    where toss_order_id=$1`, [order]);
  const cancel = order => db.query("update toss_test_payment_orders set status='canceled' where toss_order_id=$1", [order]);
  const lookup = (order = null, member = owner) => rpc("read_saju_orders($1,$2)", [member, order]);
  const claim = (order, token, member = owner) => rpc("claim_saju_ai($1,$2,$3)", [member, order, token]);
  const finish = (order, token, value, member = owner) =>
    rpc("finish_saju_ai($1,$2,$3,$4)", [member, order, token, value === null ? null : JSON.stringify(value)]);
  const expire = order => db.query(`update saju_reports set ai_claimed_at=now()-interval '91 seconds'
    where order_id=(select id from toss_test_payment_orders where toss_order_id=$1)`, [order]);
  const stored = order => one(`select ai_attempts,ai_token,ai_reading from saju_reports
    where order_id=(select id from toss_test_payment_orders where toss_order_id=$1)`, [order]);

  // Migrate a real existing paid snapshot, then reapply the patch.
  await db.exec(read("supabase/sql/saju_reports.sql"));
  const order = await reserve("a");
  await approve(order);
  assert.equal((await lookup(order))[0].ai, undefined);
  const sql = read("supabase/sql/saju_ai.sql");
  await db.exec(sql);
  await db.exec(sql);

  await t.test("browser roles have no table or RPC privileges; service has only public RPCs", async () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      const permissions = await one(`select
        has_table_privilege($1,'saju_reports','select,insert,update,delete') as direct,
        has_function_privilege($1,'lock_saju_ai_report(uuid,text)','execute') as lock,
        has_function_privilege($1,'saju_ai_state(saju_reports)','execute') as state,
        has_function_privilege($1,'read_saju_orders(uuid,text)','execute') as read,
        has_function_privilege($1,'claim_saju_ai(uuid,text,uuid)','execute') as claim,
        has_function_privilege($1,'finish_saju_ai(uuid,text,uuid,jsonb)','execute') as finish`, [role]);
      const service = role === "service_role";
      assert.deepEqual(permissions, { direct:false, lock:false, state:false, read:service, claim:service, finish:service });
    }
    assert.deepEqual(Object.keys((await lookup())[0]).sort(), ["approvedAt","orderId"]);
    const detail = (await lookup(order))[0];
    assert.deepEqual(detail.report, report);
    assert.deepEqual(detail.ai, { status: "available" });
    assert.deepEqual(await lookup(order,other), []);
    assert.deepEqual(await claim(order,first,other), missing);
    assert.deepEqual(await claim(order,null), missing);
    assert.equal((await stored(order)).ai_attempts, 0);
  });

  await t.test("competing requests get one claim; no token leaks, writes by strangers or new charges on revisit", async () => {
    const tokens = [first, second];
    const results = await Promise.all(tokens.map(token => claim(order,token)));
    const winner = results.findIndex(v => v.status === "claimed");
    assert.notEqual(winner, -1);
    assert.deepEqual(results[winner], { status: "claimed", report });
    assert.deepEqual(results[1-winner], { status: "processing" });
    assert.deepEqual((await lookup(order))[0].ai, { status: "processing" });
    assert.deepEqual(await finish(order,tokens[winner],reading,other), missing);
    assert.deepEqual(await finish(order,tokens[1-winner],reading), { status: "processing" });
    assert.deepEqual(await finish(order,tokens[winner],reading), saved);
    assert.deepEqual(await claim(order,id(13)), saved);
    assert.deepEqual((await lookup(order))[0].ai, saved);
    assert.deepEqual(await finish(order,tokens[winner],null), { status: "unavailable" });
    await db.exec(sql);
    assert.deepEqual(await stored(order), { ai_attempts:1, ai_token:null, ai_reading:reading });
    assert.deepEqual(Object.keys((await lookup())[0]).sort(), ["approvedAt","orderId"]);
    await cancel(order);
    assert.equal(await stored(order), undefined);
    assert.deepEqual(await lookup(order), []);
    assert.deepEqual(await claim(order,second), missing);
  });

  await t.test("unpaid, changed or refunded orders cannot claim or publish", async () => {
    const pending = await reserve("b");
    assert.deepEqual(await lookup(pending), []);
    assert.deepEqual(await claim(pending,first), missing);
    await approve(pending);
    assert.equal((await claim(pending,first)).status, "claimed");
    for (const [column, changed, original] of [
      ["user_id", other, owner], ["amount", 900, 1000], ["product_type", "one_on_one_contact_exchange", "saju_report"],
      ["approved_at", null, new Date().toISOString()],
    ]) {
      const set = value => db.query("update toss_test_payment_orders set " + column + "=$1 where toss_order_id=$2", [value,pending]);
      await set(changed);
      assert.deepEqual(await lookup(pending), []);
      assert.deepEqual(await claim(pending,second), missing);
      assert.deepEqual(await finish(pending,first,reading), missing);
      assert.deepEqual(await finish(pending,first,reading,other), missing);
      await set(original);
    }
    await cancel(pending);
    assert.deepEqual(await finish(pending,first,reading), missing);
    assert.equal(await stored(pending), undefined);
  });

  await t.test("timeout can be retried once; a late first worker cannot overwrite the second", async () => {
    const timed = await reserve("c");
    await approve(timed);
    await claim(timed,first);
    await expire(timed);
    assert.deepEqual((await lookup(timed))[0].ai, { status: "failed" });
    assert.deepEqual(await finish(timed,first,reading), { status: "failed" });
    assert.equal((await claim(timed,second)).status, "claimed");
    assert.deepEqual(await finish(timed,first,reading), { status: "processing" });
    assert.deepEqual(await finish(timed,second,reading), saved);
    assert.deepEqual(await stored(timed), { ai_attempts:2, ai_token:null, ai_reading:reading });
  });

  await t.test("failed requests, invalid payloads and expired retries leave the full report intact", async () => {
    for (const [key, bad] of [
      ["d", { ...reading, extra: true }], ["e", { love: "불완전" }], ["f", { ...reading, love: " " }],
      ["1", { ...reading, partner: {} }], ["2", { ...reading, timing: "가".repeat(1001) }], ["3", null],
    ]) {
      const failed = await reserve(key);
      await approve(failed);
      await claim(failed,first);
      assert.deepEqual(await finish(failed,first,bad), { status: "failed" });
      assert.deepEqual((await lookup(failed))[0].ai, { status: "failed" });
      assert.equal((await claim(failed,second)).status, "claimed");
      if (bad === null) await expire(failed);
      else assert.deepEqual(await finish(failed,second,null), { status: "unavailable" });
      assert.deepEqual(await claim(failed,id(13)), { status: "unavailable" });
      const detail = (await lookup(failed))[0];
      assert.deepEqual(detail.ai, { status: "unavailable" });
      assert.deepEqual(detail.report, report);
      assert.equal((await stored(failed)).ai_reading, null);
    }
    await db.query("delete from auth.users where id=$1", [owner]);
    assert.deepEqual(await lookup(), []);
    assert.equal((await one("select count(*)::int as n from saju_reports")).n, 0);
  });
});
