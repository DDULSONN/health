/* eslint-disable @typescript-eslint/no-require-imports -- Load the production TS modules offline. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");
const cache = new Map();
function load(name) {
  if (name === "@/lib/region-distance") return { getRegionDistanceMeta: (_, region) =>
    ({ distanceKm: region === "unknown" ? null : Number(region) }) };
  if (!name.startsWith("@/")) return require(name);
  if (cache.has(name)) return cache.get(name).exports;
  const mod = { exports: {} };
  cache.set(name, mod);
  const source = fs.readFileSync(path.resolve(__dirname, "..", name.slice(2) + ".ts"), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  new Function("require", "module", "exports", outputText)(load, mod, mod.exports);
  return mod.exports;
}
const { oneOnOneDisplayHints, sharedWorkoutLabel } = load("@/lib/dating-1on1-priority");
const midnight = Date.parse("2026-12-18T00:00:00+09:00");
const day = 86400000, nowMs = midnight + 10 * 3600000;
const iso = ms => new Date(ms).toISOString();
const card = (id, patch) => ({ id, user_id: "owner-" + id, sex: "female", age: 28, region: "12",
  created_at: iso(nowMs - 80 * day), ...patch });
const source = card("source", { sex: "male", age: 30, workout_frequency: "3_4" });
const hints = (deck, patch) => oneOnOneDisplayHints(source, deck, {
  handled: new Set(), swappedIn: new Set(), observations: [], nowMs, ...patch,
});
const view = (card, at) => ({ userId: card.user_id, at });

test("priority: two compatible activity slots and one new profile, without altering delivery or exposing the ranking inputs", () => {
  const deck = [
    card("old"), card("fresh", { created_at: iso(nowMs - day) }),
    card("far", { last_active_at: iso(nowMs), region: "155" }),
    card("incompatible", { age: 42, last_active_at: iso(nowMs) }),
    card("week", { last_active_at: iso(nowMs - 7 * day) }),
    card("future", { last_active_at: iso(nowMs + 1) }),
    card("day", { last_active_at: iso(nowMs - day) }),
  ];
  const before = structuredClone(deck);
  const ids = ["day", "week", "fresh"];
  assert.deepEqual(hints(deck), { priority_candidate_ids: ids, daily_candidate_ids: ids });
  assert.deepEqual(deck, before);
});

test("priority: prefer a recent responder in slot two, without revealing response activity", () => {
  const deck = [card("today", { last_active_at: iso(nowMs) }), card("active", { last_active_at: iso(nowMs) }),
    card("reply", { last_active_at: iso(nowMs - 6 * day) }), card("new", { created_at: iso(nowMs - day) })];
  const ids = ["today", "reply", "new"];
  assert.deepEqual(hints(deck, { recentResponders: new Set(["owner-reply"]) }), {
    priority_candidate_ids: ids, daily_candidate_ids: ids,
  });
});

test("priority: no hidden assumptions about equal workout, very distant or unknown regions", () => {
  for (const [frequency, expected] of [["1_2", "둘 다 주 1~2회 운동해요"], ["3_4", "둘 다 주 3~4회 운동해요"],
    ["5_plus", "둘 다 주 5회 이상 운동해요"], ["none"], [null], ["other"], [undefined]]) {
    const input = { workout_frequency: frequency };
    assert.equal(sharedWorkoutLabel(input, input), expected);
  }
  assert.equal(sharedWorkoutLabel(source, { workout_frequency: "1_2" }), undefined);
  const deck = [card("other"), card("same", { workout_frequency: "3_4" }),
    card("unknown", { region: "unknown", last_active_at: iso(nowMs) }),
    card("far", { region: "230", last_active_at: iso(nowMs) })];
  assert.deepEqual(hints(deck).priority_candidate_ids, ["same", "other", "unknown"]);
  assert.deepEqual(hints(deck.slice(2)).priority_candidate_ids, ["unknown", "far"]);
});

test("priority: real new arrivals keep their announced seat; active repeats do not displace comparable unseen people", () => {
  const deck = [card("arrival", { created_at: iso(nowMs - 1) }), card("seen", { last_active_at: iso(nowMs) }),
    card("unseen"), card("recent", { last_active_at: iso(nowMs - day) })];
  const result = hints(deck, { pageAt: midnight, observations: [view(deck[1], midnight - 1)] });
  assert.deepEqual(result.priority_candidate_ids, ["arrival", "recent", "unseen"]);
  assert.deepEqual(result.daily_candidate_ids, result.priority_candidate_ids);
});

test("daily: first three without previous views, no backfill on today's views; handle duplicate profiles, errors and rollover", () => {
  const deck = ["a", "b", "c", "d", "e", "f"].map(id => card(id));
  deck.splice(1, 0, card("revision", { user_id: deck[0].user_id }));
  const prior = [view(deck[0], midnight - 1)];
  const before = hints(deck, { observations: prior });
  assert.deepEqual(before.daily_candidate_ids, ["b", "c", "d"]);
  const observations = [...prior, view(deck[2], midnight), view(deck[3], nowMs)];
  const after = hints(deck, { observations });
  assert.deepEqual(after.priority_candidate_ids, before.priority_candidate_ids);
  assert.deepEqual(after.daily_candidate_ids, ["d"]);
  assert.deepEqual(hints(deck, { observations, nowMs: midnight + day }).daily_candidate_ids, ["d", "e", "f"]);
  assert.equal(hints(deck, { observations: null }).daily_candidate_ids, undefined);
  const allSeen = deck.map(row => view(row, nowMs));
  assert.deepEqual(hints(deck, { observations: allSeen }).daily_candidate_ids, []);
  assert.deepEqual(hints([], { observations: [] }).daily_candidate_ids, []);
});

test("priority: protect swaps and paid placements, avoid promoting handled users and never duplicate a fallback", () => {
  const deck = [card("swap"), card("paid", { priority_boost_expires_at: iso(nowMs + day) }),
    card("handled", { last_active_at: iso(nowMs) }), card("normal"),
    card("plus", { plus_expires_at: iso(nowMs + day) }), card("active", { last_active_at: iso(nowMs) })];
  const patch = { handled: new Set(["owner-handled"]), swappedIn: new Set(["swap"]) };
  assert.deepEqual(hints(deck, patch).priority_candidate_ids, ["swap", "paid", "normal"]);
  const daily = hints(deck, patch).daily_candidate_ids;
  assert.ok(!daily.includes("swap") && !daily.includes("handled"));
  const mixed = [card("fallback", { age: 42 }), card("available"), card("other", { age: 40 })];
  assert.deepEqual(hints(mixed).priority_candidate_ids, ["available", "fallback", "other"]);
});
