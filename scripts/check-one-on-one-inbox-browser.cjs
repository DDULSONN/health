/* eslint-disable @typescript-eslint/no-require-imports */
// Real home and nav; all profiles, authentication and API responses are local.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('./test-browser-runtime.cjs');
const { start } = require('./preview-site-button-tone.cjs');

async function main() {
  const fixture = await start({ entry: path.join(__dirname, 'fixtures/one-on-one-inbox-browser.tsx') });
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const base = '/community/dating/cards?tab=one_on_one';
    const direct = base + '&focus=incoming#one-on-one-incoming';
    for (const width of [320, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 844 } });
      const page = await context.newPage();
      const errors = [], external = [], reads = [];
      let count = 2;
      page.setDefaultTimeout(8000);
      page.on('pageerror', error => errors.push(error.message));
      await context.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin !== fixture.origin) { external.push(url.origin); return route.abort(); }
        if (url.pathname === '/api/dating/1on1/contact-home-notice') {
          reads.push('entry');
          return route.fulfill({ json: { hasIncoming: count !== 0, incomingCount: count } });
        }
        if (url.pathname === '/api/dating/1on1/matches/my') {
          reads.push('matches');
          const row = (i, state = 'source_selected', role = 'candidate') => ({
            id: '00000000-0000-4000-8000-00000000000' + i, role, state, contact_exchange_status: 'none',
            counterparty_card: { name: '가상 후보 ' + i, age: 30, region: '서울', photo_signed_urls: ['/fixture-photo.svg'] },
          });
          const unrelated = [row(3, 'source_skipped'), row(4, 'source_selected', 'source'), { ...row(5), counterparty_card: null }];
          return route.fulfill({ json: { items: count ? [row(1), row(2), ...unrelated] : unrelated } });
        }
        if (url.pathname === '/api/dating/chat/badge') return route.fulfill({ json: { unreadCount: 3 } });
        return route.continue();
      });
      const nav = page.locator('nav.fixed');
      const incoming = nav.locator(`a[href="${direct}"]`);
      const ordinary = nav.locator(`a[href="${base}"]`);
      const openCards = fixture.origin + '/community/dating/cards?tab=open_cards';
      await page.goto(openCards);
      await incoming.getByText('2', { exact: true }).waitFor();
      await nav.getByText('3', { exact: true }).waitFor();
      assert.deepEqual(reads, ['entry'], 'no extra request count lookup');
      await nav.screenshot({ path: path.join(fixture.output, `one-on-one-inbox-${width}.png`) });
      await incoming.click();
      await page.waitForURL(fixture.origin + direct);
      await page.waitForFunction(() => document.activeElement?.id === 'one-on-one-incoming');
      await incoming.getByText('2', { exact: true }).waitFor();
      assert.deepEqual(reads, ['entry', 'matches']);
      const toggle = page.locator('#one-on-one-incoming > section > button[aria-expanded]').first();
      await toggle.click();
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
      await incoming.click();
      await page.waitForFunction(() => document.activeElement?.id === 'one-on-one-incoming');
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
      assert.deepEqual(reads, ['entry', 'matches'], 'retapping an active inbox does not fetch again');
      // Identity changes clear the old badge synchronously, then reload this URL.
      // Wait for the new document and its inbox, not the old link's transient state.
      count = 0;
      await Promise.all([
        page.waitForEvent('load'),
        page.evaluate(() => {
          sessionStorage.setItem('gymtools-fixture-viewer', 'other-member');
          window.dispatchEvent(new Event('gymtools-fixture-viewer-changed'));
        }),
      ]);
      await page.waitForFunction(() => document.activeElement?.id === 'one-on-one-incoming');
      await ordinary.waitFor();
      assert.equal(await incoming.count(), 0);
      count = null;
      await page.goto(openCards);
      await incoming.waitFor();
      assert.equal((await incoming.innerText()).trim(), '1:1', 'partial count renders a dot, not a made-up number');
      assert.equal(await incoming.locator('span.rounded-full.bg-rose-600').count(), 1);
      assert.deepEqual(errors, []); assert.deepEqual(external, []);
      await context.close();
    }
    assert.deepEqual(fixture.writes.filter(req => !req.path.startsWith('/api/analytics/')), []);
    console.log('PASS: inbox count, dot, direct jump, independent chat, account switch, 320/390px; ' + fixture.output);
  } finally { await browser?.close(); await fixture.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
