/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const { PGlite } = require(process.env.SPOTLIGHT_PGLITE_PATH || "@electric-sql/pglite");
const users = {
  owner: "00000000-0000-0000-0000-000000000011", other: "00000000-0000-0000-0000-000000000022",
  admin: "00000000-0000-0000-0000-000000000033",
};
const cardId = "00000000-0000-0000-0000-000000000044";
const otherCardId = "00000000-0000-0000-0000-000000000055";
const postUrl = "https://www.instagram.com/p/D1234_abc/";
const sql = read("supabase/sql/dating_instagram_spotlight.sql");
const version = "2026-12-05-v1";

test("isolated PostgreSQL: consent, ownership, replay, photo changes, withdrawal, 48h feed and cleanup", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth;
      create table auth.users(id uuid primary key);
      create table profiles(user_id uuid primary key references auth.users(id) on delete cascade,
        phone_verified boolean, is_banned boolean);
      create table dating_cards(id uuid primary key, owner_user_id uuid references auth.users(id) on delete cascade,
        sex text, display_nickname text, age int, region text, height_cm int, job text, training_years int,
        ideal_type text, strengths_text text, instagram_id text, photo_visibility text, members_only boolean,
        photo_paths jsonb, status text, published_at timestamptz, expires_at timestamptz, created_at timestamptz);
    `);
    await db.exec(sql);
    await db.exec(sql); // reapply must be safe
    const run = (q, params = []) => db.query(q, params);
    const rpc = async (name, params) => (await run(
      `select public.${name}(${params.map((_, i) => '$' + (i + 1)).join(',')}) as result`, params
    )).rows[0]?.result;
    const submit = async (user = users.owner, note = "안녕하세요", consent = true, revision, card = cardId) =>
      rpc("submit_dating_instagram_spotlight", [user, card, revision ?? (
        (await rpc("get_dating_instagram_spotlight_member", [card === cardId ? users.owner : users.other])).card?.fingerprint
        ?? "a".repeat(64)
      ), note, consent, true, true, version]);
    const review = (id, action, url = null) => rpc("review_dating_instagram_spotlight", [users.admin, id, action, url]);
    const withdraw = (id, user = users.owner) => rpc("withdraw_dating_instagram_spotlight", [user, id]);
    const admin = (status = null) => rpc("list_dating_instagram_spotlight", [status, null, null]);
    const feed = async () => (await run("select * from public.get_active_dating_instagram_spotlight_cards()")).rows;
    const fixed = async (sex) => (await run("select * from public.get_dating_instagram_spotlight_feed($1)", [sex])).rows;

    for (const id of Object.values(users)) {
      await run("insert into auth.users values ($1)", [id]);
      await run("insert into public.profiles values ($1,true,false)", [id]);
    }
    const photo = `cards/${users.owner}/raw/demo01.webp`;
    await run(`insert into public.dating_cards values
      ($1,$2,'male','테스트 닉네임',27,'서울 마포구',178,'job',3,'ideal','strength','private_ig','public',false,
      $3,'public',now(),now() + interval '1 day',now())`, [cardId, users.owner, JSON.stringify([photo])]);

    for (const role of ["anon", "authenticated", "service_role"]) {
      const { rows } = await run(`select has_table_privilege($1,'public.dating_instagram_spotlight_applications','select') as can_read,
        has_function_privilege($1,'public.get_active_dating_instagram_spotlight_cards()','execute') as can_execute,
        has_function_privilege($1,'public.get_dating_instagram_spotlight_feed(text)','execute') as can_pin,
        has_function_privilege($1,'public.review_dating_instagram_spotlight(uuid,uuid,text,text)','execute') as can_review,
        has_function_privilege($1,'public.withdraw_dating_instagram_spotlight(uuid,uuid)','execute') as can_withdraw`, [role]);
      const isService = role === "service_role";
      assert.deepEqual(rows, [{ can_read: isService, can_execute: isService, can_pin: isService, can_review: isService, can_withdraw: isService }]);
    }
    const profile = await rpc("get_dating_instagram_spotlight_member", [users.owner]);
    assert.equal(profile.card?.id, cardId);
    assert.equal(profile.application, null);
    assert.equal((await submit(users.other)).code, "CARD_UNAVAILABLE");
    assert.equal((await submit(users.owner, "", false)).code, "INVALID_CONSENT");
    await run("update dating_cards set photo_paths = $1", [JSON.stringify([`cards/${users.owner}/raw/different.webp`])]);
    assert.equal((await submit(users.owner, "", true, profile.card.fingerprint)).code, "CARD_CHANGED");
    await run("update dating_cards set photo_paths = $1", [JSON.stringify([photo])]);
    await run("update dating_cards set members_only = true");
    assert.equal((await submit()).code, "CARD_UNAVAILABLE");
    await run("update dating_cards set members_only = false, photo_visibility = 'blur'");
    assert.equal((await submit()).code, "CARD_UNAVAILABLE");
    await run("update dating_cards set photo_visibility = 'public'");
    const { application: first } = await submit();
    assert.equal(first.status, "pending");
    assert.equal((await submit()).application.id, first.id);
    assert.equal((await submit(users.owner, "다른 메모")).code, "APPLICATION_EXISTS");
    assert.equal((await withdraw(first.id, users.other)).code, "NOT_FOUND");
    assert.equal((await admin("pending"))[0].card.photo_path, photo);
    assert.equal((await review(first.id, "select")).application.status, "selected");
    await run("update dating_cards set photo_paths = $1", [JSON.stringify([`cards/${users.owner}/raw/demo02.webp`])]);
    assert.equal((await admin("selected"))[0].card, null);
    const { application: stalePublication } = await review(first.id, "publish", postUrl);
    assert.equal(stalePublication.status, "removal_requested");
    assert.equal(stalePublication.manual_removal_only, true);
    assert.equal(stalePublication.post_url, postUrl);
    assert.equal(stalePublication.note, "");
    assert.equal(stalePublication.card_fingerprint, null);
    assert.equal((await admin("removal_requested"))[0].id, first.id);
    assert.equal((await review(first.id, "publish", postUrl)).application.published_at, stalePublication.published_at);
    assert.deepEqual(await feed(), []);
    assert.equal((await review(first.id, "remove")).application.post_url, null);

    const { application: second } = await submit();
    assert.equal((await review(second.id, "publish", postUrl)).code, "STATUS_CHANGED");
    assert.equal((await review(second.id, "select")).application.status, "selected");
    assert.equal((await review(second.id, "publish", "https://instagram.com.evil.invalid/p/D1234/")).code, "INVALID_ACTION");
    const cardBefore = (await run("select to_jsonb(c) as card from dating_cards c where c.id = $1", [cardId])).rows[0].card;
    const { application: published } = await review(second.id, "publish", postUrl);
    assert.equal(published.status, "published");
    assert.equal(published.note, "");
    assert.equal((await review(second.id, "publish", postUrl)).application.published_at, published.published_at);
    assert.deepEqual((await feed()).map(r => r.card_id), [cardId]);
    const pinned = await fixed("male");
    assert.equal(pinned.length, 1);
    assert.equal(pinned[0].card.id, cardId);
    assert.equal(pinned[0].card.expires_at, cardBefore.expires_at);
    assert.equal(pinned[0].card.display_nickname, cardBefore.display_nickname);
    assert.equal(pinned[0].card.instagram_id, "private_ig"); // Service-only input to existing contact blocking.
    assert.deepEqual({
      id: pinned[0].card.id, owner: pinned[0].card.owner_user_id, sex: pinned[0].card.sex,
      status: pinned[0].card.status, membersOnly: pinned[0].card.members_only,
      photoVisibility: pinned[0].card.photo_visibility, photoPaths: pinned[0].card.photo_paths,
    }, {
      id: pinned[0].card_id, owner: users.owner, sex: "male", status: "public",
      membersOnly: false, photoVisibility: "public", photoPaths: cardBefore.photo_paths,
    });
    assert.deepEqual(Object.keys(pinned[0].card).sort(), [
      "id", "owner_user_id", "sex", "display_nickname", "age", "region", "height_cm", "job", "training_years",
      "ideal_type", "strengths_text", "photo_visibility", "photo_paths", "blur_paths", "blur_thumb_path",
      "total_3lift", "percent_all", "is_3lift_verified", "instagram_id", "expires_at", "created_at",
      "published_at", "members_only", "status",
    ].sort());
    assert.deepEqual(await fixed("female"), []);
    assert.deepEqual((await run("select to_jsonb(c) as card from dating_cards c")).rows, [{ card: cardBefore }]);
    assert.equal((await admin("published"))[0].card, null);
    await run(`insert into public.dating_cards select $1, $2, sex, display_nickname, age, region, height_cm, job,
      training_years, ideal_type, strengths_text, instagram_id, photo_visibility, members_only,
      $3, status, published_at, expires_at, created_at from public.dating_cards where id = $4`,
    [otherCardId, users.other, JSON.stringify([`cards/${users.other}/raw/different.webp`]), cardId]);
    const { application: duplicatePost } = await submit(users.other, "", true, undefined, otherCardId);
    await review(duplicatePost.id, "select");
    assert.equal((await review(duplicatePost.id, "publish", postUrl)).code, "POST_URL_USED");
    assert.equal((await admin("selected"))[0].status, "selected");
    await review(duplicatePost.id, "decline");

    // Record a race even if the member has made another application since
    // withdrawing. Never overwrite that application or show the revoked post.
    const revokedPost = "https://www.instagram.com/reel/D67890abc/";
    const { application: revoked } = await submit(users.other, "", true, undefined, otherCardId);
    await review(revoked.id, "select");
    assert.equal((await withdraw(revoked.id, users.other)).application.status, "withdrawn");
    const { application: replacement } = await submit(users.other, "", true, undefined, otherCardId);
    assert.equal(replacement.status, "pending");
    const { application: escaped } = await review(revoked.id, "publish", revokedPost);
    assert.equal(escaped.status, "removal_requested");
    assert.equal(escaped.manual_removal_only, true);
    assert.equal(escaped.post_url, revokedPost);
    assert.equal((await rpc("get_dating_instagram_spotlight_member", [users.other])).application.id, replacement.id);
    assert.deepEqual((await feed()).map(r => r.card_id), [cardId]);
    assert.equal((await review(revoked.id, "remove")).application.status, "removed");
    await withdraw(replacement.id, users.other);
    assert.equal((await review(replacement.id, "publish", revokedPost)).code, "STATUS_CHANGED");

    await run("begin");
    await run("update dating_instagram_spotlight_applications set published_at = now() - interval '48 hours' + interval '1 millisecond' where id = $1", [second.id]);
    assert.deepEqual((await feed()).map(r => r.card_id), [cardId]);
    await run("update dating_instagram_spotlight_applications set published_at = now() - interval '48 hours' where id = $1", [second.id]);
    assert.equal((await feed()).length, 0);
    await run("update dating_instagram_spotlight_applications set published_at = now() + interval '1 millisecond' where id = $1", [second.id]);
    assert.equal((await feed()).length, 0);
    await run("commit");
    await run("update dating_instagram_spotlight_applications set published_at = now() where id = $1", [second.id]);
    await run("update dating_cards set status = 'hidden'");
    assert.equal((await feed()).length, 0);
    assert.deepEqual(await fixed("male"), []);
    await run("update dating_cards set status = 'public'");
    assert.equal((await feed()).length, 1);
    assert.equal((await withdraw(second.id)).application.status, "removal_requested");
    assert.equal((await submit()).code, "APPLICATION_EXISTS");
    assert.equal((await feed()).length, 0);
    assert.deepEqual(await fixed("male"), []);
    assert.equal((await withdraw(second.id)).application.post_url, postUrl);
    assert.equal((await review(second.id, "remove")).application.post_url, null);

    const { application: third } = await submit();
    assert.equal((await submit()).application.id, third.id);
    await withdraw(third.id);
    assert.equal((await submit()).code, "SUBMISSION_LIMIT");
    await run("update dating_instagram_spotlight_applications set created_at = now() - interval '91 days', status = 'pending' where id = $1", [third.id]);
    assert.equal((await admin("pending")).length, 0);
    assert.equal((await review(third.id, "select")).code, "CARD_CHANGED");
    assert.equal(await rpc("purge_dating_instagram_spotlight", []), 1);
    const { application: fourth } = await submit();
    await review(fourth.id, "select");
    await review(fourth.id, "publish", postUrl);
    await run("delete from auth.users where id = $1", [users.owner]);
    assert.equal((await feed()).length, 0);
    assert.equal((await admin("published")).length, 0);
    assert.equal((await admin("removal_requested"))[0].card_id, null);
    assert.equal((await admin("removal_requested"))[0].status, "removal_requested");
    assert.ok((await admin("removal_requested"))[0].post_url);
    await rpc("purge_dating_instagram_spotlight", []);
    assert.equal((await admin("removal_requested"))[0].card_fingerprint, null);
    assert.equal((await review(fourth.id, "remove")).application.status, "removed");
  } finally {
    await db.close();
  }
});

function loadServer() {
  const exports = {};
  const js = ts.transpileModule(read("lib/instagram-spotlight-server.ts"),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  vm.runInNewContext(js, { exports, URL, TextDecoder, require: (name) => ({
    "@/lib/request-origin": { ensureAllowedMutationOrigin: () => null },
    "@/lib/images": { buildSignedImageUrlAllowRaw: (bucket, photo) => `/i/signed/${bucket}/${photo}` },
    "@/lib/region-city": { extractProvinceFromRegion: () => "서울" },
  }[name] ?? {}) });
  return exports;
}

test("server link normalization only accepts Instagram post and reel URLs", () => {
  const exports = loadServer();
  const normalize = exports.normalizeInstagramSpotlightPostUrl;
  assert.equal(normalize("https://instagram.com/reel/D1234-ab/?utm=example"), "https://www.instagram.com/reel/D1234-ab/");
  for (const value of ["https://instagram.com.evil.invalid/p/D12345", "http://instagram.com/p/D12345",
    "https://evil.invalid@instagram.com/p/D12345", "https://instagram.com:8443/p/D12345",
    "https://www.instagram.com/account", "https://www.instagram.com/p/D1234%2fabc/"]) assert.equal(normalize(value), null);
});

test("member preview uses own signed-photo path, and sends no detailed region, raw path, or fingerprint field", async () => {
  const app = loadServer();
  const own = `cards/${users.owner}/raw/demo01.webp`;
  const read = (photo_path) => app.readMemberSpotlight({ rpc: async () => ({ error: null, data: {
    card: { id: cardId, nickname: "회원", age: 27, region: "서울 마포구", fingerprint: "a".repeat(64), photo_path },
    application: null,
  } }) }, users.owner);
  const allowed = await read(own);
  assert.equal(allowed.card.photoUrl, "/i/signed/dating-card-photos/" + own);
  assert.equal(allowed.card.province, "서울");
  assert.equal(allowed.card.ageBand, "20대");
  assert.equal(allowed.card.region, undefined);
  assert.equal(allowed.card.fingerprint, undefined);
  assert.equal(allowed.card.revision, "a".repeat(64));
  assert.equal(allowed.card.photo_path, undefined);
  assert.equal((await read(`cards/${users.other}/raw/demo01.webp`)).card.photoUrl, null);
});

test("member mutation requires old preview revision, forwards it exactly, and maps stale preview safely", async () => {
  const { submitMemberSpotlight } = loadServer();
  const form = { cardId, reviewConsent: true, publishConsent: true, ownershipConfirmed: true, consentVersion: version };
  const db = { rpc: async (name, args) => {
    assert.equal(name, "submit_dating_instagram_spotlight");
    assert.equal(args.p_card_revision, "b".repeat(64));
    return { error: null, data: { code: "CARD_CHANGED" } };
  } };
  await assert.rejects(submitMemberSpotlight(db, users.owner, form), { status: 400 });
  await assert.rejects(submitMemberSpotlight(db, users.owner, { ...form, cardRevision: "b".repeat(64) }), {
    status: 409, code: "CARD_CHANGED",
  });
});

test("JSON body is bounded using both content length and streamed decoded bytes", async () => {
  const { readSpotlightMutation } = loadServer();
  const make = (body, headers = {}) => new Request("https://example.invalid/spotlight", {
    method: "POST", headers: { "Content-Type": "application/json", ...headers }, body,
  });
  assert.equal((await readSpotlightMutation(make('{"note":"한글"}'))).note, "한글");
  await assert.rejects(readSpotlightMutation(make("{}", { "content-length": "4097" })), { status: 413 });
  await assert.rejects(readSpotlightMutation(make(JSON.stringify({ note: "가".repeat(2000) }))), { status: 413 });
  await assert.rejects(readSpotlightMutation(make("{}", { "sec-fetch-site": "cross-site" })), { status: 403 });
});
