/* eslint-disable @typescript-eslint/no-require-imports */
// The real AI SDK builds and validates a Gateway request. The transport is a
// local fixture, not a user account, vercel env, external DB or paid API.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const sdk = require("ai");
const { runtime, read, id, load } = require("./fixtures/contact-checkout-runtime.cjs");

function snapshot() {
  const common = { "@fullstackfamily/manseryeok": require("@fullstackfamily/manseryeok"), "./types": load("lib/saju/types.ts") };
  const deps = { ...common, "./chart": load("lib/saju/chart.ts", common) };
  for (const file of ["cycles", "months", "partnership", "portraits", "habits", "affinity"]) {
    deps["./" + file] = load("lib/saju/" + file + ".ts", deps);
  }
  return load("lib/saju/report.ts", deps).buildSajuReport(
    {date:"1996-08-19",time:"17:42"}, new Date("2026-12-18T04:00Z"),
  );
}

const reading = {
  love: "처음 만났을 때 상대가 좋아하는 장소를 기억했다가 다음 약속을 제안하는 방식으로 호감을 표현해 보세요.",
  partner: "편한 침묵과 불편한 침묵의 차이를 살펴보세요. 나란히 걷다가 말이 끊겨도 어색하지 않은 사람인지요.",
  marriage: "함께 살고 싶은 사람이 있다면 쉬는 날의 아침 풍경부터 물어보세요. “주말 아침은 어떻게 보내고 싶어?”",
  timing: "2026년 12월에는 함께 쉬는 시간을 정해 보세요. 2027년 1월에는 각자 해 보고 싶었던 일도 나눠 봐요.",
  caution: "약속을 먼저 정하면 마음이 편할 수 있어요. 정하기 전에 “이번 주에는 어떤 하루를 보내고 싶어?”라고 물어보세요.",
};

test("paid-only opt-in, real SDK transport, save/replay, bounded failures and refund race", async t => {
  const { db, request } = await runtime();
  t.after(() => db.close());
  await db.exec(read("supabase/sql/saju_reports.sql"));
  await db.exec(read("supabase/sql/saju_ai.sql"));
  const report = snapshot();
  report.notes.push("secret-note");
  report.counts.internal = "secret-count";
  report.affinity.internal = "secret-affinity";
  report.pillars[0].internal = "secret-pillar";
  report.email = "secret-address@example.test";
  const row = async (sql, args) => (await db.query(sql, args)).rows[0];
  const reserve = async key => (await row("select reserve_saju_order($1,$2,$3) as data",
    [id(1),key.repeat(64),JSON.stringify(report)])).data.orderId;
  const pay = orderId => db.query("update toss_test_payment_orders set status='paid',approved_at=now(),payment_key='dummy',raw_response=jsonb_build_object('orderId',toss_order_id,'paymentKey','dummy','status','DONE','totalAmount',1000,'approvedAt',now()) where toss_order_id=$1", [orderId]);
  const admin = {
    async rpc(name, p) {
      const args = [p.p_user_id, p.p_order_id];
      if (name === "read_saju_orders") return row("select read_saju_orders($1,$2) as data",args);
      if (name === "claim_saju_ai") return row("select claim_saju_ai($1,$2,$3) as data",[...args,p.p_token]);
      assert.equal(name,"finish_saju_ai");
      return row("select finish_saju_ai($1,$2,$3,$4) as data",[...args,p.p_token,p.p_reading ? JSON.stringify(p.p_reading) : null]);
    },
  };
  const calls = [];
  const generated = { ...reading, timing: {
    first: { period:"2026년 12월", advice:"함께 쉬는 시간을 정해 보세요." },
    second: { period:"2027년 1월", advice:"각자 해 보고 싶었던 일도 나눠 봐요." },
  } };
  let output = generated;
  let beforeResponse;
  const provider = sdk.createGateway({
    apiKey: "local-only",
    fetch: async (_url, init) => {
      calls.push({ headers:new Headers(init.headers), body:JSON.parse(init.body) });
      await beforeResponse?.();
      if (output === null) return Response.json({error:"private failure"},{status:503});
      return Response.json({
        finishReason:{unified:"stop",raw:"stop"}, warnings:[],
        usage:{inputTokens:{total:50},outputTokens:{total:100}},
        content:[{type:"text",text:JSON.stringify(output)}],
      });
    },
  });
  let user = null;
  const env = { SAJU_AI_ENABLED:"true", AI_GATEWAY_API_KEY:"fixture" };
  const deps = {
    "@/lib/supabase/server": { createAdminClient: () => admin },
    "@/lib/supabase/request": { getRequestAuthContext: async () => ({ user }) },
    "@/lib/saju/report": {}, "@/lib/saju/input": {}, "@/lib/toss-payments": {},
    "@vercel/oidc": { getVercelOidcToken: async () => { throw Error("offline"); } },
    ai: { Output:sdk.Output, generateText: options => sdk.generateText({ ...options, model:provider(options.model) }) },
  };
  const globals = {process:{env}};
  const { POST } = load("app/api/saju/interpretation/route.ts",deps,globals);
  const { GET } = load("app/api/saju/orders/route.ts",deps,globals);
  const url = "/api/saju/interpretation";
  const get = orderId => GET(new Request("http://localhost/api/saju/orders?orderId="+orderId));
  const post = orderId => POST(request({orderId,consent:true},url));

  const orderId = await reserve("a");
  assert.equal((await post(orderId)).status,401);
  user = {id:id(1)};
  const crossOrigin = request({orderId,consent:true},url);
  crossOrigin.headers.set("origin","https://other.example");
  assert.equal((await POST(crossOrigin)).status,403);
  for (const payload of [{orderId}, {orderId, consent:false}, {orderId,consent:true, prompt:"oops"}, {orderId:[orderId],consent:true}]) {
    assert.equal((await POST(request(payload,url))).status,400);
  }
  assert.equal((await post(orderId)).status,404);
  await pay(orderId);
  user = {id:id(2)};
  assert.equal((await post(orderId)).status,404);
  user = {id:id(1)};
  delete env.AI_GATEWAY_API_KEY;
  assert.equal((await post(orderId)).status,503);
  assert.equal((await (await get(orderId)).json()).ai,undefined);
  env.AI_GATEWAY_API_KEY="fixture";
  assert.equal((await (await get(orderId)).json()).ai.status,"available");
  assert.equal(calls.length,0);

  beforeResponse = async () => {
    beforeResponse = undefined;
    const busy = await (await post(orderId)).json();
    assert.deepEqual(busy.ai,{status:"processing"});
  };
  const res = await post(orderId);
  assert.match(res.headers.get("cache-control"),/private, no-store/);
  assert.deepEqual(await res.json(),{ok:true,ai:{status:"ready",reading}});
  const first = calls[0];
  assert.equal(first.headers.get("ai-language-model-id"),"openai/gpt-4.1");
  assert.equal(first.body.providerOptions.gateway.zeroDataRetention,true);
  assert.deepEqual(first.body.providerOptions.gateway.only,["openai"]);
  assert.equal(first.body.providerOptions.openai.store,false);
  assert.equal(first.body.responseFormat.type,"json");
  assert.equal(first.body.maxOutputTokens,1800);
  const sent = JSON.stringify(first.body);
  assert.match(sent,/오행분포/);
  for (const item of [id(1),orderId,"secret-","1996","17:42","pillars","fingerprint","paymentKey"]) {
    assert.equal(sent.includes(item),false,"unexpected field in request");
  }
  assert.deepEqual((await (await post(orderId)).json()).ai.reading,reading);
  env.SAJU_AI_ENABLED="false";
  assert.deepEqual((await (await get(orderId)).json()).ai.reading,reading);
  assert.equal((await post(orderId)).status,503);
  assert.equal(calls.length,1);
  env.SAJU_AI_ENABLED="true";

  const failed = await reserve("b");
  await pay(failed);
  output = null;
  assert.deepEqual(await (await post(failed)).json(),{ok:true,ai:{status:"failed"}});
  assert.equal(calls.length,2);
  output = { ...generated, marriage:"<script>not permitted</script>" };
  assert.deepEqual(await (await post(failed)).json(),{ok:true,ai:{status:"unavailable"}});
  assert.deepEqual(await (await post(failed)).json(),{ok:true,ai:{status:"unavailable"}});
  assert.equal(calls.length,3);
  assert.deepEqual((await (await get(failed)).json()).report,report);

  const refunded = await reserve("c");
  await pay(refunded);
  output = generated;
  beforeResponse = () => db.query("update toss_test_payment_orders set status='canceled' where toss_order_id=$1",[refunded]);
  assert.equal((await post(refunded)).status,404);
  assert.equal((await get(refunded)).status,404);
  assert.equal(calls.length,4);

  const invalidPeriod = await reserve("d");
  await pay(invalidPeriod);
  beforeResponse = undefined;
  output = { ...generated, timing: { ...generated.timing, second: { ...generated.timing.second, period:"2041년 7월" } } };
  assert.equal((await (await post(invalidPeriod)).json()).ai.status,"failed");
  output = { ...generated, partner: "2029년 8월에 결혼 상대를 만나는 운세이니 그 전까지는 다른 만남을 미루세요." };
  assert.equal((await (await post(invalidPeriod)).json()).ai.status,"unavailable");
  assert.equal((await (await get(invalidPeriod)).json()).ai.reading,undefined);
  assert.equal(calls.length,6);

  const repeated = await reserve("e");
  await pay(repeated);
  output = { ...generated, timing: { ...generated.timing, second: {
    ...generated.timing.second, advice: " 함께 쉬는 시간을  정해 보세요! ",
  } } };
  assert.equal((await (await post(repeated)).json()).ai.status, "failed");
  output = { ...generated, partner: generated.love.replaceAll(" ", "  ") + "!" };
  assert.equal((await (await post(repeated)).json()).ai.status, "unavailable");
  assert.deepEqual((await (await get(repeated)).json()).report, report);
});
