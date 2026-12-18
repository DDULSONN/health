/* eslint-disable @typescript-eslint/no-require-imports */
// Real member/admin components and fetch wrappers, with only a loopback fixture server.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const webpack = require('webpack');
const postcss = require('postcss');
const tailwind = require('@tailwindcss/postcss');
const { chromium } = require('./test-browser-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const api = '/api/dating/instagram-spotlight';
const adminAPI = '/api/admin/dating/instagram-spotlight';
const photoPath = '/fixtures/local-representative.svg';
const adminPhotoPath = '/i/admin-preview/dating-card-photos/fixture/preview.svg';
const sampleCard = { id: 'owner-card', revision: 'a'.repeat(64), nickname: '운동친구', ageBand: '30대 초반', province: '서울', photoUrl: photoPath };
const version = '2026-12-05-v1';
const makeApplication = (status, note = '', postUrl = null) => ({
  id: 'application', status, note, createdAt: '2026-12-05T00:00:00Z', updatedAt: '2026-12-05T00:00:00Z', consentVersion: version, postUrl,
});

async function start() {
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'gymtools-spotlight-browser-'));
  await new Promise((resolve, reject) => {
    const compiler = webpack({
      mode: 'development', devtool: false, entry: path.join(__dirname, 'fixtures/instagram-spotlight-browser.tsx'),
      output: { path: output, filename: 'fixture.js' },
      plugins: [new webpack.DefinePlugin({ 'process.env.NEXT_PUBLIC_SAJU_VISIBLE': JSON.stringify(process.env.NEXT_PUBLIC_SAJU_VISIBLE || 'false') })],
      resolve: { extensions: ['.tsx', '.ts', '.js'], alias: {
        '@': ROOT,
        'next/link': path.join(__dirname, 'fixtures/friend-recommendation-link.tsx'),
        'next/image': path.join(__dirname, 'fixtures/profile-ux-adapters.tsx'),
      } },
      module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: path.join(__dirname, 'fixtures/profile-ux-loader.cjs') }] },
    });
    compiler.run((error, stats) => {
      compiler.close(() => {});
      if (error || stats.hasErrors()) reject(error || new Error(stats.toString({ all: false, errors: true })));
      else resolve();
    });
  });
  const css = (await postcss([tailwind({ base: ROOT })]).process(
    '@import "tailwindcss" source(none);\n@source "./components/dating/InstagramSpotlightCard.tsx";\n@source "./components/dating/InstagramSpotlightFeed.tsx";\n@source "./components/dating/RomanceHint.tsx";\n@source "./components/admin/AdminInstagramSpotlightPanel.tsx";\n@source "./scripts/fixtures/instagram-spotlight-browser.tsx";',
    { from: path.join(ROOT, 'instagram-spotlight-fixture.css') },
  )).css;
  const app = fs.readFileSync(path.join(output, 'fixture.js'));
  const server = http.createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.url === '/fixture.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(app); }
    if (req.url === '/fixture.css') { res.setHeader('Content-Type', 'text/css'); return res.end(css); }
    if (req.url === photoPath || req.url === adminPhotoPath) {
      res.setHeader('Content-Type', 'image/svg+xml');
      return res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 56"><rect width="48" height="56" fill="indigo"/></svg>');
    }
    if (['/', '/feed', '/feed/empty', '/admin'].includes(req.url)) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.end('<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script></html>');
    }
    res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { output, origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => server.close(resolve)) };
}

async function main() {
  const fixture = await start();
  let browser;
  const pageErrors = [];
  const unexpected = [];
  let cases = 0;
  try {
    browser = await chromium.launch({ headless: true });
    async function view({ width = 390, initial = null, card = sampleCard, lostResponse = false, reviseOnFirstPost = false } = {}) {
      const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: true });
      const calls = [];
      let application = initial;
      let currentCard = card;
      await context.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === fixture.origin) {
          if (['/', '/fixture.js', '/fixture.css', '/favicon.ico', photoPath].includes(url.pathname)) return route.continue();
          if (url.pathname === api) {
            const method = request.method();
            const body = method !== 'GET' ? request.postDataJSON() : null;
            calls.push({ method, body });
            if (method === 'GET') return route.fulfill({ json: { ok: true, card: currentCard, application } });
            if (method === 'POST') {
              if (reviseOnFirstPost && currentCard.revision === sampleCard.revision) {
                currentCard = { ...currentCard, revision: 'b'.repeat(64), nickname: '오픈카드수정' };
                return route.fulfill({ status: 409, json: { ok: false, error: '사진이나 프로필이 변경됐어요.' } });
              }
              application = makeApplication('pending', body.note);
              if (lostResponse) return route.abort('failed');
              return route.fulfill({ json: { ok: true, application } });
            }
            if (method === 'PATCH') {
              application = { ...application, status: application.status === 'published' ? 'removal_requested' : 'withdrawn' };
              return route.fulfill({ json: { ok: true, application } });
            }
          }
        }
        unexpected.push(request.url());
        return route.abort('blockedbyclient');
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      page.on('pageerror', error => pageErrors.push(error.message));
      await page.goto(fixture.origin);
      const toggle = page.getByRole('button', { name: /^인스타 소개 신청 (보기|접기)$/ });
      const submit = page.getByRole('button', { name: '인스타 소개 신청하기', exact: true });
      const note = page.getByRole('textbox', { name: '운영팀에 남길 말' });
      const authorize = async () => {
        await page.getByRole('checkbox', { name: /운영팀 검토에 동의해요/ }).check();
        await page.getByRole('checkbox', { name: /선정 시 공식 인스타그램 공개에 동의해요/ }).check();
        await page.getByRole('checkbox', { name: /본인 사진과 사실에 맞는 정보임을 확인했어요/ }).check();
      };
      return { context, page, calls, toggle, submit, note, authorize };
    }

    for (const width of [320, 390]) {
      const member = await view({ width });
      const { page, calls, toggle, submit, note } = member;
      await toggle.waitFor();
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
      const bounds = await toggle.boundingBox();
      assert.ok(bounds.height >= 44 && bounds.height <= 56, 'compact, 44px or larger touch target');
      assert.equal(await note.isVisible(), false);
      assert.deepEqual(calls, [], 'collapsed card makes no request');
      await toggle.click();
      await note.waitFor();
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
      assert.deepEqual(calls.map(call => call.method), ['GET']);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.waitForFunction(() => document.querySelector('img[alt="대표 사진 미리보기"]')?.naturalWidth > 0);
      assert.equal(await page.getByText('30대 초반 · 서울', { exact: true }).isVisible(), true);
      assert.equal(await page.getByRole('checkbox').count(), 3);
      assert.deepEqual(await page.getByRole('checkbox').evaluateAll(inputs => inputs.map(input => input.checked)), [false, false, false]);
      assert.equal(await submit.isDisabled(), true);
      await page.getByRole('checkbox').nth(0).check();
      await page.getByRole('checkbox').nth(1).check();
      assert.equal(await submit.isDisabled(), true);
      await page.getByRole('checkbox').nth(2).check();
      assert.equal(await submit.isEnabled(), true);
      await note.fill('가'.repeat(300));
      await note.press('End');
      await note.press('X');
      assert.equal(await note.inputValue(), '가'.repeat(300));
      assert.equal(await page.getByText('300/300자', { exact: true }).isVisible(), true);
      await page.screenshot({ path: path.join(fixture.output, `application-${width}.png`), fullPage: true });

      // Two form submissions in one event-loop turn still produce one POST.
      await submit.evaluate(button => { button.form.requestSubmit(); button.form.requestSubmit(); });
      await page.getByText('검토 중', { exact: true }).waitFor();
      assert.equal(await page.getByText('소개 신청을 접수했어요.', { exact: true }).isVisible(), true);
      await page.waitForFunction(() => document.activeElement?.textContent === '검토 중');
      assert.deepEqual(calls.filter(call => call.method === 'POST'), [{ method: 'POST', body: {
        cardId: sampleCard.id, cardRevision: sampleCard.revision, note: '가'.repeat(300), reviewConsent: true, publishConsent: true, ownershipConfirmed: true, consentVersion: version,
      } }]);
      await page.getByRole('button', { name: '신청 철회', exact: true }).click();
      assert.equal(await page.getByRole('button', { name: '철회하기', exact: true }).evaluate(button => button === document.activeElement), true);
      await page.getByRole('button', { name: '돌아가기', exact: true }).click();
      assert.equal(calls.filter(call => call.method === 'PATCH').length, 0);
      await page.getByRole('button', { name: '신청 철회', exact: true }).click();
      await page.getByRole('button', { name: '철회하기', exact: true }).click();
      await page.getByText('신청 철회 완료', { exact: true }).waitFor();
      assert.deepEqual(calls.filter(call => call.method === 'PATCH'), [{ method: 'PATCH', body: { id: 'application', action: 'withdraw' } }]);
      assert.equal(await submit.count(), 0, 'withdrawal does not provide an automatic resubmit');
      await page.getByRole('button', { name: '다시 신청', exact: true }).click();
      await note.waitFor();
      assert.equal(await note.inputValue(), '');
      assert.deepEqual(await page.getByRole('checkbox').evaluateAll(inputs => inputs.map(input => input.checked)), [false, false, false]);
      assert.equal(await submit.isDisabled(), true);
      assert.equal(calls.filter(call => call.method === 'POST').length, 1);
      await member.context.close();
      cases++;
    }

    const published = await view({ initial: makeApplication('published', '비공개 메모', 'https://instagram.com/p/example/?tracking=secret') });
    await published.toggle.click();
    const post = published.page.getByRole('link', { name: /인스타 게시물 보기/ });
    assert.equal(await post.getAttribute('href'), 'https://www.instagram.com/p/example/');
    assert.equal(await published.page.getByText('비공개 메모', { exact: true }).count(), 0);
    assert.equal(await published.page.getByRole('button', { name: '신청 철회', exact: true }).count(), 0);
    await published.page.getByRole('button', { name: '게시물 삭제 요청', exact: true }).click();
    await published.page.getByRole('button', { name: '삭제 요청하기', exact: true }).click();
    await published.page.getByText('게시물 삭제 요청 접수', { exact: true }).waitFor();
    assert.deepEqual(published.calls, [{ method: 'GET', body: null }, { method: 'PATCH', body: { id: 'application', action: 'withdraw' } }]);
    assert.equal(await post.count(), 0);
    await published.context.close();
    cases++;

    const lost = await view({ lostResponse: true });
    await lost.toggle.click();
    await lost.authorize();
    await lost.submit.click();
    await lost.page.getByRole('alert').waitFor();
    assert.equal(await lost.submit.isDisabled(), true);
    await lost.page.getByRole('button', { name: '신청 내역 다시 확인' }).click();
    await lost.page.getByText('검토 중', { exact: true }).waitFor();
    assert.deepEqual(lost.calls.map(call => call.method), ['GET', 'POST', 'GET']);
    await lost.context.close();
    cases++;

    const revised = await view({ reviseOnFirstPost: true });
    await revised.toggle.click();
    await revised.authorize();
    await revised.submit.click();
    await revised.page.getByText('사진이나 프로필이 변경됐어요.', { exact: true }).waitFor();
    assert.equal(await revised.submit.isDisabled(), true);
    await revised.page.getByRole('button', { name: '신청 내역 다시 확인' }).click();
    await revised.page.getByText('오픈카드수정', { exact: true }).waitFor();
    assert.deepEqual(await revised.page.getByRole('checkbox').evaluateAll(inputs => inputs.map(input => input.checked)), [false, false, false]);
    assert.equal(await revised.submit.isDisabled(), true);
    await revised.authorize();
    await revised.submit.click();
    await revised.page.getByText('검토 중', { exact: true }).waitFor();
    assert.deepEqual(revised.calls.filter(call => call.method === 'POST').map(call => call.body.cardRevision), ['a'.repeat(64), 'b'.repeat(64)]);
    await revised.context.close();
    cases++;

    const missing = await view({ card: null });
    await missing.toggle.click();
    assert.equal(await missing.page.getByRole('link', { name: '오픈카드 등록하기' }).getAttribute('href'), '/onboarding/dating');
    assert.equal(await missing.submit.count(), 0);
    assert.deepEqual(missing.calls, [{ method: 'GET', body: null }]);
    await missing.context.close();
    cases++;

    async function adminView({ width, consentRace = false }) {
      const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: true });
      const reads = [], writes = [];
      let application = makeApplication(consentRace ? 'selected' : 'pending', '이 메모는 비공개 운영용');
      let cardAvailable = true;
      await context.route('**/*', async route => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin !== fixture.origin) { unexpected.push(url.href); return route.abort('blockedbyclient'); }
        if (['/admin', adminPhotoPath, '/fixture.js', '/fixture.css', '/favicon.ico'].includes(url.pathname)) return route.continue();
        if (url.pathname === adminAPI && req.method() === 'GET') {
          const status = url.searchParams.get('status');
          reads.push(status);
          return route.fulfill({ json: { ok: true, items: status === 'all' || status === application.status ? [{
            ...application, cardId: sampleCard.id, nickname: sampleCard.nickname, ageBand: sampleCard.ageBand, province: sampleCard.province,
            photoUrl: cardAvailable ? adminPhotoPath : null, consentedAt: application.createdAt, cardAvailable,
          }] : [], hasMore: false, nextCursor: null } });
        }
        if (url.pathname === adminAPI && req.method() === 'PATCH') {
          const input = req.postDataJSON();
          writes.push(input);
          if (input.action === 'select' && application.status === 'pending') application = { ...application, status: 'selected' };
          else if (input.action === 'publish' && application.status === 'selected') {
            // Simulate changed consent/eligibility after external posting but
            // immediately before its URL reaches the admin recording endpoint.
            if (consentRace) cardAvailable = false;
            application = { ...application, status: consentRace ? 'removal_requested' : 'published', postUrl: input.postUrl };
          } else if (input.action === 'remove' && ['published', 'removal_requested'].includes(application.status)) {
            application = { ...application, status: 'removed', postUrl: null };
          } else return route.fulfill({ status: 409, json: { ok: false, error: '신청 상태가 변경됐어요.' } });
          // Match the production response: a mutation returns the application
          // status/record only, not the administrator's private photo projection.
          return route.fulfill({ json: { ok: true, application } });
        }
        unexpected.push(url.href);
        return route.abort('blockedbyclient');
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      page.on('pageerror', error => pageErrors.push(error.message));
      await page.goto(fixture.origin + '/admin');
      return { context, page, reads, writes, filter: page.getByRole('combobox', { name: '신청 상태' }) };
    }

    const admin = await adminView({ width: 390 });
    const adminPage = admin.page;
    const canonicalPost = 'https://www.instagram.com/p/example/';
    const preview = adminPage.getByRole('img', { name: '소개 신청 대표 사진' });
    await preview.waitFor();
    await adminPage.waitForFunction(() => document.querySelector('img[alt="소개 신청 대표 사진"]')?.naturalWidth > 0);
    assert.deepEqual(admin.reads, ['pending']);
    assert.deepEqual(admin.writes, []);
    assert.equal(await adminPage.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await adminPage.getByText('신청 메모 (관리자 열람용)', { exact: true }).click();
    assert.equal(await adminPage.getByText('이 메모는 비공개 운영용', { exact: true }).isVisible(), true);
    assert.equal(await adminPage.getByText('이 메모는 인스타그램에 게시하지 마세요.', { exact: true }).isVisible(), true);
    await adminPage.getByRole('button', { name: '선정', exact: true }).click();
    await adminPage.getByText('선정을 기록했습니다. 인스타그램에는 아직 게시되지 않았습니다.', { exact: true }).waitFor();
    assert.deepEqual(admin.writes, [{ id: 'application', action: 'select' }]);
    await admin.filter.selectOption('selected');
    const adminPost = adminPage.getByRole('textbox', { name: '공식 인스타그램 게시물 링크' });
    const publish = adminPage.getByRole('button', { name: '게시 기록', exact: true });
    await adminPost.fill('https://lookalike.invalid/p/example/');
    await publish.click();
    await adminPage.getByRole('alert').getByText('인스타그램 게시물(/p/) 또는 릴스(/reel/) 링크를 입력해 주세요.').waitFor();
    assert.equal(admin.writes.length, 1, 'invalid post URL never writes');
    await adminPost.fill('https://instagram.com/p/example/?tracking=remove-me');
    await publish.click();
    await adminPage.getByText('게시물 링크를 기록했습니다.', { exact: true }).waitFor();
    assert.deepEqual(admin.writes.at(-1), { id: 'application', action: 'publish', postUrl: canonicalPost });
    await admin.filter.selectOption('published');
    assert.equal(await adminPage.getByRole('link', { name: '인스타그램 게시물 열기 (새 창)' }).getAttribute('href'), canonicalPost);
    await adminPage.getByRole('button', { name: '삭제 확인', exact: true }).click();
    await adminPage.getByRole('button', { name: '돌아가기', exact: true }).click();
    assert.equal(admin.writes.length, 2, 'cancelled removal does not write');
    await adminPage.getByRole('button', { name: '삭제 확인', exact: true }).click();
    await adminPage.getByRole('button', { name: '삭제 완료 기록', exact: true }).click();
    await adminPage.getByText('게시물 삭제 확인을 기록했습니다.', { exact: true }).waitFor();
    assert.deepEqual(admin.writes.at(-1), { id: 'application', action: 'remove' });
    await admin.filter.selectOption('removed');
    await adminPage.getByRole('heading', { name: sampleCard.nickname, exact: true }).waitFor();
    assert.equal(await preview.count(), 0);
    assert.equal(await adminPage.getByRole('link', { name: '인스타그램 게시물 열기 (새 창)' }).count(), 0);
    await admin.context.close();
    cases++;

    const raced = await adminView({ width: 320, consentRace: true });
    await raced.filter.selectOption('selected');
    await raced.page.getByRole('textbox', { name: '공식 인스타그램 게시물 링크' }).fill(canonicalPost);
    await raced.page.getByRole('button', { name: '게시 기록', exact: true }).click();
    await raced.page.getByRole('alert').getByText(/특별 고정하지 않았어요/).waitFor();
    assert.equal(await raced.filter.inputValue(), 'removal_requested');
    await raced.page.getByRole('button', { name: '삭제 확인', exact: true }).waitFor();
    assert.equal(await raced.page.getByText('게시물 링크를 기록했습니다.', { exact: true }).count(), 0, 'do not imply successful publication');
    assert.equal(await raced.page.getByRole('img', { name: '소개 신청 대표 사진' }).count(), 0);
    assert.equal(await raced.page.getByRole('link', { name: '인스타그램 게시물 열기 (새 창)' }).getAttribute('href'), canonicalPost);
    assert.equal(await raced.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.deepEqual(raced.writes, [{ id: 'application', action: 'publish', postUrl: canonicalPost }], 'race never retries publication');
    assert.equal(raced.reads.at(-1), 'removal_requested');
    await raced.page.screenshot({ path: path.join(fixture.output, 'admin-consent-race-320.png'), fullPage: true });
    await raced.page.getByRole('button', { name: '삭제 확인', exact: true }).click();
    await raced.page.getByRole('button', { name: '삭제 완료 기록', exact: true }).click();
    await raced.page.getByText('게시물 삭제 확인을 기록했습니다.', { exact: true }).waitFor();
    assert.deepEqual(raced.writes.at(-1), { id: 'application', action: 'remove' });
    await raced.context.close();
    cases++;

    for (const photoUrl of ['//remote.invalid/private.jpg', '/photo/..//remote.invalid/private.jpg']) {
      const unsafePhoto = await view({ card: { ...sampleCard, photoUrl } });
      await unsafePhoto.toggle.click();
      await unsafePhoto.note.waitFor();
      assert.equal(await unsafePhoto.page.getByRole('img', { name: '대표 사진 미리보기' }).count(), 0);
      await unsafePhoto.context.close();
      cases++;
    }

    for (const width of [320, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: true });
      await context.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin === fixture.origin && ['/feed', '/feed/empty', '/fixture.js', '/fixture.css', '/favicon.ico'].includes(url.pathname)) return route.continue();
        unexpected.push(url.href);
        return route.abort('blockedbyclient');
      });
      const page = await context.newPage();
      page.on('pageerror', error => pageErrors.push(error.message));
      await page.clock.install({ time: new Date('2026-12-05T00:00:00Z') });
      await page.goto(fixture.origin + '/feed');
      const pinned = page.getByRole('region', { name: '특별 고정' });
      const ordinary = page.getByRole('group', { name: '일반 오픈카드' });
      const ids = (container) => container.locator('[data-card-id]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-card-id')));
      await pinned.waitFor();
      assert.deepEqual(await ids(pinned), ['rejoins', 'card-expires-first', 'pin-only']);
      assert.deepEqual(await ids(ordinary), ['before', 'after']);
      const topOrder = await page.locator('main > :is(article,section,[role=group])').evaluateAll(nodes => nodes.map(node => node.tagName));
      assert.deepEqual(topOrder, ['ARTICLE', 'SECTION', 'DIV'], 'paid card first, special pins second, ordinary cards third');
      assert.equal(await pinned.locator('[data-card-id="rejoins"]').getByRole('link', { name: '지원하기' }).getAttribute('href'), '/community/dating/cards/rejoins/apply');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.screenshot({ path: path.join(fixture.output, `pinned-feed-${width}.png`), fullPage: true });
      assert.equal(await ordinary.locator('a[href="/love-test"]').count(), 1);
      await ordinary.getByRole('button', {name: '이번 방문에 안내 숨기기'}).tap();
      assert.equal(await page.locator('a[href="/love-test"]').count(), 0);

      await page.clock.fastForward(31000);
      await pinned.waitFor({ state: 'hidden' });
      assert.deepEqual(await ids(ordinary), ['before', 'rejoins', 'after'], 'a live normal card rejoins once at its existing position');
      assert.equal(await ordinary.locator('[data-card-id="rejoins"]').getByRole('link', { name: '지원하기' }).getAttribute('href'), '/community/dating/cards/rejoins/apply');
      assert.deepEqual(await ids(page), ['before', 'rejoins', 'after'], 'pin-only, already expired, and newly expired rows disappear');

      await page.clock.setFixedTime(new Date('2026-12-05T00:01:31Z'));
      await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
      await page.locator('[data-card-id="rejoins"]').waitFor({ state: 'hidden' });
      assert.deepEqual(await ids(ordinary), ['before', 'after']);
      await page.goto(fixture.origin + '/feed/empty');
      await page.getByRole('button', {name: '더보기'}).waitFor();
      assert.equal(await page.locator('a[href="/saju"]').count(), 0, 'dismissal covers other hints within the tab');
      await context.close();
      cases++;
    }

    const emptyContext = await browser.newContext({ viewport: { width: 320, height: 844 } });
    await emptyContext.route('**/*', route => new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort());
    const emptyPage = await emptyContext.newPage();
    emptyPage.on('pageerror', error => pageErrors.push(error.message));
    await emptyPage.clock.install({ time: new Date('2026-12-05T00:00:00Z') });
    await emptyPage.goto(fixture.origin + '/feed/empty');
    await emptyPage.getByRole('region', { name: '특별 고정' }).waitFor();
    await emptyPage.clock.fastForward(26000);
    await emptyPage.getByText('표시할 카드가 없어요.').waitFor();
    assert.equal(await emptyPage.locator('a[href="/saju"]').count(), process.env.NEXT_PUBLIC_SAJU_VISIBLE === 'true' ? 1 : 0, 'a new session respects saju visibility');
    assert.equal(await emptyPage.locator('[data-card-id]').count(), 0);
    assert.equal(await emptyPage.getByRole('button', { name: '더보기' }).isVisible(), true);
    await emptyContext.close();
    cases++;

    assert.deepEqual(pageErrors, []);
    assert.deepEqual(unexpected, []);
    console.log(JSON.stringify({ cases, screenshots: fixture.output, externalRequests: 0, productionWrites: 0 }));
  } finally {
    if (browser) await browser.close();
    await fixture.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
