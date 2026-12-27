/* eslint-disable @typescript-eslint/no-require-imports */
// Real home + real lazy chunk, local fixture API only. Every external request is blocked.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), http = require('node:http');
const webpack = require('webpack');
const { chromium } = require('./test-browser-runtime.cjs');
const root = path.resolve(__dirname, '..');
const homePath = '/community/dating/cards';
const previewPath = '/api/dating/1on1/recommendations/preview';
const slideId = n => '00000000-0000-4000-8000-00000000008' + n;
const profileStates = {
  missing: ['내게 맞는 1:1 후보를 만나보세요', '/onboarding/dating?target=one_on_one'],
  archived: ['내려둔 1:1 프로필이 있어요', '/mypage?section=matching&match=one_on_one#one-on-one-status'],
  held: ['1:1 프로필 공개 보류', '/mypage?section=matching&match=one_on_one#one-on-one-status'],
};
async function checkSpotlight({ page, width, output, scenario, sent, calls, state }) {
  const deck = page.locator('[data-spotlight-deck]');
  const button = name => deck.getByRole('button', { name, exact: true });
  const slide = async n => {
    await deck.getByText('미리보기상대' + n, { exact: true }).waitFor();
    assert.equal(await deck.locator('article').count(), 1);
    assert.equal(await deck.locator('img').count(), 1);
  };
  const snapshot = () => page.screenshot({ animations: 'disabled', path: path.join(output, 'spotlight-' + scenario + '-' + width + '.png') });
  if (scenario in profileStates) {
    const [heading, href] = profileStates[scenario];
    const link = page.getByRole('link').filter({ has: page.getByRole('heading', { name: heading, exact: true }) });
    await link.waitFor();
    assert.equal(await link.getAttribute('href'), href);
    if (scenario === 'missing') assert.match(await link.innerText(), /오픈카드.*불러와/);
    assert.equal(await deck.count(), 0);
    assert.equal(calls.filter(path => path.startsWith(previewPath)).every(path => path === previewPath + '?spotlight=status'), true);
    assert.ok(calls.includes(previewPath + '?spotlight=status'));
    await snapshot();
    return;
  }
  if (scenario === 'broken') {
    await deck.getByText('사진을 불러오지 못했어요').waitFor();
    // Leave the broken card in view beyond the 800 ms impression threshold.
    await page.waitForTimeout(1100);
    const receipt = page.waitForResponse(r => r.url().endsWith('/recommendations/impressions'));
    await button('다음 후보').click();
    await slide(2);
    await receipt;
    assert.deepEqual(state.impressions, [slideId(2)]);
    assert.match(await deck.locator('img').getAttribute('src'), /home\.png$/);
    return;
  }
  const welcome = scenario === 'welcome';
  await slide(welcome ? 2 : 1);
  assert.equal(await page.locator('[aria-label="매칭 서비스 선택"] [aria-pressed="true"]').count(), 0);
  assert.ok(calls.includes(previewPath + '?spotlight=1'));
  assert.equal(calls.includes(previewPath), false);
  assert.equal(calls.includes('/api/dating/1on1/recommendations/my'), false);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  if (scenario === 'inbox') {
    const received = page.getByRole('region', { name: '받은 1:1 요청 안내' });
    await received.waitFor();
    assert.match(await received.innerText(), /받은 1:1 요청 2건/);
    assert.equal(await received.getByRole('link').getAttribute('href'), homePath + '?tab=one_on_one&focus=incoming#one-on-one-incoming');
    const voucher = page.getByRole('link', { name: /1:1 교환권 1장/ });
    assert.equal(await voucher.getAttribute('href'), '/mypage?section=matching&match=one_on_one&care=1#contact-care');
    await snapshot();
    const visibility = value => page.evaluate(next => {
      Object.defineProperty(document, 'visibilityState', { value: next, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, value);
    const resume = async () => {
      await visibility('hidden');
      await page.getByText('1:1 추천 확인 중…', { exact: true }).waitFor({ state: 'attached' });
      const preview = page.waitForResponse(r => r.url().endsWith(previewPath + '?spotlight=1'));
      const summary = page.waitForResponse(r => r.url().endsWith('/contact-care?summary=1'));
      await visibility('visible');
      await Promise.all([preview, summary]);
    };
    await button('다음 후보').click();
    await slide(2);
    state.credits = 0;
    await resume();
    await slide(2);
    assert.match(await deck.innerText(), /3 \/ 5/);
    assert.equal(await voucher.count(), 0);
    await button('다음에 볼게요').click();
    const expand = page.getByRole('button', { name: /1:1 추천 펼치기/ });
    await expand.waitFor();
    await resume();
    await expand.waitFor();
    assert.equal(await deck.count(), 0);
    await expand.click();
    await slide(2);
    return;
  }
  if (welcome) {
    await deck.getByRole('heading', { name: '오랜만이에요' }).waitFor();
    assert.match(await deck.innerText(), /1 \/ 3/);
    await snapshot();
    for (const n of [3, 4, 2]) {
      await button('다음 후보').click();
      await slide(n);
    }
    await button('다음에 볼게요').click();
    const expand = page.getByRole('button', { name: /1:1 추천 펼치기/ });
    await expand.waitFor();
    await page.reload();
    await expand.waitFor();
    assert.equal(await deck.count(), 0);
    await expand.click();
    await slide(2);
    await button('매칭 요청').click();
    await slide(3);
    assert.match(await deck.innerText(), /1 \/ 2/);
    assert.deepEqual(sent, [{ source_card_id: slideId(0), candidate_card_id: slideId(2) }]);
    await button('전체 후보 보기').click();
    await page.getByRole('button', { name: '매칭 요청 보내기', exact: true }).first().waitFor();
    assert.equal(new URL(page.url()).searchParams.get('tab'), 'one_on_one');
    return;
  }
  await deck.getByRole('heading', { name: '첫 1:1 추천' }).waitFor();
  await snapshot();
  const photo = await deck.locator('[data-spotlight-photo]').boundingBox();
  const x = photo.x + photo.width * .8, y = photo.y + photo.height * .5;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 95, y, { steps: 5 });
  await page.mouse.up();
  await slide(2);
  assert.equal(await page.locator('dialog[open]').count(), 0);
  assert.deepEqual(sent, []);
  await button('매칭 요청').dblclick();
  await slide(3);
  await deck.getByRole('heading', { name: '오늘의 1:1 추천' }).waitFor();
  assert.match(await deck.innerText(), /2 \/ 4/);
  await button('이전 후보').click();
  await slide(1);
  await button('다음 후보').click();
  await slide(3);
  assert.deepEqual(sent, [{ source_card_id: slideId(0), candidate_card_id: slideId(2) }]);
  assert.equal(calls.includes('/api/dating/1on1/recommendations/my'), false);
  await button('프로필 보기').click();
  const target = page.locator('[data-one-on-one-candidate-target]:focus');
  await target.waitFor();
  assert.match(await target.innerText(), /미리보기상대3/);
  assert.equal(page.url().includes(slideId(3)), false);
}
async function main() {
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'gymtools-home-perf-browser-'));
  const adapter = path.join(__dirname, 'fixtures/recommendation-refresh-adapters.tsx');
  await new Promise((resolve, reject) => {
    const compiler = webpack({ mode: 'development', devtool: false,
      entry: path.join(__dirname, 'fixtures/home-performance-browser.tsx'),
      output: { path: output, filename: 'fixture.js', chunkFilename: '[name].chunk.js', publicPath: '/' },
      resolve: { extensions: ['.tsx', '.ts', '.js'], fallback: { crypto: false }, alias: {
        'next/link': adapter, 'next/image': adapter, 'next/navigation': adapter,
        '@/lib/supabase/client': adapter, '@/components/DatingAdultNotice': adapter, '@': root,
      } },
      plugins: [new webpack.DefinePlugin({ 'process.env.NEXT_PUBLIC_SAJU_VISIBLE': '"false"', 'process.env.NEXT_PUBLIC_OPENKAKAO_URL': 'undefined', 'process.env.NEXT_PUBLIC_YEAR_END_SOCKS_ENABLED': '"0"', 'process.env.NEXT_PUBLIC_INSTAGRAM_SPOTLIGHT_ENABLED': '"0"' })],
      module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: {
        loader: path.join(__dirname, 'fixtures/mypage-navigation-loader.cjs'), options: { preserveHomeLazy: true },
      } }] },
    });
    compiler.run((error, stats) => { compiler.close(() => {});
      if (error || stats.hasErrors()) reject(error || Error(stats.toString({ all: false, errors: true }))); else resolve();
    });
  });
  const cssRoot = process.env.PROFILE_UX_CSS_DIR;
  const globals = path.join(root, 'app/globals.css');
  const css = cssRoot ? fs.readdirSync(cssRoot).filter(f => f.endsWith('.css')).map(f => fs.readFileSync(path.join(cssRoot, f), 'utf8')).join('\n')
    : (await require('postcss')([require('@tailwindcss/postcss')({ base: root })]).process(fs.readFileSync(globals, 'utf8'), { from: globals })).css;
  const server = http.createServer((req, res) => {
    const filename = new URL(req.url, 'http://fixture.invalid').pathname.slice(1);
    res.setHeader('Content-Security-Policy', "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'");
    if (/^[A-Za-z0-9_.-]+\.js$/.test(filename) && fs.existsSync(path.join(output, filename))) {
      res.setHeader('Content-Type', 'text/javascript'); res.end(fs.readFileSync(path.join(output, filename)));
    } else if (filename === 'i/signed/dating-1on1-photos/home.png') {
      res.setHeader('Content-Type', 'image/png'); res.end(fs.readFileSync(path.join(root, 'public/icon-192x192.png')));
    } else if (filename.startsWith('i/signed/dating-1on1-photos/bad')) {
      res.writeHead(404); res.end('Unavailable');
    } else if (filename === 'fixture.css') {
      // Preserve the missing sticky header's space on the initial visit and reload.
      res.setHeader('Content-Type', 'text/css');
      res.end(css + '\nbody{padding-top:65px}@media(min-width:768px){body{padding-top:75px}}');
    }
    else if (filename === 'fixture-photo.png') { res.setHeader('Content-Type', 'image/png'); res.end(fs.readFileSync(path.join(root, 'public/icon-192x192.png'))); }
    else if (filename.startsWith('api/')) { res.writeHead(500); res.end('Unmocked API'); }
    else { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script></html>'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser, passed = 0;
  try {
    browser = await chromium.launch({ headless: true });
    for (const width of [320, 390, 1280]) for (const firstTab of [
      'home', 'welcome', ...(width === 390 ? ['inbox', 'broken', ...Object.keys(profileStates)] : []),
      'open_cards', 'one_on_one', 'quick_match',
    ]) {
      const bare = !['open_cards', 'one_on_one', 'quick_match'].includes(firstTab);
      const inactive = firstTab in profileStates;
      const sent = [];
      const state = { credits: 1, impressions: [] };
      const context = await browser.newContext({ viewport: { width, height: 844 } });
      const page = await context.newPage(); page.setDefaultTimeout(15000);
      const hasLovePass = firstTab === 'quick_match';
      const previewId = '00000000-0000-4000-8000-000000000084';
      let checkPreview = firstTab === 'open_cards';
      const calls = [], chunks = [], errors = []; let blocked = 0, mutations = 0;
      const card = { id: 'fixture-one', name: '검증회원', user_id: 'fixture-member', status: 'approved', sex: 'female', age: 29, birth_year: 1998,
        region: '서울', height_cm: 165, job: '회사원', intro_text: '로컬 확인용 프로필이에요.', strengths_text: '배려해요.', preferred_partner_text: '편안한 대화', photo_signed_urls: ['/fixture-photo.png', '/fixture-photo.png'] };
      const audience = { status: 'resolved', viewerSex: 'female', targetSex: 'male', source: 'one_on_one', canSwitchSex: false, requiresSexSelection: false };
      if (bare) card.id = slideId(0);
      const paidCard = { id: 'paid-fixture', nickname: '유료공개검증', gender: 'M', age: 30, region: '서울', height_cm: 180, job: '회사원',
        thumbUrl: '/fixture-photo.png', photo_visibility: 'public', image_urls: ['/fixture-photo.png'], expires_at: '2099-01-01T00:00:00Z', display_mode: 'instant_public', created_at: '2026-01-01T00:00:00Z' };
      page.on('pageerror', e => errors.push(e.message));
      await context.route('**/*', async route => {
        const req = route.request(), url = new URL(req.url());
        if (url.origin !== origin) { blocked++; await route.abort(); return; }
        if (url.pathname.endsWith('.chunk.js')) chunks.push(url.pathname);
        if (!url.pathname.startsWith('/api/')) { await route.continue(); return; }
        calls.push(url.pathname + url.search);
        // The estimate uses POST for the filter body, but never spends a refresh.
        if (req.method() === 'POST' && url.pathname === '/api/dating/1on1/recommendations/refresh/preview') {
          assert.equal(req.postDataJSON().source_card_id, card.id);
          await route.fulfill({ json: { source_card_id: card.id, fresh_count: 1, rotated_count: 1 } });
          return;
        }
        if (bare && req.method() === 'POST' && url.pathname === '/api/dating/1on1/matches/auto') {
          sent.push(req.postDataJSON());
          await route.fulfill({ json: { ok: true } });
          return;
        }
        if (bare && req.method() === 'POST' && url.pathname === '/api/dating/1on1/recommendations/impressions') {
          state.impressions.push(...req.postDataJSON().candidate_ids);
          await route.fulfill({ json: { ok: true } });
          return;
        }
        if (req.method() !== 'GET') { if (!url.pathname.startsWith('/api/analytics/')) mutations++; await route.fulfill({ json: { ok: true } }); return; }
        let body = { ok: true, items: [], cards: [], loggedIn: true };
        switch (url.pathname) {
          case '/api/admin/me': body = { isAdmin: false }; break;
          case '/api/mypage/summary': body = { profile: { phone_verified: true }, account: { is_banned: false } }; break;
          case '/api/dating/cards/list': body = { items: [], hasMore: false, audience }; break;
          case '/api/dating/paid/my/status': body = { card: null, checked_at: new Date().toISOString() }; break;
          case '/api/dating/cards/my': body = { items: [{ id: 'open-fixture', status: 'pending', sex: 'female', display_nickname: '검증회원' }] }; break;
          case '/api/dating/1on1/write-status': body = { canWrite: false, phoneVerified: true, activeRequestStatus: inactive ? null : 'approved' }; break;
          case '/api/dating/1on1/contact-home-notice':
            if (firstTab === 'inbox') body = { hasIncoming: true, incomingCount: 2 };
            break;
          case '/api/dating/1on1/contact-care':
            if (firstTab === 'inbox' && url.search === '?summary=1') body = { remaining: state.credits };
            break;
          case '/api/dating/1on1/my': body = { items: [card], plus: { expires_at: '2099-01-01T00:00:00Z', contact_exchange_included: false } }; break;
          case '/api/dating/1on1/recommendations/preview':
            assert.equal(req.headers()['x-jimtul-viewer'], 'fixture-member');
            if (bare && url.search === '?spotlight=status') body = { items: [], profileState: firstTab };
            if (bare && url.search === '?spotlight=1') body = {
              items: (state.credits === 0 ? [3,4,2,1,5] : [1,2,3,4,5]).map(n => ({
                id: slideId(n), sourceId: card.id, name: '미리보기상대' + n, age: 24+n,
                region: '서울 영등포구', job: '회사원', intro: '퇴근 후에는 운동을 하고, 주말에는 친구들과 산책해요.',
                shared: '둘 다 주 3~4회 운동해요', unseen: n > 1,
                photos: (firstTab === 'broken' ? ['bad1.png', n === 1 ? 'bad2.png' : 'home.png'] : ['home.png'])
                  .map(file => '/i/signed/dating-1on1-photos/' + file),
              })), ticket: 'fixture-only', returning: firstTab === 'welcome', hasSentRequest: firstTab !== 'home',
            };
            if (checkPreview) body = { items: [1, 2, 4].map(n => ({ id: previewId.slice(0,-1) + n, age: 24+n,
              photo: '/i/signed/dating-1on1-photos/home.png', area: '서울 영등포구', unseen: n !== 1, registeredToday: n === 4 })) };
            break;
          case '/api/dating/1on1/recommendations/my':
            if (checkPreview || bare) {
              body = { items: [{ source_card_id: card.id, source_card_status: 'approved', refresh_limit: 1, refresh_remaining: 1,
                refresh_used_count: 0, can_refresh: true, recommendations: [1,2,3,4].filter(n => !sent.some(row => row.candidate_card_id === slideId(n))).map(n => ({ ...card, id: previewId.slice(0,-1) + n,
                  user_id: 'member-' + n, name: '미리보기상대' + n, age: 24+n, sex: 'male' })), admin_recommendations: [] }] };
              break;
            }
            body = { items: [{ source_card_id: card.id, source_card_status: 'approved', refresh_limit: 2, refresh_remaining: 2,
            refresh_used_count: 0, can_refresh: true, recommendations: [{ ...card, id: 'candidate', name: '추천상대', sex: 'male' }], admin_recommendations: [] }] }; break;
          case '/api/dating/cards/queue-stats': body = { male: { public_count: 0, pending_count: 0, slot_limit: 45 }, female: { public_count: 0, pending_count: 0, slot_limit: 45 } }; break;
          case '/api/dating/cards/more-view/status': body = { loggedIn: true, male: 'none', female: 'none' }; break;
          case '/api/dating/paid/list': assert.equal(url.searchParams.get('sex'), 'male'); body = { items: [paidCard] }; break;
          case '/api/dating/cards/swipe': assert.equal(url.searchParams.get('sex'), 'male'); body = { loggedIn: true, canSwipe: true, remaining: hasLovePass ? 0 : 7, limit: hasLovePass ? 50 : 7, unlimitedPass: hasLovePass, candidate: null, reason: null }; break;
          case '/api/dating/cards/swipe/subscription': body = { status: 'none', dailyLimit: 7, baseLimit: 7, premiumLimit: 20, priceKrw: 9900, durationDays: 7, lovePassActive: hasLovePass }; break;
          case '/api/dating/all-pass-offer': body = { available: false }; break;
          case '/api/site/ad-inquiry': body = { enabled: false }; break;
        }
        await route.fulfill({ json: body });
      });
      const count = prefix => calls.filter(url => url.startsWith(prefix)).length;
      const tabButton = name => page.getByRole('button', { name, exact: false }).first();
      try {
        await page.goto(origin + homePath + (bare ? '' : '?tab=' + firstTab));
        await page.getByRole('region', { name: '매칭 서비스 선택', exact: true }).waitFor();
        if (bare) {
          await checkSpotlight({ page, width, output, scenario: firstTab, sent, calls, state });
          assert.equal(sent.length, firstTab === 'home' || firstTab === 'welcome' ? 1 : 0);
          assert.equal(count('/api/dating/1on1/recommendations/refresh'), 0);
          assert.equal(count('/api/dating/1on1/contacts'), 0);
          assert.equal(mutations, 0);
          assert.equal(blocked, 0);
          assert.deepEqual(errors, []);
          passed++;
          console.log('PASS home spotlight ' + width + 'px / ' + firstTab);
          continue;
        }
        assert.equal(await page.locator('[data-spotlight-deck]').count(), 0);
        if (firstTab === 'open_cards') await page.getByRole('heading', { name: /^남자 오픈카드/ }).waitFor();
        if (firstTab === 'quick_match') await page.getByRole('heading', { name: '빠른 매칭', exact: true }).waitFor();
        await page.waitForTimeout(350);
        const initialListReads = count('/api/dating/cards/list');
        if (firstTab !== 'open_cards') for (const endpoint of ['/api/dating/paid/list', '/api/dating/cards/queue-stats', '/api/dating/cards/more-view/status', '/api/dating/reels/listings']) assert.equal(count(endpoint), 0, firstTab + ' unexpected ' + endpoint);
        if (firstTab !== 'quick_match') assert.equal(count('/api/dating/cards/swipe'), 0);
        if (firstTab !== 'one_on_one') { assert.equal(count('/api/dating/1on1/recommendations/my'), 0); assert.equal(chunks.length, 0, 'hidden 1:1 chunk loaded'); }
        if (checkPreview) {
          const rail = page.getByRole('region', { name: '오늘의 1:1 추천' });
          await rail.waitFor();
          assert.equal(count('/api/dating/1on1/recommendations/preview'), 1);
          assert.equal(await rail.locator('img').count(), 3);
          assert.match(await rail.innerText(), /안 본 후보가 2명/);
          assert.equal(await rail.getByText('오늘 등록').count(), 1);
          assert.ok(await rail.getByText('서울 영등포구').evaluateAll(nodes =>
            nodes.length === 3 && nodes.every(n => n.scrollWidth <= n.clientWidth + 1)));
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
          await rail.screenshot({ path: path.join(output, 'preview-' + width + '.png') });
          await rail.getByRole('button', { name: /28세/ }).click();
          await page.locator('[data-one-on-one-candidate-target]:focus').waitFor();
          assert.match(await page.locator('[data-one-on-one-candidate-target]').innerText(), /미리보기상대4/);
          assert.equal(page.url().includes(previewId), false);
          assert.equal(count('/api/dating/1on1/recommendations/my'), 1);
          assert.equal(count('/api/dating/1on1/recommendations/refresh'), 0);
          checkPreview = false;
          await tabButton('오픈카드').click();
          await page.getByRole('heading', { name: /^남자 오픈카드/ }).waitFor();
          assert.equal(await rail.count(), 0);
        } else assert.equal(count('/api/dating/1on1/recommendations/preview'), 0);
        await tabButton('1대1매칭').click();
        await page.getByRole('button', { name: '매칭 요청 보내기', exact: true }).waitFor();
        assert.ok(chunks.some(name => name.includes('OneOnOneHomePanel')));
        const before = calls.length;
        await page.clock.install(); await page.clock.fastForward(6 * 60 * 1000); await page.waitForTimeout(150);
        assert.ok(!calls.slice(before).some(url => /\/paid\/list|\/queue-stats|\/more-view\/|\/cards\/swipe|\/reels\/listings/.test(url)), 'inactive tab polled');
        await page.clock.resume();
        await tabButton('오픈카드').click();
        await page.getByText('유료공개검증', { exact: true }).waitFor();
        assert.equal(await page.getByRole('group', { name: '오픈카드 보기 설정' }).count(), 0, 'fixed-audience members do not get a second navigation row');
        const matchGuide = page.getByRole('button', { name: '매칭 안내', exact: false });
        assert.ok((await matchGuide.boundingBox()).height >= 44);
        assert.equal(await page.getByText('지원권 차감 없음', { exact: true }).count(), 1, 'no-credit label stays on the eligible card');
        assert.ok(count('/api/dating/paid/list') > 0); assert.ok(count('/api/dating/reels/listings') > 0);
        const paidBefore = count('/api/dating/paid/list');
        await tabButton('빠른매칭').click(); await page.waitForTimeout(350);
        assert.ok(count('/api/dating/cards/swipe?') > 0); assert.ok(count('/api/dating/cards/swipe/subscription') > 0);
        const swipePlus = page.getByRole('button', { name: '빠른매칭 플러스', exact: true });
        if (hasLovePass) {
          await page.getByRole('link', { name: '패스 이용 중', exact: true }).waitFor();
          assert.equal(await swipePlus.count(), 0);
          assert.equal(await page.getByRole('button', { name: '빠른매칭 플러스 보기', exact: true }).count(), 0);
        } else {
          await swipePlus.click();
          await page.getByRole('dialog').getByText('빠른매칭 플러스 30일', { exact: true }).waitFor();
          await page.getByRole('button', { name: '빠른매칭 플러스 안내 닫기' }).click();
        }
        await tabButton('1대1매칭').click(); await page.getByRole('button', { name: '매칭 요청 보내기', exact: true }).waitFor();
        await tabButton('오픈카드').click(); await page.getByText('유료공개검증', { exact: true }).waitFor(); await page.waitForTimeout(200);
        assert.ok(count('/api/dating/paid/list') > paidBefore, 'return to open cards revalidates');
        assert.equal(count('/api/dating/cards/list'), initialListReads, 'tab return must preserve loaded open-card pages');
        assert.ok(!calls.some(url => url.split('?')[0] === '/api/dating/1on1/recommendations/refresh'), 'no actual refresh');
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'horizontal overflow');
        assert.equal(mutations, 0); assert.equal(blocked, 0); assert.deepEqual(errors, []);
        passed++; console.log('PASS home lazy/loading/lifecycle ' + width + 'px / initial ' + firstTab);
      } catch (error) { await page.screenshot({ path: path.join(output, 'failure-' + width + '-' + firstTab + '.png'), fullPage: true }); throw error; }
      finally { await context.close(); }
    }
    console.log(JSON.stringify({ passed, output, productionRequests: 0 }));
  } finally { if (browser) await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
