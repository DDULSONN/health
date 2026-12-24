/* eslint-disable @typescript-eslint/no-require-imports */
// In-memory PostgreSQL; no environment, credentials, external DB or real users.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { PGlite } = require("@electric-sql/pglite");
const { unzipSync, strFromU8 } = require("fflate");
const routes = require("./fixtures/year-end-socks-api.cjs");
const migration = readFileSync(join(__dirname, "../supabase/sql/year_end_socks.sql"), "utf8");
const user = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const shipment = Buffer.alloc(72, 1).toString("base64");
const ok = { ok: true };
const fail = code => ({ ok: false, code });
const open = "2026-12-25 00:00+09";
const draw = "2027-01-02 00:00+09";
const claimEnd = "2027-01-10 00:00+09";

async function fixture(run, existingCount = 99) {
  const db = new PGlite();
  const rows = async (sql, params = []) => (await db.query(sql, params)).rows;
  const now = ts => rows("select set_config('test.socks_clock',$1,false)", [ts]);
  const call = async (who, action, input = {}) => (await rows(
    "select public.year_end_socks($1,$2,$3) as result",
    [typeof who === "number" ? user(who) : who, action, JSON.stringify(input)]
  ))[0].result;
  const admin = (action = "admin", input) => call(0, action, input);
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth;
      create table auth.users(id uuid primary key, created_at timestamptz, deleted_at timestamptz, banned_until timestamptz,
        confirmed_at timestamptz default '2026-12-25', is_anonymous boolean default false);
      create table profiles(user_id uuid primary key, role text, is_banned boolean);
      create table dating_cards(owner_user_id uuid, status text, created_at timestamptz);
      create table dating_paid_cards(user_id uuid, status text, created_at timestamptz);
      create table dating_1on1_cards(user_id uuid, status text, created_at timestamptz);
      create table dating_1on1_metric_events(user_id uuid,event_kind text,occurred_at timestamptz);
      create table notifications(user_id uuid, type text check(type='comment'), meta_json jsonb);
      insert into auth.users(id,created_at)
      select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
        case when n<100 then '2026-12-24 23:59:59.999999+09' else '${open}' end::timestamptz
      from generate_series(0,160) n where n<=${existingCount} or n>=100;
      insert into profiles select id,case when id='${user(0)}' then 'admin' else 'user' end,false from auth.users;
    `);
    await db.exec(migration);
    // Clock substitution is restricted to this second in-memory installation.
    await db.exec(migration.replace("clock_timestamp()", "current_setting('test.socks_clock')::timestamptz"));
    await now(open);
    await run({ db, rows, now, call, admin });
  } finally {
    await db.close();
  }
}

test("HTTP handlers through PostgreSQL to a private XLSX and parcel confirmation", () =>
  fixture(async ({ rows, now, call }) => {
    const { env, member, operator, cron } = routes(call, user);
    const feedback = { action: "note", note: "올해도 고마워요" };
    const confirm = action => ({ action, confirmed: true });
    const address = { name: "=1+1", phone: "010-0000-0000", zip: "00123", address: "테스트로 123", detail: "1동 & <2호>" };
    const claim = { action: "address", consent: true, address };
    const status = async (response, expected) => assert.equal((await response).status, expected);
    env.NEXT_PUBLIC_YEAR_END_SOCKS_ENABLED = "0";
    await status(member(1, feedback), 404);
    env.NEXT_PUBLIC_YEAR_END_SOCKS_ENABLED = "1";
    await status(member(null), 401);
    await status(operator(1), 403);
    await status(operator(1, confirm("export")), 403);
    await status(member(1, confirm("draw")), 400);
    const initial = await (await member(1)).json();
    assert.equal(initial.entered, true);
    assert.equal(initial.noteSent, false);
    await status(member(1, { action: "enter" }), 400);
    await status(member(1, { ...feedback, userId: user(3) }), 400);
    await status(member(1, feedback, { origin: "https://other.invalid" }), 403);
    await status(member(1, { ...feedback, note: "a".repeat(9000) }), 413);
    for (const note of ["", "    ", "가".repeat(161), null]) {
      await status(member(1, { action: "note", note }), 400);
    }
    await status(member(1, feedback), 200);
    assert.equal((await (await member(1)).json()).noteSent, true);
    await status(member(1, claim), 403);
    await now(draw);
    await status(operator(0, { action: "draw" }), 400);
    await status(operator(0, confirm("draw")), 200);
    await status(member(100, claim), 403);
    await status(member(1, { ...claim, consent: false }), 400);
    await status(member(1, { ...claim, address: { ...address, zip: "1234" } }), 400);
    await status(member(1, claim), 200);
    const cipher = (await rows("select shipment from year_end_socks_entries where user_id=$1", [user(1)]))[0].shipment;
    assert(!cipher.includes("01000000000"));
    const result = await member(1);
    assert.match(result.headers.get("cache-control"), /no-store/);
    const me = await result.json();
    assert.deepEqual(me.winner.address, { ...address, phone: "01000000000" });
    assert(!("shipment" in me.winner));
    assert.equal((await (await member(100)).json()).winner, null);
    assert.doesNotMatch(await (await operator(0)).text(), /테스트로|shipment|userId|01000000000/);
    const key = env.SOCKS_SHIPPING_KEY;
    env.SOCKS_SHIPPING_KEY = "";
    await status(operator(0, confirm("export")), 503);
    env.SOCKS_SHIPPING_KEY = key;
    const file = await operator(0, confirm("export"));
    assert.equal(file.status, 200);
    assert.match(file.headers.get("cache-control"), /no-store/);
    assert.match(file.headers.get("content-disposition"), /xlsx/);
    const xml = strFromU8(unzipSync(new Uint8Array(await file.arrayBuffer()))["xl/worksheets/sheet1.xml"]);
    for (const v of ["GT26-001", "01000000000", "00123", "테스트로 123 1동 &amp; &lt;2호&gt;", "=1+1"]) assert(xml.includes(v));
    assert.doesNotMatch(xml, /<f[> ]|올해도|00000000-0000/);
    await status(member(1, claim), 409);
    assert.equal((await (await member(1)).json()).winner.address, null);
    const items = [{ orderNo: me.winner.orderNo, tracking: "012345678901" }];
    await status(operator(0, { ...confirm("ship"), items }), 200);
    assert.equal((await (await member(1)).json()).winner.tracking, items[0].tracking);
    await status(operator(0, confirm("export")), 409);
    await status(cron(null), 401);
    await status(operator(0, confirm("purge")), 200);
    assert.equal((await (await member(1)).json()).winner.tracking, null);
  }, 1));

test("service-only, KST, automatic eligibility, optional feedback, revalidation and frozen draw", () =>
  fixture(async ({ db, rows, now, call, admin }) => {
    assert.deepEqual(await rows("select relrowsecurity from pg_class where relname in ('year_end_socks_entries','year_end_socks_campaign')"),
      [{ relrowsecurity: true }, { relrowsecurity: true }]);
    for (const role of ["anon", "authenticated", "service_role"]) {
      await db.exec("set role " + role);
      await assert.rejects(rows("select * from year_end_socks_entries"), { code: "42501" });
      await assert.rejects(rows("select * from year_end_socks_campaign"), { code: "42501" });
      if (role === "service_role") assert.equal((await call(1, "status")).ok, true);
      else await assert.rejects(call(1, "status"), { code: "42501" });
      await db.exec("reset role");
    }
    assert.deepEqual(await call(null, "admin"), fail("FORBIDDEN"));
    assert.deepEqual(await call(1, "cleanup"), fail("INVALID_INPUT"));
    await now("2026-12-24 14:59:59.999999Z");
    const before = await call(1, "status");
    assert.equal(before.phase, "before");
    assert.equal(before.entered, false);
    assert.deepEqual(before.eligible, []);
    assert.equal((await admin()).entries, 0);
    assert.deepEqual(await call(1, "note", { note: "안녕하세요", ts: open }), fail("NOT_OPEN"));
    await now(open);
    assert.deepEqual(await call(1, "status"), {
      ok: true, phase: "open", entered: true, noteSent: false, existing: true, eligible: ["thanks"], winner: null,
    });
    const initial = await admin();
    assert.deepEqual(initial.counts, { thanks: 5, welcome: 0, first: 0 });
    await db.exec(`begin;
      update profiles set role='user' where user_id='${user(0)}';
      update auth.users set confirmed_at=null where id='${user(1)}';
      update auth.users set is_anonymous=true where id='${user(2)}';`);
    assert.equal((await admin()).entries, 3);
    for (const n of [1, 2]) assert.equal((await call(n, "status")).entered, false);
    await db.exec("rollback");
    assert.deepEqual(await call(1, "enter"), fail("INVALID_INPUT"));
    for (const note of [undefined, "", "   ", "가".repeat(161), 1, null]) {
      assert.deepEqual(await call(1, "note", { note }), fail("INVALID_INPUT"));
    }
    assert.deepEqual(await call(1, "note", { note: "함께 운동해요" }), ok);
    assert.deepEqual(await call(1, "note", { note: "duplicate" }), ok);
    assert.equal((await call(1, "status")).noteSent, true);
    assert.deepEqual((await admin()).notes, ["함께 운동해요"]);
    assert.deepEqual((await admin()).counts, initial.counts);
    assert.equal((await call(100, "status")).entered, false);
    assert.deepEqual(await call(100, "note", { note: "감사해요" }), fail("NOT_ELIGIBLE"));
    await db.exec(`
      insert into dating_1on1_cards select id,'submitted','${open}' from auth.users
        where id in ('${user(1)}','${user(2)}','${user(3)}','${user(4)}','${user(5)}','${user(100)}');
      insert into dating_1on1_cards values ('${user(2)}','rejected','2026-01-01');
      insert into dating_1on1_metric_events values ('${user(3)}','application_created','2026-12-01');
      insert into dating_1on1_metric_events values (null,'application_created','2026-12-01');
      insert into dating_cards values ('${user(101)}','pending','${open}'),('${user(103)}','hidden','${open}');
      insert into dating_cards values ('${user(106)}','public','${open}'),('${user(107)}','pending','${open}');
      insert into dating_paid_cards values ('${user(102)}','approved','${open}'),('${user(104)}','rejected','${open}');
      insert into dating_1on1_cards values ('${user(105)}','submitted','2027-01-01 00:00+09');
    `);
    assert.deepEqual((await call(1, "status")).eligible, ["thanks", "first"]);
    for (const n of [2, 3]) assert.deepEqual((await call(n, "status")).eligible, ["thanks"]);
    for (const n of [100, 101, 102]) {
      assert.deepEqual((await call(n, "status")).eligible, ["welcome"]);
      assert.equal((await call(n, "status")).entered, true);
    }
    for (const n of [103, 104, 105]) assert.deepEqual((await call(n, "status")).eligible, []);
    await now("2026-12-31 23:59:59.999999+09");
    assert.deepEqual(await call(5, "note", { note: "가".repeat(160) }), ok);
    assert.deepEqual(await call(106, "note", { note: "감" }), ok);
    await now("2027-01-01 00:00+09");
    assert.deepEqual(await call(3, "note", { note: "안녕하세요" }), fail("NOT_OPEN"));
    assert.deepEqual(await admin("draw"), fail("DRAW_UNAVAILABLE"));
    assert.deepEqual((await admin()).counts, { thanks: 5, welcome: 5, first: 3 });
    await db.exec(`
      update profiles set role='admin' where user_id='${user(3)}';
      update dating_1on1_cards set status='rejected' where user_id='${user(5)}';
      update dating_cards set status='hidden' where owner_user_id='${user(106)}';
      update profiles set is_banned=true where user_id='${user(100)}';
      update auth.users set banned_until='2027-01-12' where id='${user(101)}';
      update auth.users set deleted_at='2027-01-01' where id='${user(102)}';
    `);
    await now(draw);
    assert.deepEqual(await admin("draw"), ok);
    assert.equal((await call(1, "status")).winner.track, "first");
    assert.equal((await call(2, "status")).winner.track, "thanks");
    // Neither member has visited the event or posted anything before the draw.
    assert.equal((await call(4, "status")).winner.track, "first");
    assert.equal((await call(107, "status")).winner.track, "welcome");
    // Feedback does not preserve an invalidated first or welcome qualification.
    assert.equal((await call(5, "status")).winner.track, "thanks");
    assert.equal((await call(106, "status")).entered, false);
    const frozen = await admin();
    assert.deepEqual(frozen.counts, { thanks: 4, welcome: 1, first: 2 });
    assert.equal(frozen.winners.length, 5);
    for (const n of [100, 101, 102]) assert.deepEqual(await call(n, "status"), fail("FORBIDDEN"));
    assert.deepEqual(await call(106, "address", { shipment }), fail("NOT_WINNER"));
    await db.exec(`
      update dating_1on1_cards set status='rejected' where user_id='${user(4)}';
      update dating_cards set status='hidden' where owner_user_id='${user(107)}';
      update dating_cards set status='public' where owner_user_id='${user(106)}';
    `);
    assert.deepEqual((await admin()).counts, frozen.counts);
    assert.deepEqual((await call(4, "status")).eligible, ["thanks", "first"]);
    assert.deepEqual((await call(107, "status")).eligible, ["welcome"]);
    assert.equal((await call(106, "status")).entered, false);
  }, 5));

test("automatic draw, 80 distinct winners, atomic 80-order shipping, notice rollback and Feb 1 hard stop", () =>
  fixture(async ({ db, rows, now, call, admin }) => {
    await now(draw);
    await db.exec("begin");
    await rows("update profiles set is_banned=true where user_id<>$1", [user(0)]);
    assert.deepEqual(await admin("draw"), fail("DRAW_UNAVAILABLE"));
    await db.exec("rollback");
    await now(open);
    await db.exec(`
      insert into dating_1on1_cards select id,'approved','${open}' from auth.users
        where id between '${user(1)}' and '${user(20)}' or id>='${user(100)}';
    `);
    // All 160 users qualify without a single member request. Leave every
    // first-timer and newcomer completely untouched until after the draw.
    const pool = await admin();
    assert.equal(pool.entries, 160);
    assert.deepEqual(pool.counts, { thanks: 99, first: 20, welcome: 61 });
    assert.deepEqual(pool.notes, []);
    await db.exec(`
      select year_end_socks(id,'note','{"note":"응원합니다"}') from auth.users
        where id between '${user(21)}' and '${user(71)}';
    `);
    assert.equal((await admin()).notes.length, 50);
    assert.equal((await admin()).entries, pool.entries);
    assert.deepEqual((await admin()).counts, pool.counts);
    await now("2027-01-09 00:00+09");
    assert.deepEqual(await admin("draw"), fail("DRAW_UNAVAILABLE"));
    await now("2027-01-08 23:59:59.999999+09");
    await db.exec("alter table notifications add constraint simulate_failure check(false)");
    await assert.rejects(admin("draw"), { code: "23514" });
    assert.equal((await admin()).drawnAt, null);
    assert.equal((await admin()).winners.length, 0);
    await db.exec("alter table notifications drop constraint simulate_failure");
    assert.deepEqual(await admin("draw"), ok);
    const state = await admin();
    assert.equal((await call(160, "status")).entered, true);
    assert.equal((await call(160, "status")).noteSent, false);
    assert.equal(state.winners.length, 80);
    assert.equal(new Set(state.winners.map(w => w.orderNo)).size, 80);
    for (const [track, count] of Object.entries({ first: 10, thanks: 20, welcome: 50 })) {
      assert.equal(state.winners.filter(w => w.track === track).length, count);
    }
    assert.deepEqual(await admin("draw"), ok);
    assert.deepEqual(await admin(), state);
    assert.deepEqual(await rows(`
      select count(distinct user_id)::int as people,count(*)::int as notices from notifications
      where meta_json->>'notification_type'='year_end_socks_winner' and meta_json->>'notification_route'='/events/socks'
    `), [{ people: 80, notices: 80 }]);

    // Exercise full fulfillment, then restore the same draw to test late claims.
    await db.exec("begin");
    const claims = await rows("select year_end_socks(user_id,'address',$1) as result from notifications",
      [JSON.stringify({ shipment })]);
    assert.equal(claims.filter(r => r.result.ok).length, 80);
    const exported = await admin("export");
    assert.equal(exported.rows.length, 80);
    assert.equal(new Set(exported.rows.map(r => r.userId)).size, 80);
    const items = exported.rows.map(({ orderNo }, i) => ({ orderNo, tracking: String(i + 1).padStart(12, "0") }));
    const extra = { orderNo: "GT26-081", tracking: "000000000081" };
    assert.deepEqual(await admin("ship", { items: [...items, extra] }), fail("INVALID_INPUT"));
    assert.ok((await admin()).winners.every(w => w.tracking === null));
    assert.deepEqual(await admin("ship", { items }), ok);
    assert.deepEqual(await admin("ship", { items }), ok);
    assert.deepEqual((await admin()).winners.map(({ orderNo, tracking }) => ({ orderNo, tracking })), items);
    assert.deepEqual(await rows(`
      select count(distinct user_id)::int as people,count(*)::int as notices from notifications
      where meta_json->>'notification_type'='year_end_socks_shipped' and meta_json->>'notification_route'='/events/socks'
    `), [{ people: 80, notices: 80 }]);
    await db.exec("rollback");
    const winner = (await rows("select user_id from notifications limit 1"))[0].user_id;
    await now("2027-01-09 23:59:59.999999+09");
    assert.deepEqual(await call(winner, "address", { shipment }), ok);
    assert.deepEqual(await admin("export"), fail("EXPORT_UNAVAILABLE"));
    await now(claimEnd);
    assert.deepEqual(await call(winner, "address", { shipment }), fail("ADDRESS_CLOSED"));
    assert.equal((await admin("export")).rows.length, 1);
    await now("2027-01-31 23:59:59+09");
    assert.deepEqual(await call(null, "cleanup"), ok);
    assert.equal((await admin()).canExport, true);
    await now("2027-02-01 00:00+09");
    assert.equal((await admin()).phase, "ended");
    assert.deepEqual((await admin()).notes, []);
    assert.deepEqual(await admin("export"), fail("EXPORT_UNAVAILABLE"));
    assert.deepEqual(await admin("ship"), fail("SHIP_UNAVAILABLE"));
    assert.deepEqual(await call(null, "cleanup"), ok);
    assert.deepEqual(await call(null, "cleanup"), ok);
    assert.deepEqual(await rows("select 1 from year_end_socks_entries where shipment is not null or note is not null"), []);
    assert.ok((await admin()).purgedAt);
  }));

test("owner-only ciphertext, frozen export, active recipients, atomic shipment, notice privacy and purge", () =>
  fixture(async ({ db, rows, now, call, admin }) => {
    assert.deepEqual(await call(1, "note", { note: "고마워요" }), ok);
    await now(draw);
    assert.deepEqual(await admin("draw"), ok);
    const address = (id, value) => call(id, "address", { shipment: value });
    for (const value of ["plain address", "@".repeat(80), "A".repeat(4100), null, 123]) {
      assert.deepEqual(await address(1, value), fail("INVALID_INPUT"));
    }
    assert.deepEqual(await address(1, shipment), ok);
    assert.equal((await call(2, "status")).winner.shipment, null);
    assert.equal((await call(1, "status")).winner.shipment, shipment);
    const updated = Buffer.alloc(72, 2).toString("base64");
    assert.deepEqual(await address(1, updated), ok);
    assert.deepEqual(await address(2, shipment), ok);
    assert.deepEqual(await address(3, shipment), ok);
    const view = await admin();
    for (const secret of [shipment, updated, user(1), user(2), user(3)]) assert.ok(!JSON.stringify(view).includes(secret));
    assert.equal(view.canExport, true);
    const ship = (...items) => admin("ship", { items });
    assert.deepEqual(await ship(), fail("SHIP_UNAVAILABLE"));
    await db.exec(`update profiles set is_banned=true where user_id='${user(3)}'`);
    assert.equal((await admin()).winners.length, 2);
    const csv = await admin("export");
    assert.deepEqual(await admin("export"), csv);
    assert.equal(csv.rows.length, 2);
    assert.equal(csv.rows.find(r => r.userId === user(1)).shipment, updated);
    assert.deepEqual(await address(1, shipment), fail("ADDRESS_CLOSED"));
    assert.equal((await call(1, "status")).winner.shipment, null);
    assert.deepEqual(await admin("purge"), fail("PURGE_UNAVAILABLE"));
    const [a, b] = csv.rows.map(({ orderNo }, i) => ({ orderNo, tracking: "0001234567" + i }));
    for (const invalid of [a, { ...b, tracking: a.tracking }, { ...b, tracking: 1234567890 },
      { ...b, tracking: "01234" }, { ...b, orderNo: "GT26-099" }]) {
      assert.deepEqual(await ship(a, invalid), fail("INVALID_INPUT"));
    }
    assert.ok((await admin()).winners.every(w => w.tracking === null));
    assert.deepEqual(await ship(a), ok);
    assert.deepEqual((await admin("export")).rows, [csv.rows[1]]);
    assert.deepEqual(await ship({ ...b, tracking: a.tracking }), fail("INVALID_INPUT"));
    assert.deepEqual(await ship(a, b), ok);
    assert.deepEqual(await ship(a, b), ok);
    assert.equal((await call(csv.rows[0].userId, "status")).winner.tracking, a.tracking);
    assert.equal((await call(csv.rows[1].userId, "status")).winner.tracking, b.tracking);
    const notices = await rows("select meta_json from notifications where meta_json->>'notification_type'='year_end_socks_shipped'");
    assert.equal(notices.length, 2);
    for (const secret of [a.tracking, b.tracking, shipment, updated]) assert.ok(!JSON.stringify(notices).includes(secret));
    assert.deepEqual(await admin("export"), fail("EXPORT_UNAVAILABLE"));
    assert.equal((await admin()).canPurge, true);
    assert.deepEqual(await admin("purge"), ok);
    assert.deepEqual(await admin("purge"), ok);
    assert.deepEqual(await rows("select 1 from year_end_socks_entries where shipment is not null or note is not null or tracking is not null"), []);
    assert.equal((await call(1, "status")).winner.tracking, null);
    assert.deepEqual(await address(2, shipment), fail("ADDRESS_CLOSED"));
    assert.deepEqual(await ship(a), fail("SHIP_UNAVAILABLE"));
  }, 3));
