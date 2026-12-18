/* eslint-disable @typescript-eslint/no-require-imports */
const { chromium } = require("./test-browser-runtime.cjs");
const assert = require("node:assert/strict");
const { test } = require("node:test");

const base = process.env.SAJU_TEST_ORIGIN || "http://127.0.0.1:3318";
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const id = "c".repeat(32);
const visible = process.env.NEXT_PUBLIC_SAJU_VISIBLE === "true";

const { load } = require("./fixtures/contact-checkout-runtime.cjs");

// A real paid snapshot, built locally without putting the full report on a
// public sample page. The fixture input is the solar date for lunar leap 8/1.
function paidReport() {
  const common = { "@fullstackfamily/manseryeok": require("@fullstackfamily/manseryeok"), "./types": load("lib/saju/types.ts") };
  const deps = { ...common, "./chart": load("lib/saju/chart.ts", common) };
  for (const file of ["cycles", "months", "partnership", "portraits", "habits", "affinity"]) {
    deps["./" + file] = load("lib/saju/" + file + ".ts", deps);
  }
  return load("lib/saju/report.ts", deps).buildSajuReport(
    { date: "1995-09-25", time: "12:30" }, new Date("2026-12-18T04:00Z"),
  );
}

test("only active sales on restricted browsers show the web-only notice", async () => {
  let active = true;
  const { GET } = load("app/api/saju/orders/route.ts", {
    "@/lib/request-origin": {}, "@/lib/saju/ai-state": {}, "@/lib/saju/input": {},
    "@/lib/saju/checkout": { sajuSales: () => active },
    "@/lib/supabase/request": { getRequestAuthContext: async () => ({ user: null, authMode: "cookie" }) },
    "@/lib/supabase/server": {},
  });
  const status = async ua => (await GET(new Request(base + "/api/saju/orders", { headers: { "user-agent": ua } }))).json();
  const embedded = "iPhone AppleWebKit/605.1.15 Mobile";
  const regular = await status(embedded + " Safari/604.1");
  assert.equal(regular.enabled, true);
  assert.equal(regular.browserRestricted, undefined);
  const restricted = await status(embedded);
  assert.equal(restricted.enabled, false);
  assert.equal(restricted.browserRestricted, true);
  active = false;
  const paused = await status(embedded);
  assert.equal(paused.enabled, false);
  assert.equal(paused.browserRestricted, undefined);
});

test("retired preview cannot disclose a reading even on direct POST", async () => {
  const res = await fetch(base + "/api/saju/preview", {
    method: "POST", redirect: "manual", headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({ date: "1995-09-25", time: "12:30", calendar: "solar" }),
  });
  assert.equal(res.status, 410);
  assert.doesNotMatch(await res.text(), /"preview"|"report"|"pillars"|"solarDate"/);
});

test("hidden saju: no product pages, promotions, sitemap entry or sales", { skip: visible }, async () => {
  for (const path of ["/saju", "/saju/sample", "/saju?orderId=" + id]) {
    const res = await fetch(base + path, { redirect: "manual" });
    assert.equal(res.status, 404, path);
    assert.doesNotMatch(await res.text(), /연애·결혼 사주|나는 누구와 오래갈까/);
  }
  for (const path of ["/landing", "/tools", "/sitemap.xml", "/refund", "/privacy"]) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200, path);
    const body = await res.text();
    assert.doesNotMatch(body, /연애·결혼 사주|href="\/saju|\/saju<\/loc>/);
    if (["/landing", "/tools", "/sitemap.xml"].includes(path)) assert.match(body, /\/love-test/);
  }
  const status = await (await fetch(base + "/api/saju/orders")).json();
  assert.equal(status.enabled, false);
});

test("mobile: login and paid gate, consent, lunar checkout, previous order and reading during sales pause", { skip: !visible }, async () => {
  const browser = await chromium.launch({ headless: true });
  const report = paidReport();
  const order = base + "/saju?orderId=" + id;
  try {
    for (const width of [320, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 842 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
      page.setDefaultTimeout(10000);
      const errors = [], posts = [], unexpected = [];
      const history = { ok: true, enabled: true, authenticated: false, orders: [] };
      const toss = "https://api.tosspayments.com/checkout/fixture";
      let checkoutVisits = 0;
      let paid = false;
      page.on("pageerror", e => errors.push(e.message));
      await page.route("**/*", async route => {
        const req = route.request();
        const u = new URL(req.url());
        if (req.url() === toss) {
          checkoutVisits++;
          return route.fulfill({ contentType:"text/html", body:"<main>Mock checkout</main>" });
        }
        if (u.origin !== base) return route.abort();
        if (u.pathname === "/api/saju/orders") {
          if (req.method() === "POST") {
            posts.push(req.postDataJSON());
            if (posts.length === 1) {
              return route.fulfill({ status: 400, json: { ok: false, message: "생년월일과 시간을 다시 확인해 주세요." } });
            }
            if (posts.length === 2) {
              return route.fulfill({ json: { ok: true, orderId: id, checkoutUrl: "https://invalid.example", alreadyPaid: false } });
            }
            if (width === 320) {
              return route.fulfill({ json: { ok: true, orderId: id, checkoutUrl: toss, alreadyPaid: false } });
            }
            paid = true;
            return route.fulfill({ json: { ok: true, orderId: id, checkoutUrl: null, alreadyPaid: true } });
          }
          if (!u.searchParams.has("orderId")) return route.fulfill({ json: history });
          if (!paid || u.searchParams.get("orderId") !== id) {
            return route.fulfill({ status: 404, json: { message: "결제가 완료된 풀이를 찾을 수 없어요." } });
          }
          return route.fulfill({ json: { ok: true, orderId: id, report } });
        }
        if (u.pathname.startsWith("/api/saju/")) {
          unexpected.push(u.pathname);
          return route.abort();
        }
        if (u.pathname.startsWith("/api/")) return route.fulfill({ json: { loggedIn: false, items: [] } });
        if (req.method() !== "GET") return route.abort();
        return route.continue();
      });
      const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const field = name => page.locator("main input[name=" + name + "]");
      const gate = page.getByRole("button", { name: "1,000원 결제하고 풀이 보기" });
      const chart = page.getByRole("region", { name: "사주 원국과 오행" });
      await page.goto(base + "/saju/sample");
      await page.waitForURL(base + "/saju");
      // A cold webpack server may compile both /sample and /saju here.
      await page.locator('main a[href="/login?next=%2Fsaju"]').waitFor({ timeout: 30000 });
      await page.locator("main header img").evaluate(img => img.decode());
      assert.equal(await page.locator('main ol[aria-label="풀이에 담긴 내용"] li').count(), 3);
      assert.equal(await field("year").count(), 0);
      assert.equal(await gate.count(), 0);
      assert.equal(await chart.count(), 0);
      assert.doesNotMatch(await page.locator("main").innerText(), /무료 미리보기|전체 풀이 예시/);
      await fits();

      if (width === 320) {
        history.enabled = false;
        history.browserRestricted = true;
        await page.reload();
        await page.getByText(/새 풀이는 웹 브라우저에서만/).waitFor();
        await page.getByRole("link", { name: /구매한 계정으로 로그인/ }).waitFor();
        assert.equal(await gate.count(), 0);
        await fits();
        delete history.browserRestricted;
        history.enabled = true;
      }

      history.authenticated = true;
      await page.goto(order);
      await page.getByText(/결제가 완료된 풀이를 찾을 수 없어요/).waitFor();
      assert.equal(await chart.count(), 0);
      await page.goto(base + "/saju");
      await field("year").fill("1995");
      await field("month").fill("02");
      await field("day").fill("31");
      await page.getByLabel("시간 모름").check();
      await gate.evaluate(button => button.click());
      assert.equal(posts.length, 0);
      const consent = page.getByLabel(/입력 정보를 확인/);
      await consent.check();
      await gate.tap();
      await page.getByText(/생년월일과 시간을 다시 확인/).waitFor();
      assert.deepEqual(posts, [{ input: { date: "1995-02-31", time: null, calendar: "solar" } }]);
      await field("month").fill("8");
      await field("day").fill("1");
      await page.getByText("음력 윤달", { exact: true }).tap();
      await page.getByLabel("시간 모름").uncheck();
      await field("time").fill("12:30");
      await consent.check();
      const expected = { input: { date: "1995-08-01", time: "12:30", calendar: "leap" } };
      await gate.evaluate(button => { button.click(); button.click(); });
      await page.getByText(/결제창 주소를 확인/).waitFor();
      assert.deepEqual(posts.slice(1), [expected]);
      assert.equal(page.url(), base + "/saju");
      assert.equal(await chart.count(), 0);
      assert.equal(await page.locator("#ai-heading").count(), 0);
      await fits();

      await consent.check();
      await gate.tap();
      if (width === 320) {
        await page.waitForURL(toss);
        assert.equal(checkoutVisits, 1);
        await page.goto(order);
        await page.getByText(/결제가 완료된 풀이를 찾을 수 없어요/).waitFor();
        assert.equal(await chart.count(), 0);
        paid = true;
        await page.reload();
      }
      await page.waitForURL(order);
      await chart.waitFor();
      const table = chart.getByText("일주", { exact: true });
      assert.equal(await table.isVisible(), false);
      await chart.locator("summary").tap();
      await table.waitFor();
      assert.ok((await chart.innerText()).includes(report.notes.at(-1)));
      await fits();
      await chart.locator("summary").tap();
      assert.equal(await table.isVisible(), false);
      assert.equal(checkoutVisits, width === 320 ? 1 : 0);
      assert.deepEqual(posts.slice(1), [expected, expected]);
      assert.equal(await page.locator("main section[id^=chapter-]").count(), 6);
      assert.equal(await page.locator("main section[id^=year-]").count(), 3);
      await page.getByRole("link", { name: "끌림과 편안함" }).tap();
      await page.waitForURL(order + "#affinity");
      assert.equal(await page.locator("#affinity dd").count(), 2);
      await page.getByRole("link", { name: "월별 연애운" }).tap();
      await page.waitForURL(order + "#months");
      const tiles = page.getByRole("group", { name: "절기 달 선택" }).locator("button");
      assert.equal(await tiles.count(), 12);
      const stage = page.getByRole("group", { name: "관계 단계별 조언" });
      const action = page.locator("#months p[aria-live]");
      const original = await action.textContent();
      await stage.getByRole("button", { name: "결혼 준비" }).tap();
      assert.notEqual(await action.textContent(), original);
      await tiles.last().tap();
      assert.equal(await tiles.last().getAttribute("aria-pressed"), "true");
      assert.equal(await stage.getByRole("button", { name: "결혼 준비" }).getAttribute("aria-pressed"), "true");
      await page.getByText("이 달의 시작과 끝", { exact: false }).tap();
      await fits();
      await page.getByRole("link", { name: "결혼", exact: true }).tap();
      await page.waitForURL(order + "#chapter-5");
      await page.getByRole("link", { name: "3년 흐름", exact: true }).tap();
      await page.waitForURL(order + "#years");
      await fits();

      history.enabled = false;
      if (width === 320) history.browserRestricted = true;
      history.orders.push({ orderId: id, approvedAt: "2026-12-18T12:00:00Z" });
      await page.getByRole("link", { name: /내 풀이 목록/ }).tap();
      const purchased = page.locator('main a[href="/saju?orderId=' + id + '"]');
      await purchased.waitFor();
      await page.getByText(width === 320 ? /새 풀이는 웹 브라우저에서만/ : /지금은 새 풀이를 구매할 수 없어요/).waitFor();
      await page.locator('main a[href="#library"]').tap();
      await page.waitForURL(base + "/saju#library");
      await fits();
      const position = await purchased.boundingBox();
      assert.ok(position.y >= 64 && position.y + position.height < 842 - 64);
      assert.equal(await field("year").count(), 0);
      assert.equal(await gate.count(), 0);
      await purchased.tap();
      await chart.waitFor();
      assert.equal(posts.length, 3);
      assert.deepEqual(unexpected, []);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});

test("paid saju: opt in once per order, check pending requests, retry explicitly, preserve base report", { skip: !visible }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 812 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(10000);
    const errors = [], posts = [];
    page.on("pageerror", e => errors.push(e.message));
    const second = "a".repeat(32);
    const report = {
      version: 1, headline: "나의 풀이", symbol: "목", intro: "기본 해석",
      pillars: [null, null, null, null], counts: { 목: 2, 화: 1, 토: 1, 금: 1, 수: 1 }, notes: [],
      chapters: [{ title: "첫 만남", basis: "목", paragraphs: ["기존 풀이 내용"] }], years: [],
    };
    const reading = {
      love: "내 마음을 <em>조심스럽게</em> 표현해 보세요.", partner: "함께 걷고 싶은 사람",
      marriage: "서로의 생활 방식", timing: "이달의 대화", caution: "일방적으로 정하지 않기",
    };
    let ai = { status: "available" }, response = { status: "processing" }, revoked = false;
    await page.route("**/*", async route => {
      const req = route.request();
      const u = new URL(req.url());
      if (u.origin !== base) return route.abort();
      if (u.pathname === "/api/saju/orders" && req.method() === "GET") {
        const orderId = u.searchParams.get("orderId");
        if (!orderId) return route.fulfill({ json: { ok: true, authenticated: true, enabled: false,
          orders: [id, second].map(orderId => ({ orderId, approvedAt: "2026-12-18T12:00:00Z" })) } });
        if (revoked) return route.fulfill({ status: 404, json: { message: "유효한 주문이 아니에요." } });
        return route.fulfill({ json: { ok: true, orderId, report, ai: orderId === id ? ai : undefined } });
      }
      if (u.pathname === "/api/saju/interpretation") {
        posts.push([req.method(), req.postDataJSON()]);
        if (!response) return route.abort();
        ai = response;
        return route.fulfill({ json: { ok: true, ai } });
      }
      if (u.pathname.startsWith("/api/")) return route.fulfill({ json: { loggedIn: false, items: [] } });
      return req.method() === "GET" ? route.continue() : route.abort();
    });
    const panel = page.getByRole("region", { name: "AI 맞춤 해석" });
    const action = name => panel.getByRole("button", { name });
    const order = base + "/saju?orderId=" + id;
    const check = () => action("결과 확인하기").tap();
    const consent = action("동의하고 AI 해석 받기");
    const ready = { status: "ready", reading };
    await page.goto(order);
    await consent.waitFor();
    assert.match(await panel.innerText(), /OpenAI/);
    assert.equal(posts.length, 0);
    await consent.evaluate(button => { button.click(); button.click(); });
    await action("결과 확인하기").waitFor();
    assert.deepEqual(posts, [["POST", { orderId: id, consent: true }]]);
    ai = ready;
    await check();
    await panel.getByText(reading.love).waitFor();
    assert.equal(await panel.locator("em").count(), 0);
    assert.equal(await panel.locator("details").count(), 5);
    await panel.getByText("결혼 전에 나눠 볼 이야기").tap();
    await panel.getByText(reading.marriage).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.reload();
    await panel.getByText(reading.love).waitFor();
    assert.equal(posts.length, 1);
    await page.getByRole("link", { name: /내 풀이 목록/ }).tap();
    await page.locator('a[href="/saju?orderId=' + second + '"]').tap();
    await page.getByText("기존 풀이 내용").waitFor();
    assert.equal(await panel.count(), 0);
    assert.equal(await page.getByText(reading.love).count(), 0);

    // A completed response renders immediately, without a second tap.
    ai = { status: "available" };
    response = ready;
    await page.goto(order);
    await consent.tap();
    await panel.getByText(reading.love).waitFor();
    assert.equal(posts.length, 2);

    ai = { status: "failed" };
    response = null;
    await page.goto(order);
    await action("동의하고 다시 시도하기").tap();
    await panel.getByText(/상태를 확인하지 못했어요/).waitFor();
    await page.getByText("기존 풀이 내용").waitFor();
    ai = { status: "unavailable" };
    await check();
    await panel.getByText(/지금 이용할 수 없어요/).waitFor();
    assert.equal(await panel.getByRole("button").count(), 0);
    await page.getByText("기존 풀이 내용").waitFor();
    ai = { status: "processing" };
    await page.reload();
    await action("결과 확인하기").waitFor();
    revoked = true;
    await check();
    await page.getByText(/유효한 주문이 아니에요/).waitFor();
    assert.equal(await page.getByText("기존 풀이 내용").count(), 0);
    assert.equal(posts.length, 3);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
