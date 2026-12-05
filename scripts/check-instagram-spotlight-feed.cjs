/* eslint-disable @typescript-eslint/no-require-imports -- Isolated checks for the compiled TS helper. */
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const ts = require("typescript");

const read = (file) => readFileSync(path.resolve(__dirname, "..", file), "utf8");
const compiled = ts.transpileModule(read("lib/instagram-spotlight-feed.ts"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;
const exported = {};
new Function("exports", compiled)(exported);
const { attachInstagramSpotlightPins, appendDistinctOpenCards, splitInstagramSpotlightRows,
  nextInstagramSpotlightExpiry, ordinaryOpenCardSnapshot, reconcileInstagramSpotlightPins } = exported;
const now = Date.parse("2026-12-05T04:00:00Z");
const hour = 3600000;
const stamp = (n) => new Date(n).toISOString();
const card = (id, expires = now + 72 * hour) => ({ id, expires_at: stamp(expires) });
const pin = (card_id, published = now - hour) => ({ card_id, published_at: stamp(published) });
const ids = (items) => items.map(({ id }) => id);

test("special pins are capped and render separately without rewriting the ordinary order", () => {
  const base = [card("a"), card("b"), card("c")];
  const result = attachInstagramSpotlightPins(base, [card("c"), card("x"), card("y"), card("z")], ["x", "c", "x", "y", "z"].map((id) => pin(id)), now);
  assert.deepEqual(ids(result), ["a", "b", "c", "x", "y"]);
  const display = splitInstagramSpotlightRows(result, now);
  assert.deepEqual(ids(display.pinned), ["c", "x", "y"]);
  assert.deepEqual(ids(display.regular), ["a", "b"]);
  assert.deepEqual(base, [card("a"), card("b"), card("c")]);
});

test("missing or filtered-out spotlights do not change the normal page", () => {
  const base = [card("a")];
  assert.equal(attachInstagramSpotlightPins(base, [card("x")], [pin("gone")], now), base);
  assert.equal(attachInstagramSpotlightPins(base, [], [], now), base);
  assert.equal(attachInstagramSpotlightPins(base, [card("x")], [pin("x", now + 1)], now), base);
});

test("a pin-only card moves into its ordinary pagination position if that page later loads", () => {
  const preview = attachInstagramSpotlightPins([card("a"), card("b")], [card("z")], [pin("z")], now);
  const next = appendDistinctOpenCards(preview, [card("c"), card("z"), card("z"), card("d")]);
  assert.deepEqual(ids(next), ["a", "b", "c", "z", "d"]);
  assert.deepEqual(ids(splitInstagramSpotlightRows(next, now).pinned), ["z"]);
  assert.deepEqual(ids(splitInstagramSpotlightRows(next, now + 48 * hour).regular), ["a", "b", "c", "z", "d"]);
});

test("48-hour placement never renews the original card or reorders ordinary fallback", () => {
  const original = [card("a"), card("b"), card("d", now + 2 * hour)];
  const feed = attachInstagramSpotlightPins(original, [card("b"), card("d", now + 2 * hour), card("z")], [pin("b"), pin("d"), pin("z")], now);
  assert.equal(nextInstagramSpotlightExpiry(feed, now), now + 2 * hour);
  assert.deepEqual(ids(splitInstagramSpotlightRows(feed, now + 2 * hour).pinned), ["b", "z"]);
  assert.deepEqual(ids(splitInstagramSpotlightRows(feed, now + 47 * hour).regular), ["a", "b"]);
  assert.deepEqual(splitInstagramSpotlightRows(feed, now + 47 * hour).pinned, []);
  assert.deepEqual(ordinaryOpenCardSnapshot(feed, now + 2 * hour), [card("a"), card("b")]);
});

test("a withdrawn or unverified pin reverts only checked placements, preserving the regular list", () => {
  const base = [card("a"), card("b"), card("c")], extra = card("z");
  const feed = attachInstagramSpotlightPins(base, [base[1], base[2], extra], [pin("b"), pin("c"), pin("z")], now);
  assert.equal(reconcileInstagramSpotlightPins(feed, ["b"], ["b"]), feed);
  const result = reconcileInstagramSpotlightPins(feed, ["b", "z"], []);
  assert.deepEqual(ids(result), ["a", "b", "c"]);
  assert.deepEqual(ids(splitInstagramSpotlightRows(result, now).pinned), ["c"]);
  assert.deepEqual(result[1], base[1]);
  assert.equal(result[0], base[0]);
});

test("open feed only rechecks visible member pins and closes them on unavailable status", async () => {
  const source = read("app/community/dating/cards/page.tsx");
  const ast = ts.createSourceFile("home.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let callback;
  const walk = (node) => {
    if (ts.isCallExpression(node) && node.expression.getText(ast) === "useEffect"
      && node.arguments[0].getText(ast).includes("checkActivePins")) callback = node.arguments[0].getText(ast);
    ts.forEachChild(node, walk);
  };
  walk(ast);
  assert.ok(callback);
  const code = ts.transpileModule(`(${callback});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const scheduled = new Map(), activity = new Map(), visibility = new Map(), calls = [];
  const ordinary = card("a"), original = [ordinary, card("b")];
  let current = attachInstagramSpotlightPins(original, [original[1], card("z")], [pin("b"), pin("z")], now);
  let nowMs = now;
  const ctx = {
    process: { env: { NEXT_PUBLIC_INSTAGRAM_SPOTLIGHT_ENABLED: "1" } },
    Date: { now: () => nowMs }, splitInstagramSpotlightRows, reconcileInstagramSpotlightPins, AbortController, URLSearchParams,
    openCardsScope: "member:current", openCardsScopeRef: { current: "member:current" }, initialCardsRequestRef: { current: 0 },
    activeSex: "female", activeSexRef: { current: "female" }, homeFeatureTab: "open_cards", homeFeatureTabRef: { current: "open_cards" },
    openCardsAudienceBlocked: false, activeOpenItems: current,
    window: { setInterval: (cb, ms) => { assert.equal(ms, 30_000); scheduled.set(1, cb); return 1; },
      clearInterval: (id) => scheduled.delete(id), setTimeout, clearTimeout,
      addEventListener: (name, cb) => activity.set(name, cb), removeEventListener: (name) => activity.delete(name) },
    document: { visibilityState: "hidden", addEventListener: (name, cb) => visibility.set(name, cb),
      removeEventListener: (name) => visibility.delete(name) },
    fetch: async (url, options) => { calls.push({ url, options }); return { ok: false }; },
    setFemales: (mutator) => { current = mutator(current); }, setMales: () => assert.fail("other sex should not update"),
  };
  const mount = vm.runInNewContext(code, ctx);
  const cleanup = mount();
  assert.equal(scheduled.size, 1);
  await scheduled.get(1)();
  assert.equal(calls.length, 0, "hidden pages make no request");
  ctx.document.visibilityState = "visible";
  await visibility.get("visibilitychange")();
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /spotlightStatus=1&sex=female/);
  assert.equal(calls[0].options.cache, "no-store");
  assert.deepEqual(current, original);
  await activity.get("focus")();
  assert.equal(calls.length, 1, "focus after a visibility read is throttled");
  cleanup();
  assert.equal(scheduled.size + activity.size + visibility.size, 0);
  ctx.activeOpenItems = current;
  nowMs += 30_000;
  assert.equal(mount(), undefined, "ordinary-only views install no timers or listeners");
  ctx.activeOpenItems = attachInstagramSpotlightPins(original, [original[1]], [pin("b")], now);
  ctx.openCardsScope = "guest";
  assert.equal(mount(), undefined, "guests do not revalidate");
});

test("only the authenticated first page can promote, and blocking/privacy still apply", () => {
  const route = read("app/api/dating/cards/public/route.ts");
  assert.match(route, /user\?\.id && limit > 0 && !cursorCreatedAt && !cursorId/);
  assert.match(route, /NEXT_PUBLIC_INSTAGRAM_SPOTLIGHT_ENABLED === "1"/);
  assert.ok(route.indexOf("const lastScannedRow =") < route.indexOf("pageRows = attachInstagramSpotlightPins"));
  assert.ok(route.indexOf("pageRows = await filterDatingCardsByContactBlocks") < route.indexOf("pageRows = attachInstagramSpotlightPins"));
  assert.ok(route.indexOf("if (bannedOwnerIds.size > 0)") < route.indexOf("pageRows = attachInstagramSpotlightPins"));
  assert.match(route, /rpc\("get_dating_instagram_spotlight_feed", \{ p_target_sex: sex \}\)/);
  assert.match(route, /isGuestPreview \? "blur"/);
});

test("cleanup is scheduled, token-gated, and does not call an external publisher", () => {
  const route = read("app/api/cron/dating-instagram-spotlight-cleanup/route.ts");
  assert.ok(route.indexOf("ensureCronAuthorized(request)") < route.indexOf(".rpc("));
  assert.match(route, /rpc\("purge_dating_instagram_spotlight"\)/);
  assert.doesNotMatch(route, /fetch\(/);
  assert.ok(JSON.parse(read("vercel.json")).crons.some((job) => job.path === "/api/cron/dating-instagram-spotlight-cleanup"));
});
