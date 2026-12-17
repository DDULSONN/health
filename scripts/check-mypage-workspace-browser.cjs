/* eslint-disable @typescript-eslint/no-require-imports */
// Screen and interaction regression checks for the actual member MyPage. The
// fixture uses synthetic reads and rejects every mutation and upstream request.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('./test-browser-runtime.cjs');
const { startPreview } = require('./preview-mypage-workspace.cjs');

async function main() {
  const { server, output, log, origin } = await startPreview();
  const engine = process.env.TEST_BROWSER === 'webkit' ? 'webkit' : 'chromium';
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const issues = [];
    async function open(url, viewport = { width: 390, height: 844 }) {
      const context = await browser.newContext({ viewport, reducedMotion: 'reduce', colorScheme: 'light' });
      await context.route('**/*', async route => {
        const req = route.request();
        if (new URL(req.url()).origin !== origin || req.method() !== 'GET') {
          issues.push('unexpected browser request: ' + req.method() + ' ' + req.url());
          await route.abort();
        } else await route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      page.on('pageerror', error => issues.push(error.message));
      await page.goto(origin + url);
      await page.getByRole('heading', { level: 1, name: '마이페이지', exact: true }).waitFor();
      return { context, page };
    }
    const nav = page => page.getByRole('tablist', { name: '마이페이지 메뉴', exact: true });
    const tab = (page, name) => nav(page).getByRole('tab', { name, exact: true });
    const panel = page => page.getByRole('tabpanel');
    const noOverflow = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    const section = (page, value) => page.waitForURL(url => url.searchParams.get('section') === value);

    for (const width of [320, 390, 1024]) {
      const { context, page } = await open('/mypage?fixture=populated', { width, height: 844 });
      assert.equal(await panel(page).count(), 1);
      assert.equal(await tab(page, '내 정보').getAttribute('aria-selected'), 'true');
      assert.equal(await tab(page, '매칭').getAttribute('tabindex'), '-1');
      assert.equal(await nav(page).getByRole('tab').count(), 4, 'member menus do not expose admin controls');
      assert.ok(await noOverflow(page));
      const rect = await nav(page).boundingBox();
      for (const name of ['내 정보', '매칭', '결제', '설정']) {
        const box = await tab(page, name).boundingBox();
        assert.ok(box.height >= 44 && box.x >= rect.x && box.x + box.width <= rect.x + rect.width + 1,
          `${name} stays tappable and in view at ${width}px`);
      }
      await page.screenshot({ path: path.join(output, `mypage-${engine}-${width}.png`), fullPage: true });
      if (width === 390) {
        await tab(page, '내 정보').press('ArrowRight');
        assert.ok(await tab(page, '매칭').evaluate(el => document.activeElement === el));
        assert.equal(await tab(page, '내 정보').getAttribute('aria-selected'), 'true', 'arrow keys move focus before selection');
        await tab(page, '매칭').press('Enter');
        await section(page, 'matching');
        assert.equal(await panel(page).getAttribute('aria-labelledby'), await tab(page, '매칭').getAttribute('id'));
        await panel(page).getByText('저녁러너님이 요청을 보냈어요.').waitFor();
        await panel(page).getByLabel('받은 1:1 매칭 요청').getByRole('button', { name: '수락', exact: true }).waitFor();
        await page.screenshot({ path: path.join(output, `mypage-${engine}-matching.png`), fullPage: true });
      }
      await context.close();
    }

    {
      const { context, page } = await open('/mypage?section=matching&match=one_on_one&care=1&fixture=populated#contact-care');
      const care = page.locator('details#contact-care');
      await care.locator(':scope > summary').waitFor();
      await page.waitForFunction(() => document.querySelector('details#contact-care')?.open === true);
      await care.getByText('추가 지급 교환권 1장', { exact: false }).waitFor();
      assert.ok(await care.getByRole('button', { name: '이 매칭에 교환권 사용', exact: true }).isDisabled(),
        'navigation did not select another member or consume a voucher');
      assert.ok(log.reads.includes('/api/dating/1on1/contact-care'));
      await context.close();
    }
    {
      const { context, page } = await open('/mypage?fixture=populated');
      const shortcuts = page.getByRole('group', { name: '마이페이지 바로가기' });
      await panel(page).getByRole('button', { name: '내 오픈카드', exact: true }).click();
      await section(page, 'matching');
      await page.locator('#my-open-card-overview').getByText('공개 중', { exact: true }).waitFor();
      await tab(page, '내 정보').click();
      await panel(page).getByRole('button', { name: '내 1:1 프로필', exact: true }).click();
      await page.waitForURL(url => url.searchParams.get('section') === 'matching' && url.searchParams.get('match') === 'one_on_one');
      await page.waitForFunction(() => document.activeElement?.id === 'mypage-one-on-one-profiles');
      await page.locator('#one-on-one-status').getByText(/운동산책/).first().waitFor();
      await tab(page, '내 정보').click();
      await shortcuts.getByRole('button', { name: '1:1 교환권', exact: true }).click();
      await section(page, 'matching');
      await page.waitForURL(url => url.searchParams.get('match') === 'one_on_one');
      await page.locator('#contact-care').getByText('추가 지급 교환권 1장', { exact: false }).waitFor();
      assert.ok(await page.locator('details#contact-care').evaluate(el => el.open), 'voucher shortcut should open the actual voucher details');
      await tab(page, '내 정보').click();
      await shortcuts.getByRole('button', { name: '결제 내역', exact: true }).click();
      await section(page, 'payment');
      await panel(page).getByText('주문번호 fixture-order-20261213', { exact: true }).waitFor();
      const passCheck = panel(page).getByRole('link', { name: '연애 패스 상태 확인', exact: true });
      assert.equal(await passCheck.count(), 1);
      assert.equal(await passCheck.getAttribute('href'), '/dating/love-pass');
      assert.match(await passCheck.locator('xpath=ancestor::article').innerText(), /fixture-pass-paid/);
      await panel(page).getByRole('button', { name: '결제 내역 새로고침', exact: true }).waitFor();
      assert.ok(log.reads.includes('/api/mypage/payments'));
      assert.ok(await noOverflow(page));
      await page.screenshot({ path: path.join(output, `mypage-${engine}-payment.png`), fullPage: true });
      await tab(page, '내 정보').click();
      await shortcuts.getByRole('button', { name: '문의하기', exact: true }).click();
      await section(page, 'settings');
      await panel(page).getByPlaceholder('문의 제목').waitFor();
      await panel(page).getByRole('button', { name: '문의 접수하기', exact: true }).waitFor();
      assert.ok(log.reads.includes('/api/mypage/support'));
      await panel(page).getByText('계정 관리', { exact: true }).waitFor();
      assert.ok(await noOverflow(page));
      await page.screenshot({ path: path.join(output, `mypage-${engine}-settings.png`), fullPage: true });
      await context.close();
    }
    {
      const { context, page } = await open('/mypage?section=matching&match=received&fixture=error');
      await panel(page).getByText('일부 매칭 정보를 불러오지 못했습니다.', { exact: false }).waitFor();
      await panel(page).getByRole('button', { name: '다시 불러오기', exact: true }).waitFor();
      assert.ok(await noOverflow(page));
      await context.close();
    }
    {
      const { context, page } = await open('/mypage?section=matching&match=all&fixture=empty');
      await panel(page).getByText('아직 매칭 내역이 없어요.', { exact: true }).waitFor();
      assert.equal(await tab(page, '매칭').getAttribute('aria-selected'), 'true');
      await context.close();
    }
    {
      const { context, page } = await open('/mypage?fixture=unverified');
      await panel(page).getByText('휴대폰 미인증', { exact: true }).waitFor();
      await page.locator('#mypage-phone-verification input[type="tel"]').waitFor();
      await context.close();
    }

    assert.deepEqual(issues, []);
    assert.deepEqual(log.writeAttempts, []);
    console.log(JSON.stringify({ engine, snapshots: output, testedWidths: [320, 390, 1024], productionRequests: 0, realWrites: 0 }));
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
