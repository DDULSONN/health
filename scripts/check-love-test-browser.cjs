/* eslint-disable @typescript-eslint/no-require-imports */
const { chromium } = require("./test-browser-runtime.cjs");
const assert = require("node:assert/strict");
const { test } = require("node:test");

const origin = process.env.LOVE_TEST_ORIGIN || "http://127.0.0.1:3318";
assert.match(origin, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/);

test("anonymous mobile test, back/edit, result-only sharing and friend's retake", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [320, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 812 }, isMobile: true, hasTouch: true });
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      page.setDefaultTimeout(6000);
      await page.route("**/*", route => {
        const u = new URL(route.request().url());
        if (u.origin === origin && u.pathname.startsWith("/api/")) {
          return route.fulfill({ status: 200, json: { loggedIn: false, items: [] } });
        }
        if (u.origin !== origin || route.request().method() !== "GET") return route.abort();
        return route.continue();
      });
      await page.addInitScript(() => {
        Object.defineProperty(navigator, "share", { value: async data => { window.shared = data.url; } });
      });
      const button = name => page.getByRole("button", { name, exact: true });
      async function finish() {
        for (let i = 0; i < 12; i++) {
          const progress = page.getByRole("progressbar");
          assert.equal(await progress.getAttribute("value"), String(i + 1));
          await page.locator("main [aria-pressed]").nth(i % 2).tap();
        }
        await button("친구와 결과 비교하기").waitFor();
        assert.equal(await page.locator("main a[href='/community/dating/cards?tab=one_on_one']").count(), 1);
        assert.equal(await page.locator("main a[href='/saju']").count(), process.env.NEXT_PUBLIC_SAJU_VISIBLE === "true" ? 1 : 0);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      await page.goto(origin + "/love-test?t=unknown&source=private");
      await button("내 연애 스타일 알아보기").tap();
      await page.locator("main [aria-pressed]").last().tap();
      await page.getByRole("button", { name: /이전 문항/ }).tap();
      assert.equal(await page.locator("main [aria-pressed]").last().getAttribute("aria-pressed"), "true");
      await finish();
      await button("친구와 결과 비교하기").tap();
      const url = await page.evaluate(() => window.shared);
      assert.ok(url.startsWith(origin));
      assert.match(url.slice(origin.length), /^\/love-test\?t=[a-z]+$/);
      await button("다시 해보기").tap();
      assert.equal(await page.locator("main [aria-pressed=true]").count(), 0);
      await page.goto(url);
      await button("나도 해보기").tap();
      await finish();
      assert.ok(await page.getByText(/네 가지 취향이 모두 같아요/).isVisible());
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
