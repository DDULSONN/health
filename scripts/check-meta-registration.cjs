// Exercise the compiled signup handlers with synthetic accounts, an isolated clock
// and an in-memory, one-use RPC double. No process credentials or network.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");
const { NextRequest, NextResponse } = require("next/server");

const root = path.resolve(__dirname, "..");
const host = "https://helchang.com";
const mailPath = host + "/api/signup/email-marketing";
const claimPath = host + "/api/signup/meta-registration";
const readyHeader = "X-Gym-Meta-Ready";
const choice = { "X-Gym-Meta-Registration": "meta-registration-v1" };
const internal = { "X-Gym-Signup-Measurement": "signup-v1" };
const cookieName = "__Host-gym-meta-v1";
const email = "synthetic@example.invalid";
const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const scripts = new Map();

function fixture() {
  const key = () => crypto.randomBytes(32).toString("hex");
  const env = { NODE_ENV: "production", VERCEL_ENV: "production", EMAIL_UNSUBSCRIBE_SECRET: key(),
    SUPABASE_SERVICE_ROLE_KEY: key() };
  const spent = new Set();
  const s = { env, now: Date.now(), authMode: "cookie", user: null, calls: [], saved: [], jobs: [] };
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [s.now])); }
    static now() { return s.now; }
  }
  const admin = {
    from: () => ({ upsert: async row => {
      if (s.failMail) return { error: { code: "synthetic" } };
      s.saved.push(row.consented);
      return { error: null };
    } }),
    rpc: async (name, args) => {
      s.calls.push({ name, args });
      if (s.reply) return s.reply();
      if (spent.has(args.receipt)) return { data: false, error: null };
      spent.add(args.receipt);
      return { data: true, error: null };
    },
  };
  const modules = new Map([
    ["node:crypto", crypto],
    ["next/server", { NextRequest, NextResponse, after: fn => s.jobs.push(fn) }],
    ["@/lib/supabase/server", { createAdminClient: () => admin }],
    ["@/lib/supabase/request", { getRequestAuthContext: async () => {
      if (s.failSession) throw Error("synthetic session failure");
      return { user: s.user, authMode: s.authMode };
    } }],
  ]);
  function compile(file) {
    if (!scripts.has(file)) {
      const src = fs.readFileSync(path.join(root, file), "utf8");
      const { outputText } = ts.transpileModule(src, { compilerOptions: {
        target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
      } });
      scripts.set(file, new vm.Script(outputText, { filename: file }));
    }
    const exports = {};
    scripts.get(file).runInNewContext({
      exports, process: { env }, Date: Clock, Buffer, URL, Request, Response, Headers,
      AbortSignal, AbortController, crypto: crypto.webcrypto, setTimeout, clearTimeout,
      console: { info() {}, warn() {}, error() {} },
      require(id) {
        if (!modules.has(id)) throw Error("Unexpected import " + id);
        return modules.get(id);
      },
    });
    return exports;
  }
  for (const lib of ["request-origin", "signup-email-consent", "signup-email-consent-server",
      "signup-measurement", "signup-measurement-server", "meta-registration-server"]) {
    modules.set("@/lib/" + lib, compile("lib/" + lib + ".ts"));
  }
  const meta = modules.get("@/lib/meta-registration-server");
  s.breakOptional = () => {
    for (const k of Object.keys(meta)) if (typeof meta[k] === "function")
      meta[k] = () => { throw Error("synthetic optional failure"); };
  };
  const mail = compile("app/api/signup/email-marketing/route.ts").POST;
  const claim = compile("app/api/signup/meta-registration/route.ts").POST;
  function post(url, headers, body) {
    const h = new Headers({ host: new URL(url).host, origin: host, "sec-fetch-site": "same-origin" });
    for (const [name, value] of Object.entries(headers)) {
      if (value === null) h.delete(name);
      else h.set(name, value);
    }
    return new NextRequest(url, { method: "POST", headers: h, body });
  }
  async function marketing(body, headers) {
    const res = await mail(post(mailPath, { "content-type": "application/json", ...headers }, JSON.stringify(body)));
    const set = (res.headers.get("set-cookie") || "").split(/,\s*(?=[^;,\s]+=)/);
    const raw = set.find(v => v.startsWith(cookieName + "=")) || "";
    const jar = set.map(v => v.split(";")[0]).join("; ");
    const cookie = raw.split(";")[0];
    return { res, raw, jar, cookie, ready: res.headers.get(readyHeader), json: await res.json() };
  }
  s.prepare = async (headers = choice, provider = "email", consented = false) => {
    const r = await marketing({ action: "prepare", provider, consented, email: provider === "email" ? email : "" }, headers);
    assert.equal(r.res.status, 200);
    assert.equal(r.json.ok, true);
    assert.equal(typeof r.json.token, "string");
    assert.equal(r.ready, null);
    const issued = s.now;
    s.now += 1000;
    const at = new Clock().toISOString();
    s.user = { id: crypto.randomUUID(), email, app_metadata: { provider }, user_metadata: {},
      created_at: at, email_confirmed_at: at };
    return { ...r, token: r.json.token, issued };
  };
  s.record = (a, headers = {}) => marketing({ action: "record", token: a.token }, { cookie: a.cookie, ...headers });
  s.claim = (cookie, { headers, url, body } = {}) => claim(post(url || claimPath, {
    cookie, [readyHeader]: "1", ...headers,
  }, body));
  return s;
}

function secure(a) {
  assert.ok(a.cookie.startsWith(cookieName + "=") && a.cookie.length > cookieName.length + 1);
  assert.match(a.raw, /;\s*HttpOnly\b/i);
  assert.match(a.raw, /;\s*Secure\b/i);
  assert.match(a.raw, /;\s*Path=\/(?:;|$)/i);
  assert.doesNotMatch(a.raw, /;\s*Domain=|@/i);
}

async function eligible(s, headers = choice, provider = "email", consented = false) {
  const a = await s.prepare(headers, provider, consented);
  secure(a);
  assert.match(a.raw, /Max-Age=86400\b/i);
  assert.ok(!a.cookie.includes(a.token));
  const b = await s.record(a, { cookie: a.jar });
  assert.equal(b.res.status, 200);
  assert.deepEqual(b.json, { ok: true });
  assert.deepEqual(s.saved, [consented]);
  assert.equal(b.ready, "1");
  secure(b);
  assert.match(b.raw, /Max-Age=120\b/i);
  assert.notEqual(b.cookie, a.cookie);
  assert.ok(!b.cookie.includes(a.token));
  assert.equal(s.calls.length, 0);
  return { a, b };
}

async function rejected(res, reason) {
  assert.ok(res.status === 204 || (res.status >= 400 && res.status < 500), reason + " returned " + res.status);
  assert.doesNotMatch(await res.text(), /eventId/i, reason);
}

async function success(res, s, a) {
  assert.equal(res.status, 200);
  assert.match(res.headers.get("cache-control"), /no-store/);
  assert.match(res.headers.get("set-cookie"), /__Host-gym-meta-v1=;.*Max-Age=0/i);
  const body = await res.json();
  assert.deepEqual(Object.keys(body), ["eventId"]);
  assert.match(body.eventId, uuid);
  assert.notEqual(body.eventId, s.user.id);
  const { name, args } = s.calls[0];
  assert.equal(name, "gym_meta_registration_claim_v1");
  assert.deepEqual(Object.keys(args).sort(), ["issued_ms", "member", "receipt"]);
  assert.equal(args.member, s.user.id);
  assert.equal(args.issued_ms, a.issued);
  assert.match(args.receipt, uuid);
  assert.notEqual(body.eventId, args.receipt);
}

for (const provider of ["email", "google", "apple"]) {
  test(provider + " registration requires its own opt-in, independent of email and internal counts", async () => {
    for (const consented of [false, true]) for (const measure of [false, true]) {
      const s = fixture();
      const { a, b } = await eligible(s, { ...choice, ...(measure ? internal : {}) }, provider, consented);
      assert.equal(s.jobs.length, Number(measure));
      await success(await s.claim(b.cookie), s, a);
      assert.equal(s.calls.length, 1);
      const off = fixture();
      const none = await off.prepare(measure ? internal : {}, provider, consented);
      assert.equal(none.cookie, "");
      const unchanged = await off.record(none, { cookie: none.jar });
      assert.equal(unchanged.ready, null);
      assert.equal(off.jobs.length, Number(measure));
      assert.deepEqual(off.saved, [consented]);
      assert.equal(off.calls.length, 0);
    }
  });
}

test("browsers without fetch metadata still require a matching Origin on all three requests", async () => {
  const s = fixture();
  const browser = { "sec-fetch-site": null };
  const noOrigin = { ...browser, origin: null };
  assert.equal((await s.prepare({ ...choice, ...noOrigin })).cookie, "");
  const a = await s.prepare({ ...choice, ...browser });
  secure(a);
  assert.equal((await s.record(a, noOrigin)).ready, null);
  const b = await s.record(a, browser);
  assert.equal(b.ready, "1");
  await rejected(await s.claim(b.cookie, { headers: noOrigin }), "missing origin and metadata");
  assert.equal(s.calls.length, 0);
  await success(await s.claim(b.cookie, { headers: browser }), s, a);
});

test("concurrent claims and later replay share a one-use receipt", async () => {
  const s = fixture();
  const { a, b } = await eligible(s);
  const pair = await Promise.all([s.claim(b.cookie), s.claim(b.cookie)]);
  assert.deepEqual(pair.map(r => r.status === 200).sort(), [false, true]);
  await success(pair.find(r => r.status === 200), s, a);
  await rejected(pair.find(r => r.status !== 200), "duplicate");
  await rejected(await s.claim(b.cookie), "replay");
  assert.equal(new Set(s.calls.map(c => c.args.receipt)).size, 1);
});

test("an unchecked retry clears the old offer and another valid token cannot reuse it", async () => {
  const s = fixture();
  const first = await s.prepare();
  const second = await s.prepare({ cookie: first.cookie });
  assert.match(second.raw, /Max-Age=0\b/);
  assert.equal((await s.record(second, { cookie: first.cookie })).ready, null);
  assert.equal(s.calls.length, 0);
});

function flipTag(value) {
  return value.slice(0, -1) + (value.endsWith("0") ? "1" : "0");
}

test("invalid, stale or mismatched signup attempts cannot become ready", async () => {
  for (const [reason, change] of Object.entries({
    existing: (s, a) => { s.user.created_at = new Date(a.issued - 60000).toISOString(); },
    unverified: s => { s.user.email_confirmed_at = null; },
    anonymous: s => { s.user.is_anonymous = true; },
    expired: s => { s.now += 25 * 3600000; },
    otherProvider: s => { s.user.app_metadata.provider = "apple"; },
    otherEmail: s => { s.user.email = "different@example.invalid"; },
    missing: (_, a) => { a.cookie = ""; },
    damaged: (_, a) => { a.cookie += "x"; },
    wrongTag: (_, a) => { a.cookie = flipTag(a.cookie); },
    duplicate: (_, a) => { a.cookie += "; " + a.cookie; },
    badToken: (_, a) => { a.token += "x"; },
    bearer: s => { s.authMode = "bearer"; },
  })) {
    const s = fixture(), a = await s.prepare();
    change(s, a);
    const b = await s.record(a);
    assert.equal(b.ready, null, reason);
    assert.equal(s.calls.length, 0, reason);
  }
});

test("a claim requires the ready cookie, same signed-in member and exact origin", async () => {
  const s = fixture(), { a, b } = await eligible(s);
  const original = s.user;
  for (const [reason, opts] of Object.entries({
    unchecked: { cookie: "" }, pending: { cookie: a.cookie }, malformed: { cookie: b.cookie + "x" },
    wrongTag: { cookie: flipTag(b.cookie) }, anonymous: { user: { ...original, is_anonymous: true } },
    duplicate: { cookie: b.cookie + "; " + b.cookie },
    switched: { user: { ...original, id: crypto.randomUUID() } }, signedOut: { user: null },
    unconfirmed: { user: { ...original, email_confirmed_at: null } },
    bearerSession: { authMode: "bearer" }, bearer: { headers: { authorization: "Bearer fixture" } },
    missingMarker: { headers: { [readyHeader]: null } }, badMarker: { headers: { [readyHeader]: "0" } },
    origin: { headers: { origin: "https://example.invalid" } }, missingOrigin: { headers: { origin: null } },
    otherSite: { headers: { "sec-fetch-site": "cross-site" } },
    otherHost: { url: "https://example.invalid/api/signup/meta-registration" },
    query: { url: claimPath + "?unexpected=1" }, length: { headers: { "content-length": "3" } },
    unexpectedBody: { body: "{}" }, transfer: { headers: { "transfer-encoding": "chunked" } },
  })) {
    s.user = "user" in opts ? opts.user : original;
    s.authMode = opts.authMode || "cookie";
    await rejected(await s.claim(opts.cookie ?? b.cookie, opts), reason);
    assert.equal(s.calls.length, 0, reason);
  }
  s.now += 120000;
  await rejected(await s.claim(b.cookie), "expired ready cookie");
  assert.equal(s.calls.length, 0);
});

test("RPC rejection, exceptions and non-boolean success never produce an event", async () => {
  const s = fixture(), { b } = await eligible(s);
  for (const reply of [
    () => ({ data: false, error: null }), () => ({ data: null, error: null }),
    () => ({ data: "true", error: null }), () => ({ data: true, error: { code: "synthetic" } }),
    () => { throw Error("synthetic RPC failure"); },
  ]) {
    s.reply = reply;
    await rejected(await s.claim(b.cookie), "failed claim");
  }
  assert.equal(s.calls.length, 5);
  s.failSession = true;
  await rejected(await s.claim(b.cookie), "session lookup failed");
  assert.equal(s.calls.length, 5);
});

test("preview and unsigned contexts disable registration without breaking email preferences", async () => {
  for (const override of [{ VERCEL_ENV: "preview" }, { VERCEL_ENV: "development" },
      { SUPABASE_SERVICE_ROLE_KEY: "" }, { GYM_META_REGISTRATION_DISABLED: "1" }]) {
    const s = fixture(), { b } = await eligible(s);
    Object.assign(s.env, override);
    await rejected(await s.claim(b.cookie), "disabled");
    assert.equal(s.calls.length, 0);
    const attempt = await s.prepare(choice, "email", true);
    assert.equal(attempt.cookie, "");
    const record = await s.record(attempt);
    assert.equal(record.ready, null);
    assert.deepEqual(s.saved, [false, true]);
  }
});

test("a marketing save failure cannot release a ready response", async () => {
  const s = fixture(), a = await s.prepare();
  s.failMail = true;
  const b = await s.record(a);
  assert.equal(b.res.status, 503);
  assert.equal(b.ready, null);
  assert.equal(s.calls.length, 0);
});

test("a broken optional integration cannot interrupt signup or email consent", async () => {
  for (const step of ["prepare", "record"]) {
    const s = fixture();
    if (step === "prepare") s.breakOptional();
    const a = await s.prepare(choice, "email", true);
    if (step === "record") s.breakOptional();
    const b = await s.record(a);
    assert.equal(b.res.status, 200);
    assert.deepEqual(b.json, { ok: true });
    assert.equal(b.ready, null);
    assert.deepEqual(s.saved, [true]);
    assert.equal(s.calls.length, 0);
  }
});
