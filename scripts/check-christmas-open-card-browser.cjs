/* eslint-disable @typescript-eslint/no-require-imports */
// Local React fixture only. No live account, image, checkout or write requests.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("./test-browser-runtime.cjs");
const { startPreview } = require("./preview-instant-registration.cjs");

async function check() {
  const { server, origin } = await startPreview(0);
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, timezoneId: "UTC" });
    page.setDefaultTimeout(5500);
    const errors = [], writes = [];
    page.on("pageerror", e => { errors.push(e.message); console.error(e.message); });
    const capture = async (locator, name) => {
      if (process.env.CHRISTMAS_PREVIEW_DIR) {
        await locator.screenshot({ path: path.join(process.env.CHRISTMAS_PREVIEW_DIR, name + ".png") });
      }
    };
    await page.route("**/*", async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/preview-photo.svg") {
        return route.fulfill({ path: path.join(__dirname, "../public/mascot/jimnyang-guide-v2.webp"), contentType: "image/webp" });
      }
      if (url.pathname === "/api/analytics/payment-funnel") return route.fulfill({ status: 204 });
      if (url.pathname === "/api/dating/love-pass") return route.fulfill({ json: {
        loggedIn: true, verified: true, saleAvailable: false, purchaseEligible: false, pass: null,
      } });
      if (url.pathname === "/api/dating/paid/create" && req.method() !== "GET") {
        writes.push([req.method(), req.postDataJSON().christmas_plan]);
        return route.fulfill({ json: { ok: true, paidCardId: "fixture-paid" } });
      }
      if (url.pathname.includes("/api/payments/")) {
        errors.push("Unexpected checkout"); return route.abort();
      }
      if (["/api/dating/paid/list", "/api/dating/paid/fixture-paid", "/api/dating/paid/create"].includes(url.pathname)) {
        const response = await route.fetch(), body = await response.json();
        if (body.items) {
          const base = { ...body.items[0], nickname: "겨울산책", christmas_plan: "coffee",
            expires_at: "2026-12-26T20:00:00+09:00", training_years: 3 };
          body.items = [base, { ...base, nickname: "눈사람", id: "second", display_mode: "priority_24h" }];
        }
        if (body.card?.display_mode) body.card.christmas_plan = "dinner";
        return route.fulfill({ response, json: body });
      }
      return route.continue();
    });
    await page.clock.install({ time: new Date("2026-12-25T23:50:00+09:00") });
    const promo = page.getByRole("link", { name: /대기 없이 등록 전용 · 12\/25까지/ });
    const home = origin + "/community/dating/cards?tab=open_cards";
    await page.goto(home + "&scenario=no-profile");
    await promo.waitFor();
    assert.equal(await promo.getAttribute("href"), "/dating/paid?apply=1&source=open_card");
    await capture(promo, "promo");
    await page.goto(home + "&scenario=waiting");
    await page.getByText(/25일까지 크리스마스 계획을 고르면/).waitFor();
    assert.equal(await promo.count(), 0);
    await page.goto(home + "&scenario=status-priority");
    await page.getByText("36시간 상단 고정 · 공개 중", { exact: true }).waitFor();
    assert.equal(await promo.count(), 0);
    const picker = page.getByRole("group", { name: "크리스마스 계획 (선택)" });
    const pick = label => picker.getByText(label, { exact: false }).first().click();
    await page.goto(origin + "/dating/paid?apply=1&source=open_card");
    await picker.waitFor();
    assert.equal(await picker.locator("input:checked").inputValue(), "");
    await pick("같이 커피 한잔");
    await picker.locator(".christmas-frame").waitFor();
    await capture(picker, "plans");
    await page.getByRole("button", { name: "수동 신청", exact: true }).click();
    await page.getByText("신청이 접수되었습니다.").first().waitFor();
    assert.deepEqual(writes, [["POST", "coffee"]]);

    await page.goto(origin + "/dating/paid?editId=fixture-paid");
    await picker.waitFor();
    assert.equal(await picker.locator("input:checked").inputValue(), "dinner");
    await page.getByRole("button", { name: "36시간 상단고정" }).click();
    await picker.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "대기 없이 등록", exact: true }).click();
    assert.equal(await picker.locator("input:checked").inputValue(), "");
    await pick("운동하러 가요");
    await pick("표시 안 함");
    for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "다음", exact: true }).click();
    await page.getByRole("button", { name: "수정 저장", exact: true }).click();
    await page.getByText("유료카드가 수정되었습니다.").first().waitFor();
    assert.deepEqual(writes, [["POST", "coffee"], ["PATCH", null]]);

    for (const suffix of ["/dating/paid", "/dating/paid/fixture-paid", "/dating/paid/fixture-paid/apply", "/community/dating/cards?tab=open_cards"]) {
      await page.goto(origin + suffix);
      const frame = page.locator(".christmas-frame");
      await frame.first().waitFor();
      assert.equal(await frame.count(), 1, suffix);
      assert.ok(await frame.locator(".christmas-plan").isVisible());
      if (suffix.startsWith("/community")) {
        await promo.waitFor();
        assert.equal(await promo.getAttribute("href"), "/dating/paid?editId=00000000-0000-4000-8000-000000000001");
        assert.match(await promo.innerText(), /카드 수정/);
        await frame.locator("img").first().evaluate(img => img.decode());
        await capture(frame.locator(".."), "cards");
        for (const width of [320, 390, 768]) {
          await page.setViewportSize({ width, height: 844 });
          assert.ok(await frame.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "Card overflow: " + width);
        }
      }
    }
    await page.clock.fastForward(11 * 60_000);
    await promo.waitFor({ state: "detached" });
    await page.locator(".christmas-frame").waitFor({ state: "hidden" });
    await page.goto(origin + "/dating/paid?apply=1&source=open_card");
    await page.getByRole("button", { name: "수동 신청", exact: true }).waitFor();
    assert.equal(await picker.count(), 0);
    assert.equal(await page.locator(".christmas-frame").count(), 0);
    assert.deepEqual(errors, []);
    console.log("PASS Christmas plan: manual create, approved edit, opt-out, mode switch, 4 views, mobile and KST end.");
  } finally {
    await browser?.close();
    server.close();
  }
}
check().catch(e => { console.error(e); process.exitCode = 1; });
