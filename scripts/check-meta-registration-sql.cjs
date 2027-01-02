/* eslint-disable @typescript-eslint/no-require-imports */
// Local, disposable PostgreSQL only. No network, credentials, or production data.
const { before, beforeEach, after, test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { PGlite } = require("@electric-sql/pglite");

const db = new PGlite();
const migration = name => readFileSync(join(__dirname, "../supabase/sql", name + ".sql"), "utf8");
const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const count = table => scalar(`select count(*)::int from signup_measure_v1.${table}`);
const claim = (id, receipt, issued) => scalar(
  "select public.gym_meta_registration_claim_v1($1,$2,$3)", [id, receipt, issued]);
const internal = (id, ticket, issued) => scalar(
  "select public.gym_signup_measure_claim_v1($1,$2,$3)", [id, ticket, issued]);
const expire = () => scalar("select public.gym_signup_measure_expire_v1()");
const minute = 60 * 1000;
let now;

async function member(created = now - minute, confirmed = now - 1000) {
  const id = randomUUID();
  await db.query(`insert into auth.users(id,created_at,email_confirmed_at)
    values ($1,to_timestamp($2::bigint/1000.0),to_timestamp($3::bigint/1000.0))`,
    [id, created, confirmed]);
  await db.query("insert into public.profiles(user_id) values ($1)", [id]);
  return id;
}

before(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key,created_at timestamptz,email_confirmed_at timestamptz,
      deleted_at timestamptz,is_anonymous boolean default false,banned_until timestamptz);
    create table public.profiles(user_id uuid primary key,role text default 'user',is_banned boolean default false);
    create table public.dating_cards(owner_user_id uuid,created_at timestamptz);
    create table public.dating_1on1_cards(user_id uuid,created_at timestamptz);`);
  await db.exec(migration("signup_measurement"));
  await db.exec("update signup_measure_v1.window_start set opened=now()-interval '2 days'");
  now = Number(await scalar("select floor(extract(epoch from clock_timestamp())*1000)::bigint"));
  // Install over an existing internal consent, not just an empty database.
  assert.equal(await internal(await member(), randomUUID(), now - 2 * minute), true);
  await db.exec(migration("signup_meta_registration"));
  assert.equal(await count("choice"), 1);
  assert.equal(await count("meta_registration"), 0);
});
beforeEach(async () => {
  await db.exec(`reset role; truncate auth.users,public.profiles,signup_measure_v1.choice,
    signup_measure_v1.spent,signup_measure_v1.meta_registration;
    update signup_measure_v1.window_start set opened=now()-interval '2 days'`);
  now = Number(await scalar("select floor(extract(epoch from clock_timestamp())*1000)::bigint"));
});
after(() => db.close());

test("RLS is enabled, the table is private, only the server role can call either RPC", async () => {
  const id = await member(), ticket = randomUUID(), issued = now - 2 * minute;
  assert.equal(await scalar(`select relrowsecurity from pg_class
    where oid='signup_measure_v1.meta_registration'::regclass`), true);
  const fields = (await db.query(`select column_name from information_schema.columns
    where table_schema='signup_measure_v1' and table_name='meta_registration' order by ordinal_position`)).rows;
  assert.deepEqual(fields.map(x => x.column_name), ["subject", "ticket", "selected", "claimed", "version"]);
  for (const role of ["anon", "authenticated", "service_role"]) {
    await db.exec("set role " + role);
    await assert.rejects(db.query("select * from signup_measure_v1.meta_registration"), /permission denied/);
    if (role === "service_role") {
      assert.equal(await claim(id, ticket, issued), true);
      assert.equal(await expire(), true);
    } else {
      await assert.rejects(claim(id, ticket, issued), /permission denied/);
      await assert.rejects(expire(), /permission denied/);
    }
    await db.exec("reset role");
  }
  assert.equal(await scalar("select version from signup_measure_v1.meta_registration"), "meta-registration-v1");
});

test("one atomic winner for retries, distinct tickets on one member and cross-member replay", async () => {
  const a = await member(), b = await member(), t = randomUUID(), t2 = randomUUID(), issued = now - 2 * minute;
  const results = await Promise.all(Array.from({length: 6}, () => claim(a, t, issued)));
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(await claim(b, t, issued), false);
  assert.equal(await claim(a, t2, issued), false);
  assert.equal(await claim(b, t2, issued), true);
  assert.equal(await count("meta_registration"), 2);
});

test("no shared consent, receipt bookkeeping, totals or withdrawal between the two purposes", async () => {
  const a = await member(), b = await member(), issued = now - 2 * minute;
  assert.equal(await claim(a, randomUUID(), issued), true);
  assert.equal(await count("choice"), 0);
  assert.equal(await count("spent"), 0);
  assert.equal(await scalar("select opted_in::int from public.gym_signup_measure_totals_v1()"), 0);
  assert.equal(await internal(b, randomUUID(), issued), true);
  assert.equal(await count("meta_registration"), 1);
  assert.equal(await claim(b, randomUUID(), issued), true);
  assert.equal(await scalar("select public.gym_signup_measure_pref_v1($1,'withdraw')", [b]), "withdrawn");
  assert.equal(await claim(b, randomUUID(), issued), false);
  assert.equal(await count("choice"), 0);
  assert.equal(await count("spent"), 1);
  assert.equal(await count("meta_registration"), 2);
});

test("malformed, future, stale, pre-install and out-of-window attempts fail closed", async () => {
  const issued = now - 2 * minute, id = await member(), t = randomUUID();
  for (const args of [[null,t,issued], [id,null,issued], [id,t,null], [id,id,issued],
    [id,"00000000-0000-0000-0000-000000000000",issued], [id,t,0], [id,t,"9223372036854775807"],
    [id,t,now+minute], [id,t,now-1000], [id,t,now-32*minute], [randomUUID(),t,issued]]) {
    assert.equal(await claim(...args), false);
  }
  const old = now - 1440 * minute;
  assert.equal(await claim(await member(old + 1000), t, old), false);
  await db.exec("update signup_measure_v1.window_start set opened=now()");
  assert.equal(await claim(id, t, issued), false);
  assert.equal(await count("meta_registration"), 0);
});

test("only a verified, non-banned, ordinary new account is eligible", async () => {
  const issued = now - 2 * minute;
  for (const sql of [
    "update auth.users set deleted_at=now()", "update auth.users set is_anonymous=true",
    "update auth.users set banned_until=now()+interval '1 day'", "update auth.users set email_confirmed_at=null",
    "update auth.users set email_confirmed_at=now()+interval '1 day'",
    "update auth.users set email_confirmed_at=created_at-interval '1 second'",
    "update public.profiles set is_banned=true", "update public.profiles set role='admin'",
    "delete from public.profiles",
  ]) {
    const id = await member();
    await db.exec(sql);
    assert.equal(await claim(id, randomUUID(), issued), false, sql);
  }
  assert.equal(await count("meta_registration"), 0);
  assert.equal(await claim(await member(now - 120 * minute), randomUUID(), now - 121 * minute), true);
});

test("scheduled expiry preserves internal cleanup, purges old and deleted claims and retains live ones", async () => {
  const issued = now - 2 * minute;
  const old = await member(), deleted = await member(), live = await member(), removed = await member();
  for (const id of [old, deleted, live, removed]) {
    assert.equal(await claim(id, randomUUID(), issued), true);
    assert.equal(await internal(id, randomUUID(), issued), true);
  }
  await db.query("delete from public.profiles where user_id=$1", [removed]);
  assert.equal(await count("meta_registration"), 3);
  await db.query("update auth.users set deleted_at=now() where id=$1", [deleted]);
  await db.query(`update signup_measure_v1.meta_registration set selected=now()-interval '25 hours',
    claimed=now()-interval '24 hours' where subject=$1`, [old]);
  await db.query(`update signup_measure_v1.choice set selected=now()-interval '8 days',
    confirmed=now()-interval '7 days' where subject=$1`, [old]);
  await db.exec("update signup_measure_v1.spent set expiry=now()-interval '1 second'");
  assert.equal(await expire(), true);
  assert.equal(await expire(), true);
  assert.equal(await count("spent"), 0);
  for (const table of ["choice", "meta_registration"]) {
    assert.equal(await count(table), 1);
    assert.equal(await scalar(`select subject=$1 from signup_measure_v1.${table}`, [live]), true);
  }
});
