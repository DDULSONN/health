/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");

const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const read = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8");

function load(name) {
  const out = {};
  const source = ts.transpileModule(read(name), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function("exports", "require", source)(out, id => load(id.replace("@/", "") + ".ts"));
  return out;
}
const quiz = load("lib/friend-style.ts");
const old = load("lib/love-test.ts");
test("distinct names, valid choices, all types reachable, no made-up stats", () => {
  const names = new Set();
  for (let i = 0; i < 4096; i++) names.add(old.scoreQuiz(old.questions.map((_, j) => (i >> j) & 1)).name);
  assert.equal(names.size, 16);
  const possible = new Set();
  for (let i = 0; i < 2048; i++) {
    const answers = [i & 1, ...Array.from({ length: 5 }, (_, j) => (i >> (2*j + 1)) & 3)];
    possible.add(quiz.styleOf(answers));
  }
  assert.equal(possible.size, 12);
  for (const p of quiz.portraits) {
    assert.ok(!names.has(p.name) && !names.has(p.name.replace(/ 짐냥이$/, "")));
    names.add(p.name);
    assert.equal(p.strengths.length, 3);
    assert.ok(fs.existsSync(path.join(__dirname, "../public", p.cat)));
  }
  assert.equal(quiz.validAnswers([2,0,0,0,0,0]), false);
  const [a,b] = quiz.portraits.map(p => p.example);
  assert.equal(quiz.compareVotes(a, []).percent, null);
  const tie = quiz.compareVotes(a,[a,b]);
  assert.deepEqual(tie.leaders,[0,1]);
  assert.equal(tie.same, 7);
  assert.equal(tie.percent, 58);
});
test("service-only, active invite required, atomic votes, deletion, verified conversions", async t => {
  const { db, rpc } = await require("./fixtures/friend-style-db.cjs")();
  t.after(() => db.close());
  const send = (p_action, args) => rpc("friend_style_action", { p_action, ...args });
  const report = () => rpc("admin_friend_style_summary", { p_days: 7 });
  await db.exec("set role anon");
  await assert.rejects(db.query("select * from friend_style_tests"), /permission denied/);
  await assert.rejects(send("start"), /permission denied/);
  await db.exec("set role authenticated");
  await assert.rejects(report(), /permission denied/);
  await db.exec("set role service_role");
  const mine = { p_owner: "owner" };
  const p_id = randomUUID();
  const { nonce } = await send("start", { p_viewer: "creator" });
  const create = { p_id, ...mine, p_browser:"self",p_viewer:"creator",p_nonce:nonce,p_name:"테스터",p_answers:[0,0,0,0,0,0] };
  assert.equal((await send("create", create)).code, "challenge");
  const wait = () => db.exec("update friend_style_attempts set started_at=now()-interval '5 seconds'");
  await wait();
  assert.equal((await send("create",create)).id,p_id);
  assert.equal((await send("create",create)).id,p_id);
  assert.equal((await send("manage", {p_owner:"wrong"})).code, "missing");
  assert.equal((await send("manage", mine)).votes.length, 0);
  assert.equal((await send("visit",{p_id,p_viewer:"self"})).code,"self");
  const friend = { p_id,p_viewer:"friend" };
  await send("visit",{...friend,p_browser:"b1",p_fresh:true});
  await send("visit",{...friend,p_browser:"b1"});
  const attempt = await send("start", friend);
  const vote = {...friend,p_answers:[0,1,2,3,0,1],p_nonce:attempt.nonce};
  await wait();
  assert.equal((await send("vote",{...vote,p_viewer:"fake"})).code,"challenge");
  assert.deepEqual(await Promise.all([send("vote",vote),send("vote",vote)]),[{ok:true},{code:"duplicate"}]);
  assert.equal((await send("manage",mine)).votes.length,1);
  await send("share",{...mine,p_channel:"story"});
  assert.equal((await report()).signups,0);
  const uid = randomUUID();
  await db.exec("reset role");
  await db.query("insert into profiles(user_id) values($1)",[uid]);
  await db.query("insert into dating_1on1_cards values($1)",[uid]);
  await db.query("insert into dating_1on1_match_proposals values($1,now()),($1,now())",[uid]);
  await db.exec("set role service_role");
  const signup = {p_browser:"b1", p_user:uid};
  await send("signup",{...signup,p_joined:"2020-01-01T00:00Z"});
  assert.equal((await report()).signups,0);
  await send("signup",{...signup,p_joined:new Date().toISOString()});
  const next = await send("start",{p_id,p_viewer:"late"});
  await wait();
  await send("stop",mine);
  assert.equal((await send("vote",{...vote,p_viewer:"late",p_nonce:next.nonce})).code,"closed");
  assert.equal((await send("manage",mine)).stopped,true);
  await send("delete",mine);
  assert.equal((await send("manage",mine)).code,"missing");
  assert.deepEqual((await db.query("select * from friend_style_votes")).rows,[]);
  assert.deepEqual((await db.query("select * from friend_style_attempts")).rows,[]);
  assert.deepEqual(await report(),{visitors:1, fresh:1, signups:1, profiles:1, firstRequests:1, create:1, start:1, link:1,
    friend_start:2, vote:1, share_story:1, visit:2});
});
