/* eslint-disable @typescript-eslint/no-require-imports */
// Local production-selector tests. No profile lookup, network or DB writes.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const root = path.resolve(__dirname, "..");
const modules = new Map();
const load = name => {
  if (!name.startsWith("@/")) return require(name);
  if (modules.has(name)) return modules.get(name).exports;
  const module = { exports: {} };
  modules.set(name, module);
  const source = fs.readFileSync(path.join(root, name.slice(2) + ".ts"), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true,
  } }).outputText;
  new Function("require", "module", "exports", js)(load, module, module.exports);
  return module.exports;
};
const { selectExpansionCandidates, selectWinterExpansionCandidates } = load("@/lib/dating-1on1-expansion");
const day = "2026-11-30";
const now = Date.parse(day + "T19:00:00+09:00");
const recent = new Date(now - 3600000).toISOString();
const inactive = "2025-01-01T00:00:00Z";
const member = (id, overrides = {}) => ({ id, user_id: "member-" + id, sex: "female", age: 29,
  region: "서울 강남구", created_at: recent, ...overrides });
const source = member("source", { sex: "male", age: 30 });
const pick = (pool, exclude = [], snapshot = undefined, fallback = true) =>
  selectExpansionCandidates(source, pool, new Set(exclude), day, now, snapshot,
    { allowScarcityFallback: fallback }).map(card => card.id);

test("ordinary widening never replaces a full strict page", () => {
  const pool = [
    member("same-district-inactive", { created_at: inactive }),
    member("different-age", { age: 33 }),
    member("far", { region: "부산 해운대구" }),
    member("strict-a"), member("strict-b", { region: "서울 서초구" }),
    member("strict-c", { region: "경기 성남시" }),
  ];
  assert.deepEqual(pick(pool), pick(pool, [], undefined, false));
  assert.deepEqual(new Set(pick(pool)), new Set(["strict-a", "strict-b", "strict-c"]));
});

test("thin ordinary pool keeps strict picks and fills gaps by age and distance", () => {
  const pool = [
    member("far", { region: "부산 해운대구" }),
    member("unknown-region", { region: "알수없음" }),
    member("near-adjacent-age", { age: 33 }),
    member("near-inactive", { created_at: inactive }),
    member("strict", { region: "경기 성남시" }),
  ];
  assert.deepEqual(pick(pool), ["strict", "near-inactive", "near-adjacent-age"]);
  assert.deepEqual(pick(pool, ["strict","near-inactive","near-adjacent-age"]), ["far","unknown-region"]);
});

test("widening does not re-add explicitly excluded IDs or invalid adult identities", () => {
  const pool = [
    source, member("own-revision", { user_id: source.user_id }),
    member("same-sex", { sex: "male" }), member("underage", { age: 18 }),
    member("invalid-age", { age: null }), member("future", { created_at: "2099-01-01T00:00:00Z" }),
    member("handled", { last_handled_at: recent }), member("hidden"),
    member("delivered", { region: "부산 해운대구", age: 34 }),
  ];
  assert.deepEqual(pick(pool, ["hidden","delivered"]), []);
});

test("ordinary pages yield at most one profile per account across strict and widened choices", () => {
  const strict = member("strict");
  const alias = member("alias", { user_id: strict.user_id, created_at: inactive });
  const other = member("other", { created_at: inactive, region: "경기 성남시" });
  assert.deepEqual(pick([alias,other,strict]), ["strict","other"]);
  assert.deepEqual(pick([alias,other,strict], [], [strict.id,alias.id,other.id]), ["strict","other"]);
});

test("widened daily receipt keeps its order and never refills after an exclusion", () => {
  const pool = [member("new"), member("two", { created_at: inactive }),
    member("three", { region: "부산 해운대구" })];
  assert.deepEqual(pick(pool, [], ["three","two"]), ["three","two"]);
  assert.deepEqual(pick(pool, ["three"], ["three","two","missing"]), ["two"]);
  assert.deepEqual(pick(pool, [], []), []);
});

test("winter still shows only strict nearby unseen eligible candidates", () => {
  const pool = [
    member("near"), member("inactive", { created_at: inactive }), member("age", { age: 33 }),
    member("adjacent", { region: "경기 성남시" }), member("far", { region: "부산 해운대구" }),
    member("already-seen"),
  ];
  assert.deepEqual(selectWinterExpansionCandidates(source, pool, new Set(), new Set(["member-already-seen"]), now).map(c=>c.id), ["near"]);
});
