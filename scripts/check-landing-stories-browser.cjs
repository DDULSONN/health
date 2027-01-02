/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict'), path = require('node:path');
const { startPreview } = require('./preview-landing-stories.cjs');
const { chromium } = require('./test-browser-runtime.cjs');
(async () => {
  const { server, origin, output } = await startPreview(); let browser, passed = 0;
  try {
    browser = await chromium.launch({ headless: true });
    const engine = process.env.TEST_BROWSER === 'webkit' ? 'webkit' : 'chromium';
    const fixture = async (options = {}) => {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ...options });
      const page = await context.newPage(), errors = [], images = [];
      page.on('pageerror', e => errors.push(e.message));
      await context.route('**/*', route => {
        const req = route.request(), url = new URL(req.url());
        assert.equal(url.origin, origin, 'No production traffic'); assert.equal(req.method(), 'GET', 'No writes');
        if (url.pathname.startsWith('/landing/reviews/')) images.push(url.pathname);
        return route.continue();
      });
      return { context, page, errors, images };
    };
    {
      const { page, errors, context } = await fixture();
      await page.clock.setFixedTime(new Date('2026-12-24T23:59:59+09:00'));
      await page.goto(origin + '/landing');
      await page.getByRole('heading', { name: '실제 리뷰', exact: true }).waitFor();
      const banner = page.locator('a[href="/events/socks"]');
      assert.equal(await banner.count(), 0);
      await page.clock.setFixedTime(new Date('2026-12-25T00:00:00+09:00'));
      await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
      await banner.waitFor({ timeout: 5000 });
      assert.match(await banner.innerText(), /80분/);
      await page.clock.setFixedTime(new Date('2027-01-01T00:00:00+09:00'));
      await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
      await banner.waitFor({ state: 'detached', timeout: 5000 });
      assert.deepEqual(errors, []);
      await context.close();
    }
    {
      const { page, errors, context } = await fixture({ viewport: { width: 320, height: 640 } });
      const setTime = async time => {
        await page.clock.setFixedTime(new Date(time + '+09:00'));
        await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
      };
      const banner = page.getByRole('button', { name: /결산 보기/ });
      const letter = page.getByRole('dialog', { name: /2026년 매칭 결산/ });
      const cards = origin + '/community/dating/cards';
      await setTime('2026-12-31T23:59:59');
      await page.goto(cards);
      await page.getByRole('heading').waitFor();
      assert.equal(await banner.count(), 0);
      await setTime('2027-01-01T00:00:00');
      await banner.waitFor();
      assert.match(await banner.innerText(), /고맙습니다/);
      await page.waitForFunction(() => localStorage.getItem('jimtool:recap:2026') === 'seen');
      await page.goto(origin + '/landing');
      assert.doesNotMatch(await banner.innerText(), /고맙습니다/);
      assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').some(r => r.name.includes('match-recap-2026'))), false);
      await banner.click();
      await letter.waitFor();
      await page.waitForFunction(() => document.querySelector('dialog[open] img')?.naturalWidth === 1080);
      assert.ok(await letter.evaluate(el => el.scrollWidth <= el.clientWidth));
      await page.keyboard.press('Escape');
      await letter.waitFor({ state: 'hidden' });
      await page.waitForFunction(() => document.activeElement?.textContent?.includes('결산 보기') && document.activeElement.tagName === 'BUTTON');
      await banner.click();
      await letter.getByRole('link', { name: '2027년 첫 인연 찾기' }).click();
      await page.waitForURL(cards + '?tab=one_on_one');
      await page.goto(cards);
      await page.getByRole('button', { name: /다시 보지 않기/ }).click();
      await page.goto(origin + '/landing');
      await page.getByText(/2만 건 돌파/).waitFor();
      assert.equal(await banner.count(), 0);
      await page.evaluate(() => localStorage.clear());
      await page.goto(cards);
      await setTime('2027-01-07T23:59:59');
      await banner.click();
      await letter.waitFor();
      await setTime('2027-01-08T00:00:00');
      await letter.waitFor({ state: 'hidden' });
      assert.equal(await banner.count(), 0);
      assert.equal(await page.evaluate(() => document.body.style.overflow), '');
      await page.goto(origin + '/landing');
      await page.getByText(/2만 건 돌파/).waitFor();
      assert.deepEqual(errors, []);
      passed++;
      await context.close();
    }
    for (const width of [320, 390, 768, 1280]) {
      const f = await fixture({ viewport: { width, height: 900 }, reducedMotion: 'reduce' }), { page } = f;
      await page.goto(origin + '/landing'); await page.getByRole('heading', { name: '실제 리뷰', exact: true }).waitFor();
      await page.waitForFunction(() => { const img = document.querySelector('.landing-stories-card img'); return img?.complete && img.naturalWidth > 0; });
      assert.ok(f.images.length > 0, 'Original screenshots load without an extra click');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.ok((await page.locator('.brandIcon').boundingBox()).width <= 40, 'Preview retains the actual image class and dimensions');
      assert.equal(await page.getByRole('heading', { level: 1 }).count(), 1);
      assert.equal(await page.getByRole('heading', { name: '실제 리뷰', level: 2 }).count(), 1);
      assert.equal(await page.locator('.landing-stories-group').first().locator('.landing-stories-card').count(), 10);
      const cta = page.getByRole('link', { name: '가입하고 프로필 만들기', exact: true });
      const ctaBox = await cta.boundingBox();
      // Measure from the actual page, excluding just the local-only warning above the app.
      const previewBanner = await page.locator('body > aside').boundingBox();
      const offset = previewBanner?.height ?? 0;
      assert.ok(ctaBox.y + ctaBox.height - offset < (width < 700 ? 440 : 620) && ctaBox.height >= 44, `Main action remains above the fold and sized for touch at ${width}px`);
      const browse = await page.locator('.browseOptions').boundingBox();
      assert.ok(browse.y + browse.height < (width < 700 ? 580 : 660), 'both previews visible before scrolling');
      assert.equal(await page.locator('.pulse').evaluate(el => getComputedStyle(el).animationName), 'none');
      assert.equal(await page.locator('.landing-stories-group').first().locator('.landing-stories-card strong').count(), 10);
      assert.ok(ctaBox.y < (await page.getByRole('heading', { name: '실제 리뷰' }).boundingBox()).y);
      await page.waitForFunction(() => { const img = document.querySelector('.heroPoster'); return img?.complete && img.naturalWidth > 0; });
      const art = await page.locator('.heroArtwork').boundingBox();
      if (width < 700) assert.ok(art.y + art.height < ctaBox.y, 'hero cannot overlap signup');
      await page.screenshot({ path: path.join(output, `landing-${engine}-${width}.png`), fullPage: true });
      await page.locator('.landing-stories-rail').evaluate(el => { el.scrollLeft = el.scrollWidth; });
      assert.ok(await page.locator('.landing-stories-rail').evaluate(el => el.scrollLeft > 0));
      for (const [index, src] of [[0, '01'], [1, '02'], [2, '03'], [9, '10']]) {
        const card = page.locator('.landing-stories-card').nth(index); await card.click();
        const modal = page.getByRole('dialog', { name: '회원이 보내주신 후기' }); await modal.waitFor();
        await page.waitForFunction(() => { const img = document.querySelector('.landing-stories-dialog img'); return img?.complete && img.naturalWidth > 0; });
        assert.equal(await modal.getByRole('img').getAttribute('src'), `/landing/reviews/review-${src}.webp`);
        assert.ok((await modal.boundingBox()).width <= width);
        assert.equal(await page.evaluate(() => document.body.style.overflow), 'hidden');
        await page.keyboard.press('Escape'); await modal.waitFor({ state: 'hidden' });
        assert.equal(await page.evaluate(() => document.body.style.overflow), '');
        assert.ok(await card.evaluate(el => el === document.activeElement));
      }
      await cta.click(); await page.waitForURL(origin + '/signup');
      await page.getByRole('button', { name: 'Google로 계속하기' }).waitFor();
      assert.equal(await page.getByRole('checkbox').count(), 3);
      assert.equal(await page.getByRole('checkbox', { name: '[선택] Meta 가입 전환 측정 동의', exact: true }).isChecked(), false);
      assert.equal(await page.getByRole('checkbox', { name: /이메일 광고성 정보 수신 동의/ }).isChecked(), false, 'Marketing consent unchanged');
      assert.equal(await page.getByRole('checkbox', { name: '[선택] 광고 효과 측정 동의', exact: true }).isChecked(), false);
      if (width === 390) {
        await page.goto(origin + '/landing');
        await page.waitForFunction(() => document.cookie.includes('jimtool_landing_seen=1'));
        await page.getByRole('link', { name: '로그인', exact: true }).click();
        await page.waitForURL(url => url.pathname === '/login' && url.searchParams.get('tab') === 'password' && url.searchParams.get('next') === '/community/dating/cards');
        await page.goto(origin + '/landing');
        await page.getByRole('link', { name: '1:1만 시작하기', exact: true }).click();
        await page.waitForURL(origin + '/signup?target=one_on_one');
        await page.getByRole('heading', { name: '회원가입', exact: true }).waitFor();
        for (const [name, fragment] of [['남자 카드 보기', '#preview-men'], ['여자 카드 보기', '#preview-women']]) {
          await page.goto(origin + '/landing');
          const browse = page.getByRole('link', { name, exact: true });
          assert.ok((await browse.boundingBox()).height >= 44);
          await browse.click();
          await page.waitForURL(origin + '/community/dating/cards' + fragment);
        }
        for (const [pathName, title] of [['/terms', '이용약관'], ['/privacy', '개인정보처리방침']]) {
          await page.goto(origin + '/landing');
          await page.getByRole('link', { name: title, exact: true }).click();
          await page.waitForURL(origin + pathName);
          await page.getByRole('heading', { level: 1, name: title }).waitFor();
        }
      }
      assert.deepEqual(f.errors, []); passed++; await f.context.close();
    }
    for (const mode of ['image-error', 'no-dialog', 'keyboard', 'normal-motion']) {
      const f = await fixture({ reducedMotion: mode === 'normal-motion' ? 'no-preference' : 'reduce' }), { page } = f;
      if (mode === 'image-error') await page.route('**/landing/reviews/*.webp', route => route.fulfill({ status: 404, body: '' }));
      if (mode === 'no-dialog') await page.addInitScript(() => {
        HTMLDialogElement.prototype.showModal = undefined; window.fixtureOpened = [];
        window.open = (...args) => { window.fixtureOpened.push(args); return null; };
      });
      await page.goto(origin + '/landing'); const card = page.locator('.landing-stories-card').first();
      if (mode === 'normal-motion') {
        const cta = page.getByRole('link', { name: '가입하고 프로필 만들기', exact: true });
        await cta.click({ trial: true, timeout: 1500 });
        assert.equal(await page.locator('.stage').count(), 0, 'No splash layer hides the hero in normal motion');
        assert.equal(await page.locator('.heroCopy').evaluate(el => getComputedStyle(el).opacity), '1');
        assert.notEqual(await page.locator('.pulse').evaluate(el => getComputedStyle(el).animationName), 'none');
        assert.equal(await page.locator('.pulse').evaluate(el => getComputedStyle(el).animationIterationCount), '1');
        const track = page.locator('.landing-stories-track');
        assert.equal(await track.evaluate(el => getComputedStyle(el).animationName), 'landing-stories-drift');
        const before = await track.evaluate(el => getComputedStyle(el).transform);
        await page.waitForTimeout(250);
        assert.notEqual(await track.evaluate(el => getComputedStyle(el).transform), before, 'Actual photo rail moves');
        await page.getByRole('button', { name: '후기 자동 이동 일시정지' }).click();
        assert.equal(await track.evaluate(el => getComputedStyle(el).animationName), 'none');
        await page.locator('.landing-stories-rail').evaluate(el => { el.scrollLeft = 300; });
        assert.ok(await page.locator('.landing-stories-rail').evaluate(el => el.scrollLeft > 0));
        await page.getByRole('button', { name: '후기 자동 이동 재생' }).click();
        assert.equal(await page.locator('.landing-stories-rail').evaluate(el => el.scrollLeft), 0);
        await page.getByRole('button', { name: '후기 자동 이동 일시정지' }).click();
      }
      if (mode === 'keyboard') { await card.focus(); await page.keyboard.press('Enter'); } else await card.click();
      if (mode === 'no-dialog') assert.deepEqual(await page.evaluate(() => window.fixtureOpened), [['/landing/reviews/review-01.webp', '_blank', 'noopener,noreferrer']]);
      else {
        const modal = page.getByRole('dialog'); await modal.waitFor();
        if (mode === 'image-error') await modal.getByRole('status').waitFor();
        await modal.getByRole('button', { name: '닫기' }).click(); await modal.waitFor({ state: 'hidden' });
        if (mode === 'image-error') {
          await page.unroute('**/landing/reviews/*.webp');
          await card.click(); await modal.waitFor();
          await page.waitForFunction(() => { const img = document.querySelector('.landing-stories-dialog img'); return img?.complete && img.naturalWidth > 0; });
          assert.equal(await modal.getByRole('status').count(), 0, 'Reopening retries a transient image failure');
          await modal.getByRole('button', { name: '닫기' }).click(); await modal.waitFor({ state: 'hidden' });
        }
      }
      assert.equal(await page.evaluate(() => document.body.style.overflow), '');
      assert.deepEqual(f.errors, []); passed++; await f.context.close();
    }
    console.log(JSON.stringify({ engine, passed, screenshots: output, productionRequests: 0, realSignups: 0 }));
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
