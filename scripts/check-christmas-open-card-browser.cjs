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
    let displayCase = "selected";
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
        const fields = {
          christmas_frame: displayCase !== "guest",
          christmas_plan: displayCase === "selected" || displayCase === "priority" ? "coffee" : null,
          nickname: "겨울산책", expires_at: "2026-12-26T20:00:00+09:00", training_years: 3,
          display_mode: displayCase === "priority" ? "priority_24h" : "instant_public",
        };
        if (body.items) {
          const base = { ...body.items[0], ...fields };
          // Intentionally pass a frame flag and plan to a priority card: the UI must reject both.
          body.items = [base, { ...base, nickname: "눈사람", id: "second",
            ...(displayCase === "existing" ? { christmas_plan: "coffee" }
              : { display_mode: "priority_24h", christmas_frame: true, christmas_plan: "coffee" }) }];
        }
        if (url.pathname === "/api/dating/paid/fixture-paid") Object.assign(body.card, fields);
        else if (body.card?.display_mode) body.card.christmas_plan = "dinner";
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
    await page.getByText(/25일까지 크리스마스 테두리/).waitFor();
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

    const views = ["/dating/paid", "/dating/paid/fixture-paid", "/dating/paid/fixture-paid/apply", "/community/dating/cards?tab=open_cards"];
    for (const suffix of views) {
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
    const frames = page.locator(".christmas-frame");
    const badges = page.locator(".christmas-plan");
    await page.setViewportSize({ width: 390, height: 844 });
    for (displayCase of ["guest", "priority", "existing"]) {
      for (const suffix of views) {
        await page.goto(origin + suffix);
        await page.getByText("겨울산책", { exact: true }).first().waitFor();
        const list = suffix === "/dating/paid" || suffix.startsWith("/community");
        if (list) await page.getByText("눈사람", { exact: true }).first().waitFor();
        if (displayCase !== "existing") {
          assert.equal(await frames.count(), 0, displayCase + " frame " + suffix);
          assert.equal(await badges.count(), 0, displayCase + " badge " + suffix);
          continue;
        }
        const existing = frames.filter({ hasText: "겨울산책" });
        await existing.waitFor();
        assert.equal(await frames.count(), list ? 2 : 1, suffix);
        assert.equal(await existing.locator(".christmas-plan").count(), 0, "no invented plan: " + suffix);
        assert.equal(await badges.count(), list ? 1 : 0, suffix);
        if (list) assert.match(await frames.filter({ hasText: "눈사람" }).locator(".christmas-plan").innerText(), /같이 커피 한잔/);
        if (suffix.startsWith("/community")) {
          await promo.waitFor();
          await frames.locator("img").evaluateAll(images => Promise.all(images.map(img => img.decode())));
          await capture(existing.locator(".."), "cards-existing");
        }
      }
    }
    await page.clock.fastForward(11 * 60_000);
    await promo.waitFor({ state: "detached" });
    await frames.first().waitFor({ state: "detached" });
    assert.equal(await badges.count(), 0);
    for (const suffix of views.slice(0, 3)) {
      await page.goto(origin + suffix);
      await page.getByText("겨울산책", { exact: true }).first().waitFor();
      assert.equal(await frames.count(), 0, "expired frame " + suffix);
      assert.equal(await badges.count(), 0, "expired badge " + suffix);
    }
    await page.goto(origin + "/dating/paid?apply=1&source=open_card");
    await page.getByRole("button", { name: "수동 신청", exact: true }).waitFor();
    assert.equal(await picker.count(), 0);
    assert.equal(await page.locator(".christmas-frame").count(), 0);
    assert.deepEqual(errors, []);
    console.log("PASS Christmas plan: create, edit, opt-out, mode switch, 4 views, guest flags, priority, existing cards, mobile and KST end.");
  } finally {
    await browser?.close();
    server.close();
  }
}
check().catch(e => { console.error(e); process.exitCode = 1; });
