/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const webpack = require('webpack'), { chromium } = require('./test-browser-runtime.cjs');
const root = path.resolve(__dirname, '..');
async function main() {
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'gymtools-contact-intro-browser-'));
  await new Promise((resolve, reject) => {
    const compiler = webpack({ mode: 'development', devtool: false, entry: path.join(__dirname, 'fixtures/contact-intro-browser.tsx'),
      output: { path: output, filename: 'fixture.js' }, resolve: { extensions: ['.tsx', '.ts', '.js'],
        alias: { 'next/link': path.join(__dirname, 'fixtures/profile-ux-adapters.tsx'), '@': root } },
      module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: path.join(__dirname, 'fixtures/profile-ux-loader.cjs') }] } });
    compiler.run((err, stats) => { compiler.close(() => {}); if (err || stats.hasErrors()) reject(err || Error(stats.toString({ all: false, errors: true }))); else resolve(); });
  });
  const cssRoot = process.env.CONTACT_CONVERSION_CSS_DIR || path.join(root, '.next/static/css');
  const css = fs.readdirSync(cssRoot).filter(p => p.endsWith('.css')).map(p => fs.readFileSync(path.join(cssRoot, p), 'utf8')).join('\n');
  const server = http.createServer((req, res) => {
    if (req.url === '/fixture.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(fs.readFileSync(path.join(output, 'fixture.js'))); }
    else if (req.url === '/fixture.css') { res.setHeader('Content-Type', 'text/css'); res.end(css); }
    else { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script></html>'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await chromium.launch({ ...(process.env.TEST_BROWSER_CHANNEL ? { channel: process.env.TEST_BROWSER_CHANNEL } : {}), headless: true });
    const context = await browser.newContext();
    let scenario = 'discount', reads = 0;
    await context.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      assert.equal(url.origin, origin, 'No external requests');
      if (!url.pathname.startsWith('/api/')) return route.continue();
      assert.equal(req.method(), 'GET', 'Rendering/focusing MUST NOT initiate payments'); reads++;
      assert.equal(url.pathname, '/api/dating/1on1/contact-intro-offer');
      const matchId = url.searchParams.get('matchId');
      const offer = { offerId: '00000000-0000-4000-8000-000000000001', matchId, amount: 15000, originalAmount: 20000,
        expiresAt: new Date(Date.now() + 3600000).toISOString(), serverNow: new Date().toISOString(), active: true, hasOrder: false };
      const state = scenario;
      if (state === 'slow' || state === 'slow-instagram') await new Promise(resolve => setTimeout(resolve, 350));
      if (state === 'timeout') await new Promise(resolve => setTimeout(resolve, 5000));
      const instagram = ['instagram', 'slow-instagram'].includes(state) && !matchId.endsWith('3');
      await route.fulfill({ status: state === 'error' ? 503 : 200, json: { offer:
        ['first', 'none', 'error', 'instagram', 'slow-instagram', 'timeout'].includes(state) || matchId.endsWith('3') ? null :
          state === 'invalid' ? { ...offer, amount: 1 } : state === 'existing' ? { ...offer, active: false, hasOrder: true } : offer,
      showPurchaseGuide: state === 'first', instagramContactAvailable: instagram } }).catch(error => { if (state !== 'timeout') throw error; });
    });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const button = page.getByRole('button', { name: '연락처 교환하기', exact: true });
    async function priceBelowButton(amount) {
      await button.waitFor({ timeout: 8000 }).catch(error => {
        throw Error(`${error.message}\nFixture page errors: ${errors.join('; ') || 'none'}`);
      });
      const price = page.locator('p').filter({ hasText: new RegExp(`^${amount}원$`) });
      await price.waitFor();
      assert.equal(await button.getAttribute('aria-describedby'), await price.getAttribute('id'));
      const buttonBox = await button.boundingBox(), priceBox = await price.boundingBox();
      assert.ok(priceBox.y >= buttonBox.y + buttonBox.height);
      assert.ok(priceBox.y - (buttonBox.y + buttonBox.height) <= 8, 'price immediately follows the button');
    }
    for (const width of [320, 390, 768]) {
      scenario = 'discount'; await page.setViewportSize({ width, height: 900 }); await page.goto(origin);
      await priceBelowButton('15,000');
      assert.equal(await page.getByLabel('전달한 요청').innerText(), '');
      assert((await button.boundingBox()).height >= 44);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      assert(!(await page.locator('body').innerText()).includes('\ufffd'));
      await page.screenshot({ path: path.join(output, `discount-${width}.png`), fullPage: true });
      await button.click(); const sent = JSON.parse(await page.getByLabel('전달한 요청').innerText());
      assert.equal(sent.offerId, '00000000-0000-4000-8000-000000000001');
      await page.getByLabel('기존 무료 혜택').check(); await page.getByRole('button', { name: '무료로 번호교환', exact: true }).click();
      assert.equal(JSON.parse(await page.getByLabel('전달한 요청').innerText()).offerId, undefined);
      assert.equal(await page.getByText('15,000원', { exact: true }).count(), 0);
      assert.equal(await page.getByText('20,000원', { exact: true }).count(), 0);
      assert.equal(await page.getByRole('button', { name: '무료로 번호교환', exact: true }).getAttribute('aria-describedby'), null);
    }
    for (const state of ['first', 'none', 'error', 'invalid']) {
      scenario = state; await page.goto(origin); await priceBelowButton('18,000');
      await page.waitForTimeout(150); assert.equal(await page.getByText('첫 교환 25% 할인', { exact: false }).count(), 0);
      assert.equal(await page.locator('[data-first-purchase-guide]').count(), state === 'first' ? 1 : 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await button.click();
      assert.equal(JSON.parse(await page.getByLabel('전달한 요청').innerText()).offerId, undefined);
    }
    scenario = 'existing'; await page.goto(origin); await page.getByText('진행 중인 할인 주문 · 기존 금액 유지').waitFor();
    await priceBelowButton('15,000');
    scenario = 'slow'; await page.goto(origin); await page.getByLabel('다른 매칭').check();
    await page.waitForTimeout(550); assert.equal(await page.getByText('15,000원', { exact: true }).count(), 0);
    await priceBelowButton('18,000'); await button.click();
    assert.equal(JSON.parse(await page.getByLabel('전달한 요청').innerText()).matchId, '00000000-0000-4000-8000-000000000003');

    const disclosure = value => page.getByText(`공개 방식: 내 ${value}`, { exact: true });
    const instagramChoice = page.getByRole('checkbox', { name: '내 번호 대신 인스타 공개', exact: true });
    const retryDisclosure = page.getByRole('button', { name: '공개 방식 다시 확인', exact: true });
    scenario = 'slow-instagram'; await page.goto(origin);
    await page.getByText('다른 공개 방식이 가능한지 확인 중이에요.', { exact: true }).waitFor();
    await disclosure('전화번호').waitFor();
    assert.ok(await button.isEnabled(), 'existing default checkout is still available during this informational lookup');
    await instagramChoice.waitFor();
    assert.equal(await instagramChoice.isChecked(), false, 'never opt the member into disclosure');
    await instagramChoice.check(); await disclosure('인스타그램').waitFor();
    await button.click(); await page.getByRole('alert').getByText('인스타 아이디를 확인해 주세요.').waitFor();
    assert.equal(await page.getByLabel('전달한 요청').innerText(), '');
    const instagramInput = page.getByRole('textbox', { name: '내 인스타그램 아이디', exact: true });
    await instagramInput.fill('@Fixture_ID');
    scenario = 'error'; await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await retryDisclosure.waitFor();
    assert.equal(await instagramChoice.isChecked(), true);
    assert.equal(await instagramInput.inputValue(), '@Fixture_ID');
    await button.click();
    await page.getByRole('alert').getByText('공개수단을 다시 확인해 주세요. 인스타 대신 번호로 자동 변경하지 않아요.').waitFor();
    assert.equal(await page.getByLabel('전달한 요청').innerText(), '');
    scenario = 'instagram'; await retryDisclosure.click(); await retryDisclosure.waitFor({ state: 'detached' });
    await priceBelowButton('18,000');
    assert.equal(await instagramChoice.isChecked(), true);
    assert.equal(await instagramInput.inputValue(), '@Fixture_ID');
    await button.click();
    assert.deepEqual(JSON.parse(await page.getByLabel('전달한 요청').innerText()).payerContact, { mode: 'instagram', instagram: 'fixture_id' });
    await page.getByLabel('다른 매칭').check();
    await disclosure('전화번호').waitFor(); await instagramChoice.waitFor({ state: 'detached' });
    await button.click();
    assert.equal(JSON.parse(await page.getByLabel('전달한 요청').innerText()).payerContact, undefined);

    scenario = 'timeout'; await page.goto(origin);
    await retryDisclosure.waitFor({ timeout: 6500 });
    assert.ok(await button.isEnabled());
    assert.equal(await page.getByLabel('전달한 요청').innerText(), '');
    scenario = 'none'; await retryDisclosure.click();
    await page.getByText('이 교환에서는 인스타 공개를 선택할 수 없어요.', { exact: true }).waitFor();
    await disclosure('전화번호').waitFor();
    assert.ok(await button.isEnabled());
    assert.equal(await instagramChoice.count(), 0);

    for (const state of ['paid', 'payment_pending_admin', 'canceled']) {
      await page.goto(origin + '/?pending=' + state);
      const check = page.getByRole('button', { name: '이 매칭 상태 다시 확인', exact: true });
      if (state === 'canceled') {
        assert.equal(await check.count(), 0);
        assert.equal(await page.getByRole('link', { name: '결제 내역 확인' }).count(), 0);
      } else {
        await page.getByText('결제·연락처 공개 상태를 확인 중이에요. 다시 결제하지 마세요.', { exact: true }).waitFor();
        await check.click();
        assert.equal(await page.getByLabel('상태 조회 횟수').innerText(), '1');
        assert.equal(await page.getByRole('link', { name: '결제 내역 확인' }).getAttribute('href'), '/mypage?section=payment');
      }
      assert.equal(await button.count(), 0, 'pending or canceled must not expose a second payment action');
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, widths: [320, 390, 768], states: ['discount', 'free', 'none', 'error', 'invalid', 'existing', 'late-other-match', 'disclosure-recheck', 'timeout-recovery', 'pending-recheck', 'canceled'], automaticPayments: 0, reads, screenshots: output }));
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
