/* eslint-disable @typescript-eslint/no-require-imports */
// Real home and offer, only local fixture APIs. No actual ordering or user data.
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { start } = require('./preview-site-button-tone.cjs');

const API = '/api/dating/love-pass';
const HOME = '/community/dating/cards?tab=open_cards';
const PENDING_HOME = HOME + '&fixture_open_card=pending';
const QUICK = '/community/dating/cards?tab=quick_match';
const QUICK_LOGIN = '/login?redirect=' + encodeURIComponent(QUICK);
const PASS = '/dating/love-pass';
const PASS_LOGIN = '/login?redirect=' + encodeURIComponent(PASS);
const NEARBY = '/dating/nearby-view';
const NEARBY_STATUS = '/api/dating/cards/city-view/status';
const GUEST = '&fixture_auth=guest';
const MATCH = '2f7bde57-2a5f-44f5-aa34-77eacc62c00c';
const subscriptions = '/api/dating/cards/swipe/subscription';
const swipe = '/api/dating/cards/swipe';
const openCards = '/api/dating/cards/list';
const myOpenCards = '/api/dating/cards/my';
const myPaidCard = '/api/dating/paid/my/status';
const INSTANT_REGISTRATION_HREF = '/dating/paid?apply=1&source=open_card';
const started = () => start({
  entry: path.join(__dirname, 'fixtures/love-pass-placement-home.tsx'),
  adapter: path.join(__dirname, 'fixtures/love-pass-placement-adapters.tsx'),
});
const candidate = { card_id: 'local-quick-card', user_id: 'fixture-peer', sex: 'male',
  display_nickname: '빠른매칭 가상 후보', age: 30, region: '서울', height_cm: 178, job: '회사원',
  source_status: 'public', photo_visibility: 'blur', image_url: null };
function swipePayload(guest = false, active = false) {
  return { loggedIn: !guest, canSwipe: !guest, remaining: guest ? 0 : 5, limit: active ? 50 : 5,
    unlimitedPass: active, candidate, reason: null };
}
const subscriptionPayload = (active = false) => ({ status: 'none', lovePassActive: active, baseLimit: 5, premiumLimit: 30 });
const passStatus = (guest = false) => ({ loggedIn: !guest, verified: !guest, purchaseEligible: !guest, saleAvailable: true, pass: null });
const nearbyStatus = (guest = false) => ({ loggedIn: !guest, activeCities: [], provinceStats: [] });
const guestOpenCards = { items: [], hasMore: false, audience: {
  status: 'guest', viewerSex: null, targetSex: 'male', canSwitchSex: true, requiresSexSelection: false,
} };
const memberOpenCards = { items: [], hasMore: false, audience: {
  status: 'resolved', viewerSex: 'female', targetSex: 'male', source: 'open_card', canSwitchSex: false, requiresSexSelection: false,
} };
const pendingOpenCard = { id: '00000000-0000-4000-8000-000000000018', status: 'pending', sex: 'female',
  display_nickname: '미리보기 회원', queue_position: 4, can_first_queue_boost: false };
const pendingCardResponse = { items: [pendingOpenCard] };
const expiredOpenCard = { ...pendingOpenCard, owner_user_id: 'fixture-member', status: 'expired',
  published_at: '2026-01-01T00:00:00Z', expires_at: '2026-01-02T00:00:00Z' };

async function main() {
  const { chromium } = require('./test-browser-runtime.cjs');
  const fixture = await started();
  const screenshots = fs.mkdtempSync(path.join(os.tmpdir(), 'gymtools-guest-pass-review-'));
  let browser;
  const checks = [];
  try {
    browser = await chromium.launch({ headless: true });
    for (const width of [320, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block' });
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(10_000);
        const problems = [];
        const relistRequests = [];
        let releaseCheckout;
        let mode = 'live', reads = 0, activePass = false, swipeOutcome = 'candidate', failNextSwipe = false;
        let plusStatus = 'none', memberEligible = true;
        page.on('pageerror', error => problems.push(error.message));
        await context.route('**/*', async route => {
          const req = route.request();
          const url = new URL(req.url());
          const entry = new URL(req.headers().referer || fixture.origin);
          const relist = entry.searchParams.get('fixture_open_card');
          if (url.origin === fixture.origin && relist === 'expired') {
            if (url.pathname === '/api/payments/toss/create' && req.method() === 'POST') {
              relistRequests.push(req.postDataJSON());
              await new Promise(resolve => { releaseCheckout = resolve; });
              return route.fulfill({ status: 409, json: { message: '카드 상태를 다시 확인해 주세요.' } });
            }
            if (url.pathname === myOpenCards + '/' + expiredOpenCard.id && req.method() === 'PATCH') {
              relistRequests.push(req.postDataJSON());
              return route.fulfill({ json: { message: '대기열 등록 완료' } });
            }
          }
          if (url.origin !== fixture.origin || url.pathname.startsWith('/api/payments/') ||
              (url.pathname.startsWith('/api/') && req.method() !== 'GET' && !url.pathname.startsWith('/api/analytics/'))) {
            problems.push(req.method() + ' ' + url.pathname);
            return route.abort();
          }
          if (url.pathname === API) {
            reads++;
            if (!url.search || url.search === '?benefits=1') {
              return route.fulfill({ status: mode === 'error' ? 503 : 200, json: {
                ...passStatus(), saleAvailable: mode === 'live', purchaseEligible: memberEligible,
                ownCard: relist === 'pending' ? pendingOpenCard : null,
                canPublish: activePass && relist === 'pending',
                pass: activePass ? { id: 'fixture-pass', publicationsRemaining: 3 } : null,
              } });
            }
            assert.equal(url.search, '?availability=1');
            return route.fulfill({ status: mode === 'error' ? 503 : 200, json: { saleAvailable: mode === 'live' } });
          }
          if (url.pathname === '/api/dating/1on1/contact-home-notice') return route.fulfill({ json: { matchId: MATCH } });
          if (url.pathname === '/api/dating/1on1/write-status' && swipeOutcome === 'quota') {
            return route.fulfill({ json: { activeRequestStatus: 'approved' } });
          }
          if (url.pathname === subscriptions) return route.fulfill({ json: { ...subscriptionPayload(activePass), status: plusStatus } });
          if (url.pathname === NEARBY_STATUS) return route.fulfill({ json: nearbyStatus() });
          if (url.pathname === openCards) return route.fulfill({ json: memberOpenCards });
          if (relist === 'pending' && url.pathname === '/api/dating/cards/queue-stats') {
            return route.fulfill({ json: {
              male: { slot_limit: 40, public_count: 2, pending_count: 0 },
              female: { slot_limit: 40, public_count: 40, pending_count: 24 },
            } });
          }
          if (relist) {
            if (url.pathname === myOpenCards) {
              if (relist === 'pending') return route.fulfill({ json: pendingCardResponse });
              const expired = relist === 'hidden' ? { ...expiredOpenCard, status: 'hidden' } :
                relist === 'unpublished' ? { ...expiredOpenCard, published_at: null, expires_at: null } : expiredOpenCard;
              return route.fulfill({ json: { items: [expired] } });
            }
            if (url.pathname === myPaidCard && entry.searchParams.get('fixture_paid_card') === 'active') {
              return route.fulfill({ json: { checked_at: new Date().toISOString(), card: {
                id: '00000000-0000-4000-8000-000000000019', status: 'approved', display_mode: 'instant_public',
                expires_at: new Date(Date.now() + 60 * 60_000).toISOString(),
              } } });
            }
          }
          if (url.pathname === swipe) {
            if (failNextSwipe) {
              failNextSwipe = false;
              return route.fulfill({ status: 503, json: { error: 'local candidate read failed' } });
            }
            const state = swipePayload(false, activePass);
            if (swipeOutcome === 'no-card') Object.assign(state, { canSwipe: false, candidate: null });
            if (swipeOutcome === 'empty') Object.assign(state, { candidate: null });
            if (swipeOutcome === 'quota') Object.assign(state, { canSwipe: false, remaining: 0, candidate: null });
            return route.fulfill({ json: state });
          }
          return route.continue();
        });

        const offer = page.getByRole('link', { name: /짐툴 패스\s*하루 1,000원\s*30일 30,000원/ });
        const match = page.getByRole('region', { name: '서로 수락한 1:1 매칭 안내', exact: true });
        const tabs = page.getByRole('region', { name: '매칭 서비스 선택', exact: true });
        const loadOpenCards = async saleMode => {
          mode = saleMode;
          const responsePromise = page.waitForResponse(res => new URL(res.url()).pathname === API);
          await page.goto(fixture.origin + HOME);
          const response = await responsePromise;
          assert.equal(response.status(), saleMode === 'error' ? 503 : 200);
          await match.waitFor();
          await page.waitForLoadState('networkidle');
        };

        for (const unavailable of ['paused', 'error']) {
          await loadOpenCards(unavailable);
          assert.equal(await page.locator('a[href="/dating/love-pass"]').count(), 0, unavailable + ' should not display a sales link');
        }

        activePass = true;
        await loadOpenCards('live');
        await page.waitForLoadState('networkidle');
        assert.equal(await page.getByText('하루 1,000원').count(), 0, 'existing pass holders see no price pitch');
        activePass = false;
        memberEligible = false;
        await loadOpenCards('live');
        await page.getByRole('link', { name: '대기 카드 먼저 보기', exact: true }).waitFor();
        assert.equal(await offer.count(), 0);
        memberEligible = true;
        await loadOpenCards('live');
        await offer.waitFor();
        assert.equal(await offer.count(), 1);
        assert.equal(await offer.getAttribute('href'), '/dating/love-pass');
        assert.ok(await offer.locator('svg[data-love-pass-icon]').isVisible());
        const [tabBox, matchBox, offerBox] = await Promise.all([tabs.boundingBox(), match.boundingBox(), offer.boundingBox()]);
        assert.ok(tabBox.y < matchBox.y && matchBox.y + matchBox.height <= offerBox.y, 'priority notice stays between the tabs and the offer');
        const peerHeading = page.getByRole('heading', { name: /남자 오픈카드/ });
        const headingBox = await peerHeading.boundingBox();
        assert.ok(Math.abs(offerBox.y - headingBox.y) < 58, 'offer is next to the candidate heading');
        assert.ok(offerBox.y + offerBox.height <= 844 && offerBox.height >= 44 && offerBox.width < width / 2, 'small first-screen touch target, not a banner');
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no horizontal overflow');
        await page.screenshot({path:path.join(screenshots, 'member-home-' + width + '.png')});
        await offer.focus();
        assert.equal(await offer.evaluate(node => node === document.activeElement), true);

        const beforeOneOnOne = reads;
        await tabs.getByRole('button', { name: /1대1매칭/ }).click();
        await page.getByRole('button', { name: '매칭 요청 보내기', exact: true }).waitFor();
        assert.equal(await offer.count(), 0);
        assert.equal(reads, beforeOneOnOne, '1:1 tab does not fetch the pass');

        await tabs.getByRole('button', { name: /빠른매칭/ }).click();
        const quickLink = page.getByRole('link', { name: '패스 혜택 보기', exact: true });
        await quickLink.waitFor();
        assert.equal(await quickLink.getAttribute('href'), '/dating/love-pass');
        assert.ok(await quickLink.locator('svg[data-love-pass-icon]').isVisible());
        assert.equal(await offer.count(), 0, 'only the existing small link remains in quick match');
        const plus = page.getByRole('button', { name: '빠른매칭 플러스', exact: true });
        await plus.click();
        const plusDialog = page.getByRole('dialog').filter({ hasText: '빠른매칭 플러스' });
        await plusDialog.waitFor();
        assert.ok(await plusDialog.getByRole('button', { name: /빠른매칭 플러스 30일/ }).isEnabled());
        await plusDialog.getByRole('button', { name: '빠른매칭 플러스 안내 닫기' }).click();
        assert.equal(await plusDialog.count(), 0);

        await tabs.getByRole('button', { name: /오픈카드/ }).click();
        await offer.waitFor();
        await page.waitForLoadState('networkidle');
        await offer.click();
        await page.waitForURL(fixture.origin + '/dating/love-pass');
        await page.getByRole('heading', { name: '짐툴 패스', exact: true }).waitFor();
        await page.getByRole('region',{name:'패스 구매'}).getByRole('strong').and(page.getByText('30,000원', { exact: true })).waitFor();
        assert.equal(await page.getByRole('button', { name: '짐툴 패스 구매하기' }).count(), 1);

        activePass = true;
        await page.goto(fixture.origin + QUICK);
        await page.getByRole('link', { name: '패스 이용 중', exact: true }).waitFor();
        assert.ok(await page.getByRole('link', { name: '패스 이용 중', exact: true }).locator('svg[data-love-pass-icon]').isVisible());
        assert.equal(await plus.count(), 0, 'do not upsell Plus to an active Love Pass member');
        await page.getByText(candidate.display_nickname, { exact: true }).waitFor();
        await page.waitForLoadState('networkidle');
        assert.deepEqual(problems, [], 'member entry and active Pass');

        activePass = false;
        const quickMatch = page.getByRole('region', { name: '빠른 매칭', exact: true });
        const loadQuickScenario = async (scenario) => {
          swipeOutcome = scenario;
          await page.goto(fixture.origin + QUICK + '&fixture_quick_state=' + scenario);
          // Complete the independent swipe and offer reads before replacing the
          // fixture document. WebKit reports cancelled local routes as errors.
          await page.waitForLoadState('networkidle');
          assert.deepEqual(problems, [], 'quick match: ' + scenario);
        };
        await loadQuickScenario('no-card');
        const register = quickMatch.getByRole('link', { name: '오픈카드 작성', exact: true });
        await register.waitFor();
        assert.equal(await register.count(), 1);
        assert.equal(await register.getAttribute('href'), '/dating/card/new?from=quick_match');

        await loadQuickScenario('empty');
        await quickMatch.getByRole('button', { name: '후보 다시 확인', exact: true }).waitFor();
        assert.equal(await register.count(), 0);
        assert.equal(await quickMatch.getByText(/매일 밤 12시/).count(), 0);

        await loadQuickScenario('quota');
        await quickMatch.getByText('오늘 이용 횟수를 모두 썼어요.', { exact: true }).waitFor();
        await quickMatch.getByText('매일 밤 12시(한국 시간)에 다시 채워져요.', { exact: true }).waitFor();
        await quickMatch.getByRole('button', { name: '1:1 후보 보기', exact: true }).click();
        await page.waitForURL(url => url.searchParams.get('tab') === 'one_on_one');
        await tabs.getByRole('button', { name: /1대1매칭/, pressed: true }).waitFor();
        await page.waitForLoadState('networkidle');
        assert.deepEqual(problems, []);
        await loadQuickScenario('quota');
        await quickMatch.getByRole('button', { name: '오픈카드 보기', exact: true }).click();
        await page.waitForURL(url => url.searchParams.get('tab') === 'open_cards');
        await page.getByRole('navigation', { name: '오픈카드 유료 기능' }).waitFor();
        await page.waitForLoadState('networkidle');
        assert.deepEqual(problems, []);
        await loadQuickScenario('quota');
        const exhaustedOffer = quickMatch.getByRole('button', { name: '빠른매칭 플러스 보기', exact: true });
        const quotaPass = quickMatch.getByRole('link', { name: /짐툴 패스 보기.*30일.*30,000원/ });
        await quotaPass.waitFor();
        assert.equal(await quotaPass.getAttribute('href'), PASS);
        assert.ok(await quotaPass.locator('svg[data-love-pass-icon]').isVisible());
        assert.equal(await quickLink.count(), 0);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await exhaustedOffer.waitFor();
        assert.equal(await exhaustedOffer.count(), 1);
        assert.ok((await quotaPass.boundingBox()).y < (await exhaustedOffer.boundingBox()).y);
        assert.ok((await quotaPass.boundingBox()).height >= 44);
        assert.equal(await register.count(), 0);
        if (width === 390) await page.screenshot({ path: path.join(screenshots, 'member-quota.png') });
        await quotaPass.click();
        await page.waitForURL(fixture.origin + PASS);
        await page.getByRole('button', { name: '짐툴 패스 구매하기' }).waitFor();
        for (const unavailable of ['paused', 'error', 'ineligible']) {
          mode = unavailable === 'ineligible' ? 'live' : unavailable;
          memberEligible = unavailable !== 'ineligible';
          await loadQuickScenario('quota');
          await exhaustedOffer.waitFor();
          await page.waitForLoadState('networkidle');
          assert.equal(await quotaPass.count(), 0, unavailable + ' should not display the pass');
        }
        memberEligible = true;
        for (const status of ['active', 'pending']) {
          plusStatus = status;
          await loadQuickScenario('quota');
          await quickMatch.getByText(status === 'active' ? /플러스 이용 중/ : /플러스 승인 대기/).waitFor();
          assert.equal(await quotaPass.count(), 0);
          assert.equal(await exhaustedOffer.count(), 0);
          assert.equal(await quickLink.count(), 0);
        }
        plusStatus = 'none';

        failNextSwipe = true;
        await loadQuickScenario('candidate');
        const retry = quickMatch.getByRole('button', { name: '후보 다시 불러오기', exact: true });
        await retry.waitFor();
        assert.equal(await quickMatch.getByRole('link', { name: '로그인하고 보기', exact: true }).count(), 0);
        await retry.click();
        await quickMatch.getByText(candidate.display_nickname, { exact: true }).waitFor();
        assert.ok(await quickMatch.getByRole('button', { name: '넘기기', exact: true }).isEnabled());
        assert.ok(await quickMatch.getByRole('button', { name: '라이크', exact: true }).isEnabled());
        // A retry updates the existing document, so its earlier networkidle
        // event is not evidence that the newly mounted link has resolved.
        await quickLink.waitFor();
        assert.equal(await quickLink.getAttribute('href'), PASS);
        assert.deepEqual(problems, [], 'swipe retry and pass availability');

        await page.goto(fixture.origin + HOME);
        const tools = page.getByRole('navigation', { name: '오픈카드 유료 기능' });
        const nearby = tools.getByRole('link', { name: '지역 더 보기', exact: true });
        const support = tools.getByRole('link', { name: /^지원권/ });
        await nearby.waitFor();
        await support.getByText('오늘 7회 지원 가능', { exact: true }).waitFor();
        assert.equal(await nearby.getAttribute('href'), '/dating/nearby-view');
        assert.equal(await support.getAttribute('href'), '/dating/apply-credits');
        assert.ok((await nearby.boundingBox()).height >= 44);
        assert.ok((await support.boundingBox()).height >= 44);
        const instantRegistration = page.getByRole('link', { name: /^대기 없이 등록/ });
        assert.equal(await instantRegistration.count(), 0, 'only a pending card qualifies for immediate registration');
        await page.waitForLoadState('networkidle');
        await nearby.click();
        await page.waitForURL(fixture.origin + NEARBY);
        const nearbyPass = page.getByRole('link', { name: '패스 혜택 보기', exact: true });
        await nearbyPass.waitFor();
        assert.equal(await nearbyPass.getAttribute('href'), PASS);
        await page.waitForLoadState('networkidle');
        assert.deepEqual(problems, [], 'member nearby and pass availability');

        const free = page.getByRole('button', { name: '무료 대기 등록', exact: true });
        const paid = page.getByRole('button', { name: '지금 24시간 공개 · 5,000원', exact: true });
        for (const state of ['hidden', 'unpublished', 'expired&fixture_paid_card=active', 'expired&pass=active']) {
          activePass = state.endsWith('pass=active');
          await page.goto(fixture.origin + HOME + '&fixture_open_card=' + state);
          await free.waitFor();
          await page.waitForLoadState('networkidle');
          assert.equal(await paid.count(), 0, 'no paid offer: ' + state);
        }
        activePass = false;
        await page.goto(fixture.origin + HOME + '&fixture_open_card=expired');
        await paid.waitFor();
        assert.ok((await paid.boundingBox()).height >= 44 && (await free.boundingBox()).height >= 44);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        if (width === 390) await page.screenshot({ path: path.join(screenshots, 'member-relist.png') });
        page.once('dialog', dialog => dialog.dismiss());
        await paid.click();
        assert.equal(relistRequests.length, 0, 'dismissing a confirmed purchase makes no order');
        page.once('dialog', dialog => dialog.accept());
        const checkingOut = page.waitForRequest(request => new URL(request.url()).pathname === '/api/payments/toss/create');
        await paid.click();
        await checkingOut;
        assert.ok(await free.isDisabled());
        assert.ok(await page.getByRole('button', { name: '결제 준비 중...' }).isDisabled());
        releaseCheckout();
        await page.getByRole('alert').filter({ hasText: '카드 상태를 다시 확인해 주세요.' }).waitFor();
        assert.ok(await free.isEnabled() && await paid.isEnabled());
        assert.deepEqual(relistRequests, [{ productType: 'paid_card', openCardId: expiredOpenCard.id }]);
        page.once('dialog', dialog => dialog.accept());
        const queued = page.waitForRequest(request => request.method() === 'PATCH');
        await free.click();
        await queued;
        await page.waitForLoadState('networkidle');
        assert.deepEqual(relistRequests[1], { action: 'reactivate' });
        assert.equal(relistRequests.length, 2);

        await page.goto(fixture.origin + PENDING_HOME + '&fixture_paid_card=active');
        await page.getByRole('heading', { name: '일반 오픈카드', exact: true }).waitFor();
        await page.waitForLoadState('networkidle');
        assert.equal(await instantRegistration.count(), 0, 'do not upsell a second active paid card');

        const waitingStatus = page.getByRole('region', { name: '내 오픈카드', exact: true });
        activePass = true;
        await page.goto(fixture.origin + PENDING_HOME);
        await waitingStatus.getByText(/무료 공개 예상: 24시간 이내/).waitFor();
        const included = waitingStatus.getByRole('link', { name: /패스로 24시간 공개하기/ });
        await included.waitFor();
        assert.equal(await included.getAttribute('href'), PASS);
        assert.match(await included.innerText(), /3회 남음/);
        assert.equal(await instantRegistration.count(), 0, 'use included publication before a standalone upsell');
        activePass = false;
        await page.goto(fixture.origin + PENDING_HOME);
        await waitingStatus.getByText(/무료 공개 예상: 24시간 이내/).waitFor();
        await waitingStatus.getByText(/결제 후 바로 36시간 공개/).waitFor();
        await waitingStatus.getByText('대기 중', { exact: true }).waitFor();
        await instantRegistration.waitFor();
        await page.waitForLoadState('networkidle');
        assert.deepEqual(problems, [], 'member pending card before navigation');
        assert.equal(await paid.count(), 0);
        assert.equal(await instantRegistration.count(), 1);
        assert.match(await instantRegistration.innerText(), /10,000원/);
        assert.equal(await instantRegistration.getAttribute('href'), INSTANT_REGISTRATION_HREF);
        assert.ok((await instantRegistration.boundingBox()).height >= 44);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        if (width === 390) await page.screenshot({ path: path.join(screenshots, 'member-pending-open-card.png') });
        await instantRegistration.click();
        await page.waitForURL(fixture.origin + INSTANT_REGISTRATION_HREF);
        assert.deepEqual(problems, []);
        checks.push({ width, session: 'member' });
      } finally { await context.close(); }

      const guest = await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block' });
      try {
        const page = await guest.newPage();
        page.setDefaultTimeout(10_000);
        const forbidden = [], errors = [];
        let guestHasPreview = true;
        let directPassGate = null, directPassStatus = 200;
        let nearbyGate = null;
        page.on('pageerror', error => errors.push(error.message));
        await guest.route('**/*', async route => {
          const req = route.request(), url = new URL(req.url());
          if (url.origin !== fixture.origin || url.pathname.startsWith('/api/payments/') ||
            (url.pathname.startsWith('/api/') && req.method() !== 'GET' && !url.pathname.startsWith('/api/analytics/'))) {
            forbidden.push(req.method() + ' ' + url.pathname); return route.abort();
          }
          // Unrecognized URLs in this fixture otherwise mount the signed-in
          // Home mock, even when the guest correctly follows the login link.
          if (url.pathname + url.search === QUICK_LOGIN && req.isNavigationRequest()) {
            return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<main><h1>로그인</h1></main>' });
          }
          if (url.pathname === API && url.search === '?benefits=1' && new URL(req.headers().referer || fixture.origin).pathname === PASS) {
            if (directPassGate) await directPassGate;
            return route.fulfill({ status: directPassStatus, json: directPassStatus === 200
              ? passStatus(true)
              : { error: directPassStatus === 401 ? '로그인이 필요해요.' : '패스 상태를 확인하지 못했어요.' } });
          }
          if (url.pathname === API || url.pathname === subscriptions) {
            forbidden.push(req.method() + ' ' + url.pathname + url.search + ' from ' + req.headers().referer); return route.fulfill({ json: { saleAvailable: true } });
          }
          if (url.pathname === NEARBY_STATUS) {
            if (nearbyGate) await nearbyGate;
            return route.fulfill({ json: nearbyStatus(true) });
          }
          if (url.pathname === swipe) return route.fulfill({ json: { ...swipePayload(true), candidate: guestHasPreview ? candidate : null } });
          if (url.pathname === openCards) return route.fulfill({ json: guestOpenCards });
          return route.continue();
        });
        const offer = page.locator('a[href="/dating/love-pass"]');
        const plus = page.getByRole('button', { name: /빠른매칭 플러스/ });
        await page.goto(fixture.origin + HOME + GUEST);
        await page.getByRole('link', { name: '가입하고 내 소개 쓰기', exact: true }).waitFor();
        const audiencePicker = page.getByRole('group', { name: '오픈카드 보기 설정' });
        await audiencePicker.getByRole('button', { name: '여자 카드', exact: true }).waitFor();
        assert.equal(await offer.count(), 0, 'guest cannot see paid offers on Open Cards');
        if (width === 390) await page.screenshot({ path: path.join(screenshots, 'guest-open-card.png') });

        for (const entry of ['tab-change', 'direct-url']) {
          if (entry === 'tab-change') {
            await page.getByRole('region', { name: '매칭 서비스 선택' }).getByRole('button', { name: /빠른매칭/ }).click();
          } else {
            guestHasPreview = false;
            await page.goto(fixture.origin + QUICK + GUEST);
          }
          const quickMatch = page.getByRole('region', { name: '빠른 매칭', exact: true });
          const login = quickMatch.getByRole('link', { name: '로그인하고 보기', exact: true });
          await login.waitFor();
          assert.equal(await login.count(), 1, 'single Quick Match login action even without a preview');
          assert.equal(await login.getAttribute('href'), QUICK_LOGIN);
          assert.equal(await quickMatch.getByRole('link', { name: '로그인하고 라이크', exact: true }).count(), 0);
          assert.equal(await audiencePicker.count(), 0, 'Open Card filters do not follow users across modes');
          assert.equal(await offer.count(), 0, 'guest cannot see Love Pass on Quick Match');
          assert.equal(await plus.count(), 0, 'guest cannot open Quick Plus');
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        }
        if (width === 390) await page.screenshot({ path: path.join(screenshots, 'guest-quick-match.png') });
        await page.getByRole('link', { name: '로그인하고 보기', exact: true }).click();
        await page.waitForURL(fixture.origin + QUICK_LOGIN);
        await page.getByRole('heading', { name: '로그인', exact: true }).waitFor();

        const guestPass = page.getByRole('main');
        const assertNoPassMarketing = async () => {
          assert.equal(await guestPass.getByRole('heading', { name: '짐툴 패스', exact: true }).count(), 0);
          assert.equal(await guestPass.getByText('30,000원', { exact: true }).count(), 0);
          assert.equal(await guestPass.getByText('하루 1,000원').count(), 0);
          assert.equal(await guestPass.getByText('비교 기준',{exact:true}).count(), 0);
          assert.equal(await guestPass.getByText('대기 카드 먼저 보기', { exact: true }).count(), 0);
          assert.equal(await guestPass.getByRole('button', { name: '짐툴 패스 구매하기' }).count(), 0);
        };
        let releaseDirectPass;
        directPassGate = new Promise(resolve => { releaseDirectPass = resolve; });
        try {
          await page.goto(fixture.origin + PASS + '?fixture_auth=guest');
          await guestPass.getByText('로그인 상태를 확인하는 중…', { exact: true }).waitFor();
          await assertNoPassMarketing();
        } finally {
          releaseDirectPass();
          directPassGate = null;
        }
        const directLogin = guestPass.getByRole('link', { name: '로그인하기', exact: true });
        await directLogin.waitFor();
        await assertNoPassMarketing();
        assert.equal(await directLogin.getAttribute('href'), PASS_LOGIN, 'saved link preserves its target after login');

        directPassStatus = 503;
        await page.goto(fixture.origin + PASS + '?fixture_auth=guest');
        const alert = guestPass.getByRole('alert');
        await alert.waitFor();
        assert.match(await alert.innerText(), /로그인 상태를 확인하지 못했어요\./);
        await assertNoPassMarketing();
        directPassStatus = 401;
        await alert.getByRole('button', { name: '상태 다시 확인', exact: true }).click();
        await directLogin.waitFor();
        await assertNoPassMarketing();

        // A previous member visit can survive sign-out in the tab's snapshot.
        await page.addInitScript(({ route, status }) => {
          if (location.pathname !== route) return;
          sessionStorage.setItem('dating-nearby-view:v2', JSON.stringify({
            status, cardLimit: 30, selectedProvince: '', activeSex: 'male',
            selectedTargetSex: null, items: [], scrollY: 0,
          }));
        }, { route: NEARBY, status: nearbyStatus() });
        let releaseNearby;
        nearbyGate = new Promise(resolve => { releaseNearby = resolve; });
        try {
          await page.goto(fixture.origin + NEARBY + '?fixture_auth=guest');
          await page.getByRole('heading', { name: '가까운 이상형 보기', exact: true }).waitFor();
          assert.equal(await offer.count(), 0, 'cached member snapshot does not authorize a pass link');
        } finally {
          releaseNearby();
          nearbyGate = null;
        }
        await page.getByRole('link', { name: '로그인하고 등록 상태 확인하기', exact: true }).waitFor();
        assert.equal(await offer.count(), 0, 'guest cannot see Love Pass on nearby view');

        assert.deepEqual(forbidden, [], 'guest makes no offer availability, subscription, or checkout requests');
        assert.deepEqual(errors, []);
        checks.push({ width, session: 'guest' });
      } finally { await guest.close(); }
    }
    assert.equal(fixture.writes.filter(write => !write.path.startsWith('/api/analytics/')).length, 0);
    console.log(JSON.stringify({ checks, screenshots, mockReopenCheckoutRequests: checks.filter(x => x.session === 'member').length, livePaymentRequests: 0, externalRequests: 0 }));
  } finally {
    await browser?.close();
    await fixture.close();
  }
}
async function preview() {
  const fixture = await started();
  // The shared preview server only supplies mock data. Supply this fixture's
  // offer and quick-match responses here as well when no Playwright is attached.
  const original = fixture.server.listeners('request')[0];
  fixture.server.removeListener('request', original);
  fixture.server.on('request', (req, res) => {
    const url = new URL(req.url, fixture.origin);
    if (req.method !== 'GET') {
      res.statusCode = 405; return res.end('이 화면은 확인 전용이에요.');
    }
    if (req.headers.host === new URL(fixture.origin).host) {
      const entry = new URL(req.headers.referer || url, fixture.origin);
      const guest = entry.searchParams.get('fixture_auth') === 'guest';
      const pending = !guest && entry.searchParams.get('fixture_open_card') === 'pending';
      const sex = guest && url.searchParams.get('sex') === 'female' ? 'female' : 'male';
      const expires = '2099-01-01T00:00:00.000Z';
      const card = {
        id: 'fixture-open-list-' + sex, display_nickname: sex === 'female' ? '주말러너' : '저녁산책', sex, age: 29,
        region: '서울 성동구', height_cm: sex === 'female' ? 166 : 178, job: '회사원', training_years: 3,
        strengths_text: '퇴근하고 운동하거나, 주말엔 동네 산책을 해요.', ideal_type: '편하게 대화하는 분이 좋아요.',
        image_urls: ['/fixture-photo.svg'], photo_visibility: 'blur', is_phone_verified: true, expires_at: expires, created_at: '2026-12-01T12:00:00.000Z',
      };
      const audience = guest ? guestOpenCards.audience : memberOpenCards.audience;
      const body = url.pathname === API ? (url.search === '?availability=1' ? { saleAvailable: true } : passStatus(guest))
        : url.pathname === subscriptions ? subscriptionPayload()
        : url.pathname === NEARBY_STATUS ? nearbyStatus(guest)
        : url.pathname === swipe ? { ...swipePayload(guest), candidate: { ...candidate, image_url: '/fixture-photo.svg' } }
        : url.pathname === openCards ? { items: [card], hasMore: false, audience }
        : url.pathname === myOpenCards && pending ? pendingCardResponse
        : url.pathname === '/api/dating/cards/queue-stats' ? { male: { pending_count: 0, public_count: 1, slot_limit: 45 }, female: { pending_count: 0, public_count: 1, slot_limit: 45 } }
        : url.pathname === '/api/dating/paid/list' && !guest ? { items: [{ ...card, id: 'fixture-instant', nickname: '오후커피', gender: 'M', expires_at: expires, display_mode: 'instant_public', thumbUrl: '/fixture-photo.svg' }] }
        : null;
      if (body) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        return res.end(JSON.stringify(body));
      }
    }
    return original(req, res);
  });
  console.log(JSON.stringify({ guestOpenCard: fixture.origin + HOME + GUEST, guestQuickMatch: fixture.origin + QUICK + GUEST,
    memberOpenCard: fixture.origin + HOME, memberPendingOpenCard: fixture.origin + PENDING_HOME,
    memberQuickMatch: fixture.origin + QUICK, pass: fixture.origin + PASS,
    memberNearby: fixture.origin + NEARBY, guestNearby: fixture.origin + NEARBY + '?fixture_auth=guest' }));
}

(process.argv.includes('--preview') ? preview : main)().catch(error => { console.error(error); process.exitCode = 1; });
