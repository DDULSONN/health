/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const morning = Date.parse("2026-12-17T07:00:00+09:00");
const hour = 3_600_000;
const day = 24 * hour;
const iso = time => new Date(time).toISOString();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ids = cards => cards.map(card => card.id);

// Run the actual TS service against a fixed clock and a read-only fixture.
const compiled = new Map();
function loader(now = morning, percentage, stubs = {}) {
  const modules = new Map();
  const env = { SUPABASE_SERVICE_ROLE_KEY: "offline-fixture", DATING_1ON1_DAILY_PERCENT: percentage };
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  return function load(name) {
    if (Object.hasOwn(stubs, name)) return stubs[name];
    if (!name.startsWith("@/")) return require(name);
    if (modules.has(name)) return modules.get(name).exports;
    if (!compiled.has(name)) {
      const contents = fs.readFileSync(path.join(__dirname, "..", name.slice(2) + ".ts"), "utf8");
      const { outputText } = ts.transpileModule(contents, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
      });
      compiled.set(name, new Function("require", "module", "exports", "Date", "process", outputText));
    }
    const mod = { exports: {} };
    modules.set(name, mod);
    compiled.get(name)(load, mod, mod.exports, Clock, { env });
    return mod.exports;
  };
}

const load = loader();
const { dailyRotationAt, isDailyRotationEnabled } = load("@/lib/dating-1on1-daily");

test("07:00 KST is inclusive, independent of local clock and calendar rollover", () => {
  for (const at of [morning, Date.parse("2027-01-01T07:00:00+09:00")]) {
    assert.equal(dailyRotationAt(at - 1), at - day);
    assert.equal(dailyRotationAt(at), at);
    assert.equal(dailyRotationAt(at + day - 1), at);
  }
});

test("stable 20% default cohort with a server-side kill switch", () => {
  const users = Array.from({ length: 1000 }, (_, i) => id(i));
  const selected = users.filter(user => isDailyRotationEnabled(user));
  assert.ok(selected.length >= 150 && selected.length <= 250);
  assert.deepEqual(selected, users.filter(user => isDailyRotationEnabled(user, "20")));
  assert.ok(selected.every(user => isDailyRotationEnabled(user, "40")));
  for (const percent of ["0", "", "-1", "101", "50%", "NaN", "1.5"]) {
    const enabled = loader(morning, percent)("@/lib/dating-1on1-daily").isDailyRotationEnabled;
    assert.ok(users.every(user => !enabled(user)));
  }
  assert.ok(users.every(user => isDailyRotationEnabled(user, "100")));
  assert.equal(isDailyRotationEnabled("", "100"), false);
});

function readOnly(tables, failedTable) {
  return { from(table) {
    let rows = [...(tables[table] ?? [])], single = false;
    function filter(fn) { rows = rows.filter(fn); return q; }
    const q = {
      select: () => q, order: () => q, or: () => q,
      eq: (k, v) => filter(row => row[k] === v),
      neq: (k, v) => filter(row => row[k] !== v),
      in: (k, values) => filter(row => values.includes(row[k])),
      gt: (k, v) => filter(row => row[k] > v),
      gte: (k, v) => filter(row => row[k] >= v),
      lt: (k, v) => filter(row => row[k] < v),
      lte: (k, v) => filter(row => row[k] <= v),
      range: (start, end) => filter((_, i) => i >= start && i <= end),
      limit: n => filter((_, i) => i < n),
      maybeSingle() { single = true; return q; },
      then(resolve, reject) {
        return Promise.resolve(table === failedTable ? { error: { code: "XX000" } } :
          { data: single ? rows[0] ?? null : rows, error: null, count: rows.length }).then(resolve, reject);
      },
    };
    return q;
  } };
}

function fixture(size = 20, pageAt = morning - 2 * hour) {
  const [source, ...cards] = Array.from({ length: size + 1 }, (_, n) => ({
    id: id(n + 1), user_id: id(201 + n), region: "서울 강남구", status: "approved",
    name: "테스트", sex: n ? "female" : "male", birth_year: n ? 1999 : 1997,
    phone: `+8210${String(n + 1).padStart(8, "0")}`, photo_paths: [id(201 + n) + "/photo.webp"],
    created_at: iso(morning - 60 * day), recommendation_refresh_used_at: n ? null : iso(pageAt),
  }));
  const user_id = source.user_id;
  const saved = {
    user_id, source_card_id: source.id, refreshed_at: iso(pageAt),
    source_profile_key: load("@/lib/dating-1on1-recommendation-page-store").recommendationSourceKey(source),
    main_candidate_ids: ids(cards.slice(0, 10)), extra_candidate_ids: ids(cards.slice(10, 13)),
  };
  const tables = {
    dating_1on1_cards: [source, ...cards],
    profiles: [source, ...cards].map(row => ({ user_id: row.user_id, phone_e164: row.phone, is_banned: false })),
    dating_1on1_recommendation_pages: [saved], dating_1on1_recommendation_page_history: [saved],
    dating_1on1_recommendation_refresh_events: [{ user_id, card_id: source.id, refreshed_at: iso(pageAt) }],
    dating_1on1_candidate_impressions: [], dating_1on1_single_candidate_swaps: [],
  };
  function view(card, at = morning - 1) {
    tables.dating_1on1_candidate_impressions.push({
      viewer_user_id: user_id, candidate_user_id: card.user_id, first_seen_at: iso(at),
    });
  }
  async function read(now = morning, percentage = "100", { plan = false, failedTable, preview = false } = {}) {
    const before = structuredClone(tables);
    const service = loader(now, percentage)("@/lib/dating-1on1-recommendation-service");
    const response = await service.loadOneOnOneRecommendations(readOnly(tables, failedTable), { id: user_id },
      plan ? { sourceCardId: source.id, at: iso(now) } : undefined, undefined, undefined,
      preview === "spotlight" ? "spotlight" : preview ? "home" : undefined);
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.deepEqual(tables, before);
    return plan ? body.plan : preview === "spotlight" ? body : preview ? body.items : body.items[0];
  }
  return { cards, source, tables, saved, view, read };
}

test("one actual view unlocks a local replacement at 07:00, with no page, quota or generation write", async () => {
  const { cards, saved, view, read } = fixture();
  view(cards[3]);
  const before = await read(morning - 1);
  const control = await read(morning, "0");
  const after = await read();
  assert.deepEqual(ids(before.recommendations), saved.main_candidate_ids);
  assert.deepEqual(ids(control.recommendations), saved.main_candidate_ids);
  const expected = [...saved.main_candidate_ids];
  expected[3] = cards[13].id;
  assert.deepEqual(ids(after.recommendations), expected);
  assert.deepEqual(ids(after.admin_recommendations), saved.extra_candidate_ids);
  for (const key of ["refresh_remaining", "refresh_used_count", "refresh_bonus_remaining", "next_refresh_at",
    "refresh_used_at", "single_refresh_generation"]) assert.equal(before[key], after[key], key);
  view(cards[13], morning);
  view(cards[4], morning + 1);
  assert.deepEqual(ids((await read(morning + hour)).recommendations), expected);
  assert.ok(!(await read(morning + day)).recommendations.some(c => c.id === cards[13].id));
});

test("receipt-only and post-cutoff occupants are not daily donors; normal age correction shares the cap", async () => {
  const { cards, tables, saved, read, view } = fixture();
  tables.dating_1on1_recommendation_page_history.push({ ...saved, refreshed_at: iso(morning - day) });
  view(cards[0], morning);
  assert.deepEqual(ids((await read()).recommendations), saved.main_candidate_ids);
  cards[9].birth_year = 1980;
  for (const c of cards.slice(1, 5)) view(c);
  const main = ids((await read()).recommendations);
  assert.equal(main.filter(cardId => !saved.main_candidate_ids.includes(cardId)).length, 3);
  assert.equal(main[0], cards[0].id);
  assert.ok(!main.includes(cards[9].id));
});

test("do not widen, worsen distance or replace with a repeat just to show a change", async () => {
  const { cards, read, saved, view } = fixture(18);
  view(cards[0]);
  cards[13].region = "서울 서초구";
  cards[14].region = "대전";
  cards[15].birth_year = 1980;
  cards[16].region = "unknown";
  view(cards[17]);
  assert.deepEqual(ids((await read()).recommendations), saved.main_candidate_ids);
});

test("fresh saved lists and uncertain evidence cannot trigger the pilot", async () => {
  const recent = fixture(16, morning - 29 * 60_000);
  recent.view(recent.cards[0]);
  assert.deepEqual(ids((await recent.read()).recommendations), recent.saved.main_candidate_ids);
  const { cards, view, read, saved } = fixture();
  view(cards[0]);
  for (const failedTable of ["dating_1on1_candidate_impressions", "dating_1on1_expansion_batches", "dating_1on1_single_candidate_swaps"]) {
    const group = await read(morning, "100", { failedTable });
    assert.deepEqual(ids(group.recommendations), saved.main_candidate_ids, failedTable);
  }
});

test("daily draw keeps manual swaps, hidden slots, expansion exclusions and photo checks", async () => {
  const { cards, tables, source, view, read } = fixture();
  const user_id = source.user_id;
  view(cards[0], morning - 3 * hour);
  const generation_key = (await read(morning - hour)).single_refresh_generation;
  assert.ok(generation_key);
  tables.dating_1on1_single_candidate_swaps.push({
    user_id, generation_key, source_card_id: source.id, from_candidate_card_id: cards[0].id,
    to_candidate_card_id: cards[13].id, to_candidate_user_id: cards[13].user_id, created_at: iso(morning - hour),
  });
  tables.dating_1on1_candidate_hides = [{ user_id, candidate_user_id: cards[2].user_id,
    candidate_card_id: cards[2].id, created_at: iso(morning - hour) }];
  tables.dating_1on1_expansion_batches = [{ user_id, day_key: "2026-12-16", candidate_ids: [cards[14].id] }];
  cards[16].photo_paths = [];
  for (const c of cards.slice(1, 3)) view(c);
  const after = await read();
  assert.deepEqual(ids(after.recommendations), ids([cards[13], cards[17], ...cards.slice(3, 10)]));
  view(cards[13], morning + hour);
  const nextMorning = await read(morning + day);
  assert.equal(nextMorning.recommendations[0].id, cards[13].id);
  // No repeat action is advertised for someone who has already been swapped in.
  assert.ok(!nextMorning.single_refresh_candidate_ids?.includes(cards[13].id));
  assert.equal(tables.dating_1on1_single_candidate_swaps[0].generation_key, generation_key);
});

test("favorites stay in favorites and active matches on either side stay out of both views", async () => {
  const { cards, read, view, source, tables } = fixture();
  tables.dating_1on1_candidate_favorites = [{ user_id: source.user_id, source_card_id: source.id,
    candidate_card_id: cards[1].id, created_at: iso(morning - hour) }];
  tables.dating_1on1_match_proposals = [[source, cards[13]], [cards[14], source]].map(([from, to], n) => ({
    id: id(700 + n), source_user_id: from.user_id, source_card_id: from.id,
    candidate_user_id: to.user_id, candidate_card_id: to.id, created_at: iso(morning - hour),
    state: n ? "source_selected" : "mutual_accepted",
  }));
  view(cards[0]);
  view(cards[1]);
  const after = await read();
  assert.deepEqual(ids(after.favorite_candidates), [cards[1].id]);
  const visible = [...after.recommendations, ...after.admin_recommendations, ...await read(morning, "100", { preview: true })];
  for (const n of [1, 13, 14]) assert.ok(!ids(visible).includes(cards[n].id));
});

test("a follow-up refresh does not charge for the only alternative already promoted", async () => {
  const { cards, read, view } = fixture(14);
  view(cards[0]);
  const group = await read();
  assert.equal(group.recommendations[0].id, cards[13].id);
  const plan = await read(morning, "100", { plan: true });
  assert.equal(plan.changed_candidate_count, 0);
  assert.ok(plan.monitor.before_user_ids.includes(cards[13].user_id));
});

test("evening arrivals can still enter via normal newcomer promotion", async () => {
  const { cards, read, view } = fixture();
  view(cards[0]);
  const atSeven = await read();
  cards[19].created_at = iso(morning + 11 * hour);
  const evening = await read(morning + 12 * hour);
  assert.equal(evening.recommendations[0].id, cards[19].id);
  assert.ok(ids(evening.recommendations).includes(atSeven.recommendations[0].id));
});

test("home only previews live main cards without issuing contact details or a view ticket", async () => {
  const { cards, tables, source, read, view } = fixture();
  view(cards[0]);
  tables.dating_user_blocks = [{ blocker_user_id: cards[1].user_id, blocked_user_id: source.user_id }];
  tables.profiles[3].is_banned = true;
  tables.dating_1on1_candidate_hides = [{ user_id: source.user_id, candidate_user_id: cards[3].user_id,
    candidate_card_id: cards[3].id, created_at: iso(morning - hour) }];
  const preview = await read(morning, "100", { preview: true });
  assert.equal(preview.length, 3);
  const deck = ids((await read()).recommendations);
  assert.deepEqual(ids(preview), deck.slice(0, 3));
  assert.ok(!ids(preview).some(value => ids(cards.slice(0, 4)).includes(value)));
  for (const item of preview) {
    assert.deepEqual(Object.keys(item).sort(), ["age", "area", "id", "photo", "registeredToday", "unseen"]);
    assert.match(item.photo, /^\/i\/signed\/dating-1on1-photos\//);
    assert.equal(item.unseen, true);
    assert.equal(item.registeredToday, false);
  }
  const withoutHistory = await read(morning, "100", { preview: true, failedTable: "dating_1on1_candidate_impressions" });
  assert.ok(withoutHistory.every(card => !card.unseen && !card.registeredToday));
});

test("spotlight is a private projection of the current deck, not an extra draw", async () => {
  const { tables, source, cards, view, read } = fixture();
  tables.profiles[0].last_meaningful_activity_at = iso(morning - 7 * day);
  source.workout_frequency = "3_4";
  for (const card of cards) card.workout_frequency = "3_4";
  tables.dating_user_blocks = [{ blocker_user_id: cards[1].user_id, blocked_user_id: source.user_id }];
  tables.profiles[3].is_banned = true;
  tables.dating_1on1_candidate_hides = [{ user_id: source.user_id, candidate_user_id: cards[3].user_id,
    candidate_card_id: cards[3].id, created_at: iso(morning - hour) }];
  view(cards[0]);
  const spotlight = () => read(morning, "100", { preview: "spotlight" });
  const projected = await spotlight();
  assert.equal(projected.returning, true);
  assert.ok(projected.items.length && projected.items.length <= 10);
  const main = new Set(ids((await read()).recommendations));
  assert.ok(projected.items.every(row => main.has(row.id)));
  assert.equal(new Set(ids(projected.items)).size, projected.items.length);
  assert.ok(!ids(projected.items).some(value => ids(cards.slice(1,4)).includes(value)));
  assert.equal(typeof projected.ticket, "string");
  for (const item of projected.items) {
    assert.equal(item.sourceId, source.id);
    assert.match(item.photos[0], /^\/i\/signed\/dating-1on1-photos\//);
    assert.equal(item.shared,"둘 다 주 3~4회 운동해요");
    if (item.id === cards[0].id) assert.equal(item.unseen, false);
    for (const field of ["phone","last_active_at","user_id","contact","admin_tags","photo_paths"]) assert.ok(!(field in item));
  }
  tables.profiles[0].last_meaningful_activity_at = iso(morning - 7 * day + 1);
  assert.equal((await spotlight()).returning, false);
  const unknown = await read(morning, "100", { preview: "spotlight", failedTable: "dating_1on1_candidate_impressions" });
  assert.equal(unknown.ticket, null);
  assert.ok(unknown.items.every(card => !card.unseen));
});

test("only today's unseen profiles are promoted from 19:00 until 21:00 KST", () => {
  const { selectHomePreview, previewArea } = load("@/lib/dating-1on1-home-preview");
  const { cards } = fixture(5);
  cards[3].created_at = cards[4].created_at = iso(morning);
  const deck = [cards[0], ...cards];
  const seen = new Set([cards[4].user_id]);
  const at = ms => ids(selectHomePreview(deck, seen, ms).map(it => it.card));
  assert.deepEqual(at(morning + 12 * hour - 1), ids(cards.slice(0, 3)));
  assert.deepEqual(at(morning + 12 * hour), ids([cards[3], cards[0], cards[1]]));
  assert.deepEqual(at(morning + 14 * hour), ids(cards.slice(0, 3)));
  assert.ok(selectHomePreview(deck, null, morning + 12 * hour).every(it => !it.unseen && !it.registeredToday));
  assert.equal(previewArea("서울 동작구(경기도 시흥 근무)"), "서울 동작구");
});

test("private home endpoint requires a matching, verified adult account and current profile", async t => {
  const { source, tables } = fixture();
  const member = { id: source.user_id, user_metadata: { dating_adult_confirmed_at: iso(morning - day) } };
  let user = member, failedTable, allowed = true;
  tables.profiles[0].phone_verified = true;
  const { GET } = loader(morning, "100", {
    "@/lib/supabase/request": { getRequestAuthContext: async () => ({ user }) },
    "@/lib/supabase/server": { createAdminClient: () => readOnly(tables, failedTable) },
    "@/lib/request-rate-limit": { extractClientIp: () => "127.0.0.1", checkRouteRateLimit: async () => ({ allowed }) },
  })("@/app/api/dating/1on1/recommendations/preview/route");
  async function check(status, length = 0, viewer = source.user_id) {
    const response = await GET(new Request("https://fixture.invalid/preview", { headers: { "X-Jimtul-Viewer": viewer } }));
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const body = await response.json();
    assert.deepEqual(Object.keys(body), ["items"]);
    assert.equal(body.items.length, length);
  }
  await check(200, 3);
  await check(409, 0, id(99));
  user = null;
  await check(401);
  user = { id: member.id };
  await check(403);
  user = { ...member, banned_until: iso(morning + day) };
  await check(403);
  user = member;
  allowed = false;
  await check(429);
  allowed = true;
  tables.profiles[0].phone_verified = false;
  await check(403);
  tables.profiles[0].phone_verified = true;
  tables.profiles[0].is_banned = true;
  await check(403);
  tables.profiles[0].is_banned = false;
  failedTable = "dating_1on1_candidate_hides";
  t.mock.method(console, "error", () => {});
  await check(500);
  failedTable = undefined;
  source.status = "rejected";
  await check(200);
});
