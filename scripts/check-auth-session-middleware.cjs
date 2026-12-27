/* eslint-disable @typescript-eslint/no-require-imports -- Standalone harness for the actual middleware. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");
const { NextRequest } = require("next/server");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "middleware.ts"), "utf8");

function transpile(sourceCode) {
  return ts.transpileModule(sourceCode, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
}

function loadMiddleware(user, scenario = {}) {
  const overrides = {
    "@/lib/adkeke/kit/google-reader.mjs": {
      verifiedLanding: scenario.verifiedLanding ?? (async () => ({ state: "unmatched" })),
    },
    "@supabase/supabase-js": {
      createClient: () => { throw new Error("No admin client allowed in auth fixtures"); },
    },
    "@/lib/auth-confirmed": {
      isEmailConfirmed: (candidate) => Boolean(candidate?.email_confirmed_at),
    },
    "@/lib/onboarding-user": (() => {
      const m = { exports: {} };
      new Function("module", "exports", transpile(fs.readFileSync(path.join(root, "lib/onboarding-user.ts"), "utf8")))(m, m.exports);
      return { readOnboardingUser: (auth, options) => m.exports.readOnboardingUser(auth, { ...options, timeoutMs: 15, retryDelayMs: 1 }) };
    })(),
    "@/lib/supabase/session-cookies": (() => {
      const m = { exports: {} };
      new Function("module", "exports", transpile(fs.readFileSync(path.join(root, "lib/supabase/session-cookies.ts"), "utf8")))(m, m.exports);
      return m.exports;
    })(),
    "@/lib/admin-panel-lock": {
      getAdminPanelCookieName: () => "admin-lock",
      isAdminPanelLockEnabled: () => false,
      isAdminPanelUnlocked: async () => true,
    },
    "@supabase/ssr": {
      createServerClient: (_url, _key, options) => ({
        auth: {
          getUser: async () => {
            if (scenario.getUser) return scenario.getUser();
            options.cookies.setAll([{
              name: "sb-test-auth-token",
              value: "fresh-session",
              options: { httpOnly: true, sameSite: "lax", path: "/" },
            }]);
            return { data: { user }, error: null };
          },
        },
        from: () => ({
          select: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: scenario.banned ? { is_banned: true } : null, error: null }) }),
          }),
        }),
      }),
    },
  };
  const output = transpile(source);
  const loadedModule = { exports: {} };
  const resolve = (name) => Object.hasOwn(overrides, name) ? overrides[name] : require(name);
  const env = { ADKEKE_OUTCOMES_ENABLED: scenario.tracking ? "1" : "0" };
  new Function("require", "module", "exports", "process", output)(resolve, loadedModule, loadedModule.exports, { env });
  return loadedModule.exports.middleware;
}

function loadCallbackComplete(user) {
  const callbackSource = fs.readFileSync(
    path.join(root, "app/auth/callback/complete/route.ts"),
    "utf8"
  );
  const overrides = {
    "@/lib/auth-confirmed": {
      isEmailConfirmed: (candidate) => Boolean(candidate?.email_confirmed_at),
    },
    "@/lib/referral-code": {
      isValidReferralCode: () => false,
      normalizeReferralCode: () => "",
    },
    "@/lib/referrals-server": {
      claimReferralRelationship: async () => ({ ok: true }),
    },
    "@/lib/signup-email-consent-server": {
      recordSignupEmailConsent: async () => {},
    },
    "@/lib/supabase/server": {
      createAdminClient: () => ({}),
    },
    "@/lib/safe-internal-path": {
      safeInternalPath: (input, fallback = "/") => {
        if (!input || !input.startsWith("/") || input.startsWith("//") || input.includes("\\")) return fallback;
        return input;
      },
    },
    "@supabase/ssr": {
      createServerClient: (_url, _key, options) => ({
        auth: {
          getUser: async () => {
            options.cookies.setAll([{
              name: "sb-test-auth-token",
              value: "callback-session",
              options: { httpOnly: true, sameSite: "lax", path: "/" },
            }]);
            return { data: { user }, error: null };
          },
        },
      }),
    },
  };
  const loadedModule = { exports: {} };
  const resolve = (name) => Object.hasOwn(overrides, name) ? overrides[name] : require(name);
  new Function("require", "module", "exports", transpile(callbackSource))(
    resolve,
    loadedModule,
    loadedModule.exports
  );
  return loadedModule.exports.GET;
}

test("a refreshed auth cookie is visible in both the current request and response", async () => {
  const request = new NextRequest("https://helchang.com/mypage");
  const middleware = loadMiddleware({
    id: "user-1",
    email: "member@example.com",
    email_confirmed_at: "2026-09-02T00:00:00.000Z",
  });

  const response = await middleware(request);

  assert.equal(request.cookies.get("sb-test-auth-token")?.value, "fresh-session");
  assert.equal(response.cookies.get("sb-test-auth-token")?.value, "fresh-session");
  assert.equal(response.status, 200);
});

test("an auth redirect preserves a session cookie refreshed by Supabase", async () => {
  const request = new NextRequest("https://helchang.com/mypage?tab=matching");
  const middleware = loadMiddleware({
    id: "user-2",
    email: "pending@example.com",
    email_confirmed_at: null,
  });

  const response = await middleware(request);

  assert.equal(response.status, 307);
  assert.equal(response.headers.get("location"), "https://helchang.com/verify-email?next=%2Fmypage%3Ftab%3Dmatching");
  assert.equal(response.cookies.get("sb-test-auth-token")?.value, "fresh-session");
});

test("the signup callback keeps refreshed cookies when it redirects", async () => {
  const callback = loadCallbackComplete({
    id: "user-3",
    email: "pending@example.com",
    email_confirmed_at: null,
  });
  const request = new NextRequest(
    "https://helchang.com/auth/callback/complete?next=%2Fonboarding%2Fdating"
  );

  const response = await callback(request);

  assert.equal(response.status, 307);
  assert.equal(
    response.headers.get("location"),
    "https://helchang.com/verify-email?next=%2Fonboarding%2Fdating"
  );
  assert.equal(response.cookies.get("sb-test-auth-token")?.value, "callback-session");
});

const member = { id: "fixture-member", email: "fixture@example.test", email_confirmed_at: "2026-11-01" };
test("a verified landing preserves the refreshed session and attaches only the private visit cookie", async () => {
  const observed = [];
  const value = "a".repeat(64);
  const handle = loadMiddleware(member, { tracking: true, verifiedLanding: async (request, options) => {
    observed.push([request.nextUrl.pathname, options.user]);
    return { setCookie: `__Host-gymtool-acq=${value}; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Lax` };
  } });
  const response = await handle(new NextRequest("https://helchang.com/dating/1on1?gclid=fixture", {
    headers: { "sec-fetch-dest": "document" },
  }));
  assert.deepEqual(observed, [["/dating/1on1", { id: member.id }]]);
  assert.equal(response.status, 200);
  assert.equal(response.cookies.get("sb-test-auth-token")?.value, "fresh-session");
  assert.match(response.headers.get("cache-control"), /no-store/);
  const visit = response.cookies.get("__Host-gymtool-acq");
  assert.equal(visit?.value, value);
  assert.equal(visit.httpOnly, true);
  assert.equal(visit.secure, true);
  assert.equal(visit.path, "/");
});

test("guest redirect strips ad identifiers but preserves the business target and clears a stale visit", async () => {
  let reads = 0;
  const handle = loadMiddleware(null, { tracking: true, verifiedLanding: async () => { reads++; return {}; } });
  const response = await handle(new NextRequest("https://helchang.com/dating/1on1?editId=fixture-card&gclid=fixture", {
    headers: { "sec-fetch-dest": "document", cookie: "__Host-gymtool-acq=" + "b".repeat(64) },
  }));
  assert.equal(reads, 0);
  assert.equal(response.status, 307);
  assert.equal(new URL(response.headers.get("location")).searchParams.get("next"), "/dating/1on1?editId=fixture-card");
  assert.equal(response.cookies.get("__Host-gymtool-acq")?.maxAge, 0);
  assert.match(response.headers.get("cache-control"), /no-store/);
});
for (const route of ["/dating/1on1?editId=fixture-card", "/dating/card/new?editId=fixture-open", "/mypage", "/admin", "/api/dating/1on1/my"]) {
  test(`auth outage never becomes logout or bypass: ${route}`, async () => {
    let reads = 0;
    const response = await loadMiddleware(null, { getUser: async () => {
      reads++; return { data: { user: null }, error: { status: 503 } };
    } })(new NextRequest("https://helchang.com" + route));
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("location"), null);
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.equal(reads, 2);
    if (!route.startsWith("/api/")) assert.match(await response.text(), /다시 확인/);
  });
}
test("a temporary auth failure recovers and still checks the real member", async () => {
  let reads = 0;
  const response = await loadMiddleware(null, { getUser: async () => ++reads === 1
    ? { data: { user: null }, error: { status: 429 } }
    : { data: { user: member }, error: null }
  })(new NextRequest("https://helchang.com/dating/1on1?editId=fixture-card"));
  assert.equal(response.status, 200); assert.equal(reads, 2);
});
test("a hung auth check fails closed with a bounded retry", async () => {
  const response = await loadMiddleware(null, { getUser: () => new Promise(() => {}) })(new NextRequest("https://helchang.com/dating/1on1"));
  assert.equal(response.status, 503);
});
test("a real guest returns to the same edit target after login; redirect is never cached", async () => {
  const response = await loadMiddleware(null)(new NextRequest("https://helchang.com/dating/1on1?editId=fixture-card"));
  assert.equal(response.status, 307);
  assert.equal(new URL(response.headers.get("location")).searchParams.get("next"), "/dating/1on1?editId=fixture-card");
  assert.match(response.headers.get("cache-control"), /no-store/);
});
test("a verified banned account still cannot edit", async () => {
  const response = await loadMiddleware(member, { banned: true })(new NextRequest("https://helchang.com/dating/1on1?editId=fixture-card"));
  assert.match(response.headers.get("location"), /account=restricted/);
});

test("a banned account still cannot open the regular notifications inbox", async () => {
  const middleware = loadMiddleware(member, { banned: true });
  const page = await middleware(new NextRequest("https://helchang.com/notifications"));
  assert.equal(page.status, 307);
  assert.match(page.headers.get("location"), /\/mypage\?account=restricted$/);
  const api = await middleware(new NextRequest("https://helchang.com/api/notifications?limit=50"));
  assert.equal(api.status, 403);
  assert.equal((await api.json()).error_code, "user_banned");
});

test("the actual restricted MyPage view displays only designated personal notices as plain text", () => {
  const pageSource = fs.readFileSync(path.join(root, "app/mypage/page.tsx"), "utf8");
  const tree = ts.createSourceFile("mypage.tsx", pageSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const branches = [];
  function visit(node) {
    if (ts.isIfStatement(node) && node.expression.getText(tree) === "accountBanStatus?.is_banned") {
      branches.push(node.getText(tree));
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  assert.equal(branches.length, 1);

  const restrictedView = ts.transpileModule(
    `module.exports = (accountBanStatus) => { ${branches[0]} return null; };`,
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }
  ).outputText;
  const loaded = { exports: {} };
  new Function("require", "module", "exports", restrictedView)(require, loaded, loaded.exports);
  const { renderToStaticMarkup } = require("react-dom/server");
  const render = (banned_reason, is_banned = true) =>
    renderToStaticMarkup(loaded.exports({ is_banned, banned_reason }));

  const marked = render("  개인 안내:   사진 <b>확인</b> 요청\n문의 부탁드립니다.   ");
  assert.match(marked, /사진 &lt;b&gt;확인&lt;\/b&gt; 요청\n문의 부탁드립니다\./);
  assert.match(marked, /whitespace-pre-wrap break-words/);
  assert.doesNotMatch(marked, /개인 안내:|<b>/);
  assert.match(marked, /이메일 보내기/);

  const defaultView = render(null);
  assert.match(defaultView, /계정이 밴 처리되었습니다\./);
  assert.match(defaultView, /계정 관련 문의가 필요한 경우 아래 이메일로 연락해주세요\./);
  assert.match(defaultView, /이메일 보내기/);
  for (const reason of ["관리자 내부 기록", "개인 안내:공백 없음", "관리자 메모 개인 안내: 내부 정보", "개인 안내:   "]) {
    assert.equal(render(reason), defaultView);
  }
  assert.equal(render("개인 안내: 공개 가능 안내", false), "");
});
