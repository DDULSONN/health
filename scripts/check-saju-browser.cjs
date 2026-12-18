/* eslint-disable @typescript-eslint/no-require-imports */
const { chromium } = require("./test-browser-runtime.cjs");
const assert = require("node:assert/strict");
const { test } = require("node:test");

const base = process.env.SAJU_TEST_ORIGIN || "http://127.0.0.1:3318";
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const id = "c".repeat(32);

test("mobile: free preview, invalid date, lunar, no time, edit, sample, checkout lock", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [320, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 842 }, isMobile: true, hasTouch: true });
      page.setDefaultTimeout(10000);
      const errors = [];
      let orders = 0;
      page.on("pageerror", e => errors.push(e.message));
      await page.route("**/*", async route => {
        const req = route.request();
        const u = new URL(req.url());
        if (u.origin !== base) return route.abort();
        if (u.pathname === "/api/saju/orders") {
          if (req.method() === "POST") {
            orders++;
            assert.deepEqual(req.postDataJSON(), { input: { date: "1995-08-01", time: "12:30", calendar: "leap" } });
            return route.fulfill({ json: { ok: true, orderId: id, checkoutUrl: "https://invalid.example", alreadyPaid: false } });
          }
          return route.fulfill({ json: { ok: true, enabled: width === 390, authenticated: true, orders: [] } });
        }
        if (u.pathname === "/api/saju/preview") return route.continue();
        if (u.pathname.startsWith("/api/")) return route.fulfill({ json: { loggedIn: false, items: [] } });
        if (req.method() !== "GET") return route.abort();
        return route.continue();
      });
      const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.goto(base + "/saju");
      await fits();
      const field = name => page.locator("main input[name=" + name + "]");
      const tap = name => page.getByRole("button", { name }).tap();
      await field("year").fill("1995");
      await field("month").fill("02");
      await field("day").fill("31");
      await page.getByLabel("시간 모름").check();
      await tap("내 사주 무료로 미리보기");
      await page.locator("main [role=alert]").waitFor();
      await field("month").fill("8");
      await field("day").fill("1");
      await page.getByText("음력 윤달", { exact: true }).tap();
      await tap("내 사주 무료로 미리보기");
      await page.getByText(/1995\. 09\. 25/).waitFor();
      assert.equal(await page.getByText("미정", { exact: true }).count(), 1);
      await fits();
      assert.equal(page.url(), base + "/saju");
      await tap("다시 입력");
      await page.getByLabel("시간 모름").uncheck();
      await field("time").fill("12:30");
      await tap("내 사주 무료로 미리보기");
      await page.getByText(/12:30/).waitFor();
      if (width === 390) {
        await tap("1,000원 결제하고 전체 보기");
        assert.equal(orders, 0);
        await page.getByLabel(/입력 정보를 확인/).check();
        await tap("1,000원 결제하고 전체 보기");
        await page.getByText(/결제창 주소를 확인/).waitFor();
        assert.equal(orders, 1);
      } else {
        assert.equal(await page.getByText(/1,000원 결제하고/).count(), 0);
      }
      await page.goto(base + "/saju/sample");
      assert.equal(await page.locator("main section[id^=chapter-]").count(), 6);
      assert.equal(await page.locator("main section[id^=year-]").count(), 3);
      await page.getByRole("link", { name: "끌림과 편안함" }).tap();
      await page.waitForURL("**/sample#affinity");
      assert.equal(await page.locator("#affinity dd").count(), 2);
      await page.getByRole("link", { name: "월별 연애운" }).tap();
      await page.waitForURL("**/sample#months");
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
      await page.waitForURL("**/sample#chapter-5");
      await page.getByRole("link", { name: "3년 흐름", exact: true }).tap();
      await page.waitForURL("**/sample#years");
      await fits();
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});
