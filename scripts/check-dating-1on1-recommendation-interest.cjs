/* eslint-disable @typescript-eslint/no-require-imports -- run the production modules offline */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");

const now = Date.parse("2026-12-19T13:30:00+09:00");
const day = 86400000;
const iso = t => new Date(t).toISOString();
const viewers = "dating_1on1_candidate_impressions";
const requests = "dating_1on1_match_proposals";
const overrides = {
  "@/lib/region-distance": { getRegionDistanceMeta: (_, region) => ({ distanceKm: Number(region) }) },
  "next/server": { NextResponse: Response },
};
function load(name) {
  if (name in overrides) return overrides[name];
  if (!name.startsWith("@/")) return require(name);
  const source = fs.readFileSync(path.join(__dirname, "..", name.slice(2) + ".ts"), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const mod = { exports: {} };
  new Function("require", "module", "exports", outputText)(load, mod, mod.exports);
  return mod.exports;
}
const { readDeckInterest } = load("@/lib/dating-1on1-recommendation-interest");
const { oneOnOneDisplayHints } = load("@/lib/dating-1on1-priority");
const card = (id, patch) => ({ id, user_id: "u-" + id, age: 30, sex: "female", region: "10",
  created_at: iso(now - 80 * day), ...patch });
const hint = (deck, context) => oneOnOneDisplayHints(card("s", { sex: "male" }), deck, {
  nowMs: now, observations: [], handled: new Set(), swappedIn: new Set(), ...context,
});

function fixture(tables) {
  return { from(table) {
    let rows = tables[table];
    const field = table === viewers ? "viewer_user_id" : "candidate_user_id";
    return {
      select(value) { assert.equal(value, field); return this; },
      in(key, values) { rows = rows.filter(row => values.includes(row[key])); return this; },
      gte(key, at) { rows = rows.filter(row => row[key] >= at); return this; },
      lte(key, at) { rows = rows.filter(row => row[key] <= at); return this; },
      limit(n) { rows = rows.slice(0, n); return this; },
      abortSignal() { return { data: rows.map(row => ({ [field]: row[field] })) }; },
    };
  } };
}

test("real view within 7 days; request volume is a tie-break only; no private signal in hints", async () => {
  const records = (id, daysAgo) => ({ viewer_user_id: "u-" + id, first_seen_at: iso(now - daysAgo * day) });
  const tables = {
    [viewers]: [records("a", 7.01), records("b", -1), records("c", 7), records("d", 1), records("outside", 1)],
    [requests]: Array(5).fill({ candidate_user_id: "u-c", source_selected_at: iso(now - day) }),
  };
  const deck = [card("a", { last_active_at: iso(now) }), card("b", { created_at: iso(now - day) }),
    card("c"), card("d"), card("e")];
  const snapshot = structuredClone(deck);
  const signals = await readDeckInterest(fixture(tables), deck.map(c => c.user_id), now);
  assert.deepEqual([...signals.recentViewers], ["u-c", "u-d"]);
  assert.deepEqual([...signals.busyInboxes], ["u-c"]);
  const ids = ["d", "c", "b"];
  assert.deepEqual(hint(deck, signals), { priority_candidate_ids: ids, daily_candidate_ids: ids });
  assert.deepEqual(deck, snapshot);
  assert.deepEqual(hint(deck, { ...signals, observations: [{ userId: "u-d", at: now - day }] })
    .priority_candidate_ids, ["c", "a", "b"]);
});

test("no crossing swaps, age/distance boundaries, paid placements, or removing inactive candidates", () => {
  const deck = [card("swap"), card("paid", { priority_boost_expires_at: iso(now + day) }),
    card("close"), card("distant", { region: "140" }), card("older", { age: 43 })];
  const ctx = { recentViewers: new Set(["u-distant", "u-older"]), swappedIn: new Set(["swap"]) };
  assert.deepEqual(hint(deck, ctx).priority_candidate_ids, ["swap", "paid", "close"]);
  assert.deepEqual(hint(deck.slice(2), {}).priority_candidate_ids, ["close", "distant", "older"]);
});

test("a busy viewer cannot crowd out quieter viewers; read failures disable only the signal", async () => {
  const seen = id => ({ viewer_user_id: id, first_seen_at: iso(now) });
  const signals = await readDeckInterest(fixture({ [viewers]: [...Array(650).fill(seen("a")), seen("b")] }),
    ["a", "b", "c"], now);
  assert.deepEqual([...signals.recentViewers], ["a", "b"]);
  assert.equal(signals.busyInboxes, undefined);
  const hints = await readDeckInterest(fixture({}), ["a"], now);
  assert.equal(hints.recentViewers, undefined);
  assert.equal(hints.busyInboxes, undefined);
});

const source = "abba2222-abcd-4bfe-8687-aabbccddeeff";
const mockPlan = { source_card_id: source, changed_candidate_count: 5, rotated_candidate_count: 8,
  refresh_remaining: 1, visible_changes: { fresh: 2, rotated: 3 }, main_candidate_ids: ["private"],
  source_profile_key: "private", monitor: { after_user_ids: ["private"] } };
async function preview(payload, options = {}) {
  const calls = [];
  const db = Object.freeze({});
  Object.assign(overrides, {
    "@/lib/request-origin": { ensureAllowedMutationOrigin: () => null },
    "@/lib/supabase/request": { getRequestAuthContext: () => ({ user: options.guest ? null : { id: "viewer" } }) },
    "@/lib/supabase/server": { createAdminClient: () => db },
    "@/lib/request-rate-limit": { checkRouteRateLimit: () => ({ allowed: !options.limit }), extractClientIp: () => "" },
    "@/lib/dating-1on1-recommendation-service": { loadOneOnOneRecommendations: (client, user, args) => {
      calls.push({ client, user, args });
      return Response.json({ plan: { ...mockPlan, ...options.plan } }, { status: options.status ?? 200 });
    } },
  });
  const { POST } = load("@/app/api/dating/1on1/recommendations/refresh/preview/route");
  const response = await POST(new Request("https://example.test/refresh/preview", {
    method: "POST", body: JSON.stringify(payload),
  }));
  assert.match(response.headers.get("Cache-Control"), /private, no-store/);
  return { calls, status: response.status, body: await response.json() };
}

test("preview returns planner counts only; ignores client seed, ids, quotas and other server inputs", async () => {
  const result = await preview({ source_card_id: source, at: "manual", refresh_remaining: 1, user_id: "other",
    changed_candidate_count: 300, partialRepair: true });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { source_card_id: source, fresh_count: 5, rotated_count: 8 });
  assert.equal(result.calls.length, 1);
  const [{ user, args }] = result.calls;
  assert.deepEqual(user, { id: "viewer" });
  assert.deepEqual(args, { sourceCardId: source, previewOnly: true, at: args.at });
  assert.ok(Number.isFinite(Date.parse(args.at)));
});

test("uses the visible age range; avoid a repeat promise when new people exist only outside the filter", async () => {
  const input = { source_card_id: source, age_range: { min: 31, max: 33 } };
  const result = await preview(input);
  assert.deepEqual(result.calls[0].args.ageRange, input.age_range);
  assert.deepEqual(result.body, { source_card_id: source, fresh_count: 2, rotated_count: 3 });
  const changes = { visible_changes: { fresh: 0, rotated: 3 } };
  assert.equal((await preview(input, { plan: changes })).body.rotated_count, 0);
  assert.equal((await preview(input, { plan: { ...changes, changed_candidate_count: 0 } })).body.rotated_count, 3);
});

test("auth, input, limits and incomplete history fail closed instead of falsely returning zero", async () => {
  for (const [payload, options, status] of [
    [{}, {}, 400], [{ age_range: { min: 17, max: null } }, {}, 400],
    [{}, { guest: true }, 401], [{}, { limit: true }, 429],
    [{}, { status: 503 }, 503], [{}, { plan: { refresh_remaining: 0 } }, 409],
    [{}, { plan: { source_card_id: "other" } }, 409], [{}, { plan: { rotated_candidate_count: -1 } }, 503],
  ]) {
    const checked = await preview(options.limit || options.guest || options.status || options.plan || payload.age_range
      ? { source_card_id: source, ...payload } : payload, options);
    assert.equal(checked.status, status);
    assert.deepEqual(checked.body, {});
    if ([400, 401, 429].includes(status)) assert.equal(checked.calls.length, 0);
  }
});
