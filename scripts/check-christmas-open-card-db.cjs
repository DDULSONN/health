/* eslint-disable @typescript-eslint/no-require-imports */
// In-memory PostgreSQL only; no credentials, production data or network.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { PGlite } = require("@electric-sql/pglite");
const sql = name => readFileSync(join(__dirname, "../supabase/sql", "dating_paid_cards" + name + ".sql"), "utf8");
const migration = sql("_christmas_2026");

test("Christmas plan: repeatable migration, old access and RLS retained, server-only reads", async () => {
  const db = new PGlite();
  const rows = async (query, params = []) => (await db.query(query, params)).rows;
  const permissions = () => rows(`
    select r, a.attname, p, has_column_privilege(r, a.attrelid, a.attnum, p) as allowed
    from pg_attribute a cross join unnest(array['anon','authenticated','service_role']) r
      cross join unnest(array['SELECT','SELECT WITH GRANT OPTION','INSERT','UPDATE']) p
    where a.attrelid='dating_paid_cards'::regclass and a.attnum>0 and not a.attisdropped
      and a.attname <> 'christmas_plan_2026' order by r,a.attnum,p`);
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create table auth.users(id uuid primary key);
      insert into auth.users values ('00000000-0000-4000-8000-000000000001');
      create function auth.uid() returns uuid language sql as $$select null::uuid$$;
      create table profiles(user_id uuid, role text);
      grant select on profiles to authenticated;
    `);
    await db.exec(sql(""));
    await db.exec(sql("_display_mode"));
    await db.exec(`
      grant select on dating_paid_cards to anon;
      grant select on dating_paid_cards to authenticated with grant option;
      grant insert, update on dating_paid_cards to authenticated;
      grant all on dating_paid_cards to service_role;
      insert into dating_paid_cards(user_id,nickname,gender,instagram_id,status,expires_at,display_mode)
      select id, label, 'M','test', state, now()+interval '1 day', mode from auth.users
      cross join (values ('visible','approved','instant_public'), ('private','pending','priority_24h')) t(label,state,mode);
    `);
    const original = await permissions();
    await db.exec(migration);
    assert.deepEqual(await permissions(), original);
    await db.exec("set role service_role");
    assert.deepEqual(await rows("select christmas_plan_2026 from dating_paid_cards"), [{christmas_plan_2026:null},{christmas_plan_2026:null}]);
    const update = plan => rows("update dating_paid_cards set christmas_plan_2026=$1 where nickname='visible' returning christmas_plan_2026", [plan]);
    for (const value of ["workout","coffee","dinner","undecided","date",null,"coffee"]) {
      assert.deepEqual(await update(value), [{christmas_plan_2026:value}]);
    }
    for (const value of ["","Coffee","not-a-plan"]) await assert.rejects(update(value), {code:"23514"});
    await db.exec("reset role");
    await db.exec(migration);
    assert.deepEqual(await permissions(), original);
    for (const role of ["anon","authenticated"]) {
      await db.exec("set role " + role);
      assert.deepEqual(await rows("select nickname,display_mode from dating_paid_cards"), [{nickname:"visible",display_mode:"instant_public"}]);
      await assert.rejects(rows("select christmas_plan_2026 from dating_paid_cards"), {code:"42501"});
      await db.exec("reset role");
    }
    await db.exec("set role service_role");
    assert.deepEqual(await rows("select christmas_plan_2026 from dating_paid_cards where nickname='visible'"), [{christmas_plan_2026:"coffee"}]);
    await db.exec("reset role; revoke select on dating_paid_cards from anon; grant select (nickname) on dating_paid_cards to anon");
    const restricted = await permissions();
    await db.exec(migration);
    assert.deepEqual(await permissions(), restricted);
    await db.exec("grant select on dating_paid_cards to public");
    await assert.rejects(db.exec(migration), {code:"P0001"});
    await db.exec("rollback");
  } finally {
    await db.close();
  }
});
