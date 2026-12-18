/* eslint-disable @typescript-eslint/no-require-imports */
// Only the route orchestration is exercised here. All data sources are offline.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const file = path.resolve(__dirname, "../app/api/dating/1on1/recommendations/preview/route.ts");
const { outputText } = ts.transpileModule(fs.readFileSync(file, "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
});
const viewer = "fixture";
const member = { id: viewer, user_metadata: { dating_adult_confirmed_at: "2026-01-01" } };
const approved = { phone_verified: true, is_banned: false };
const spotlight = { items: [{ id: "card" }], returning: true, ticket: "signed", privateField: "omit" };
const removed = "one_on_one_user_removed";
const archived = "one_on_one_user_deleted";

async function request(mode, options = {}) {
  const calls = [];
  const db = { from(table) {
    calls.push(table);
    const cards = table === "dating_1on1_cards";
    if (!cards) assert.equal(table, "profiles");
    const q = {
      select(fields) { assert.equal(fields, cards ? "status,admin_tags" : "phone_verified,is_banned"); return q; },
      eq(column, value) { assert.deepEqual([column, value], ["user_id", viewer]); return q; },
      not(...args) { assert.deepEqual(args, ["admin_tags", "cs", "{one_on_one_user_removed}"]); return q; },
      order(column, order) { assert.ok(["created_at", "id"].includes(column)); assert.equal(order.ascending, false); return q; },
      limit(n) {
        return { data: (options.cards ?? []).filter(row => !row.admin_tags?.includes(removed)).slice(0, n), error: options.error };
      },
      maybeSingle() { return { data: options.profile ?? approved }; },
    };
    return q;
  } };
  const dependencies = {
    "@/lib/dating-1on1": { DATING_ONE_ON_ONE_ACTIVE_STATUSES: ["approved", "submitted", "reviewing"] },
    "@/lib/supabase/request": { getRequestAuthContext: async () => ({ user: options.guest ? null : options.user ?? member }) },
    "@/lib/supabase/server": { createAdminClient: () => db },
    "@/lib/request-rate-limit": { extractClientIp: () => "127.0.0.1", checkRouteRateLimit: async () => ({ allowed: !options.limited }) },
    "@/lib/dating-open-card-one-on-one-entry": { canShowOpenCardOneOnOneEntryAccount: () => !options.excluded },
    "@/lib/dating-1on1-recommendation-service": { loadOneOnOneRecommendations: async (client, user, ...args) => {
      assert.equal(client, db); assert.equal(user.id, viewer);
      assert.deepEqual(args.slice(0, 3), [undefined, undefined, undefined]);
      calls.push(args[3]);
      return Response.json(options.payload ?? spotlight, { status: options.responseStatus ?? 200 });
    } },
    "@/lib/dating-1on1-participation-server": { hasSentOneOnOneRequest: async (client, user) => {
      assert.equal(client, db); assert.equal(user, viewer);
      calls.push("participation");
      if (options.historyFailure) throw Error("not available");
      return options.sent ?? false;
    } },
  };
  const api = {};
  new Function("require", "exports", outputText)(name => dependencies[name] ?? require(name), api);
  const response = await api.GET(new Request("https://fixture.invalid/preview" + mode, {
    headers: { "X-Jimtul-Viewer": options.viewer ?? viewer },
  }));
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.match(response.headers.get("vary"), /X-Jimtul-Viewer/);
  return { status: response.status, body: await response.json(), calls };
}

test("legacy preview keeps its existing shape without participation or status reads", async () => {
  const payload = { items: [{ id: "small" }] };
  assert.deepEqual(await request("", { payload }), { status: 200, body: payload, calls: ["profiles", "home"] });
});

for (const mode of ["?spotlight=1", "?spotlight=status"]) {
  test(mode + ": all authorization and rate checks run before any 1:1 read", async () => {
    for (const [status, options] of [
      [401, { guest: true }], [409, { viewer: "other" }], [403, { excluded: true }], [403, { user: { id: viewer } }],
      [429, { limited: true }], [403, { profile: { ...approved, is_banned: true } }],
      [403, { profile: { ...approved, phone_verified: false } }],
    ]) {
      const result = await request(mode, options);
      assert.deepEqual(result, { status, body: { items: [] }, calls: options.profile ? ["profiles"] : [] });
    }
  });
}

test("status uses latest non-removed profile, active first; no recommendations, history or review data", async () => {
  const held = { status: "rejected", admin_tags: ["private tag"] };
  const down = { status: "rejected", admin_tags: [archived] };
  const gone = { status: "rejected", admin_tags: [removed] };
  for (const [profileState, cards] of [
    ["missing", [gone]], ["held", [gone, held, down]], ["archived", [down, held]],
    ...["approved", "submitted", "reviewing"].map(status => ["active", [held, { status, admin_tags: [] }]]),
  ]) {
    assert.deepEqual(await request("?spotlight=status", { cards }),
      { status: 200, body: { items: [], profileState }, calls: ["profiles", "dating_1on1_cards"] });
  }
  for (const options of [{ error: true }, { cards: [{ status: "unknown" }] }, { cards: Array(21).fill(held) }]) {
    assert.deepEqual(await request("?spotlight=status", options),
      { status: 503, body: { items: [] }, calls: ["profiles", "dating_1on1_cards"] });
  }
});

test("spotlight keeps the scoped ticket and optional first-send marker; no fallback to full data", async () => {
  for (const hasSentRequest of [true, false, null]) {
    const result = await request("?spotlight=1", { sent: hasSentRequest, historyFailure: hasSentRequest === null });
    assert.deepEqual(result, { status: 200, calls: ["profiles", "spotlight", "participation"],
      body: { items: spotlight.items, returning: true, ticket: "signed", hasSentRequest } });
  }
  for (const [status, options] of [[503, { payload: {} }], [403, { responseStatus: 403 }]]) {
    assert.deepEqual(await request("?spotlight=1", options),
      { status, body: { items: [] }, calls: ["profiles", "spotlight", "participation"] });
  }
});
