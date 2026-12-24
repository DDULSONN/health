/* eslint-disable @typescript-eslint/no-require-imports */
// Actual React pages in a local fake-service host. Every external request is blocked.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const webpack = require('webpack');
const root = path.resolve(__dirname, '..');
const { chromium } = require('./test-browser-runtime.cjs');
async function main() {
  const ageOnly = process.argv.includes('--age-range');
  const previewOnly = process.argv.includes('--preview');
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'gymtools-refresh-browser-'));
  const adapter = path.join(__dirname, 'fixtures/recommendation-refresh-adapters.tsx');
  await new Promise((resolve, reject) => {
    const compiler = webpack({
      mode: 'development', devtool: false,
      entry: path.join(__dirname, 'fixtures/recommendation-refresh-browser.tsx'),
      output: { path: output, filename: 'fixture.js' },
      resolve: { extensions: ['.tsx', '.ts', '.js'], fallback: { crypto: false }, alias: {
        'next/link': adapter, 'next/image': adapter, 'next/navigation': adapter,
        '@/lib/supabase/client': adapter, '@/components/DatingAdultNotice': adapter, '@': root,
      } },
      plugins: [new webpack.DefinePlugin({ 'process.env.NEXT_PUBLIC_OPENKAKAO_URL': 'undefined',
        'process.env.NEXT_PUBLIC_SAJU_VISIBLE': '"false"', 'process.env.NEXT_PUBLIC_YEAR_END_SOCKS_ENABLED': '"0"', 'process.env.NEXT_PUBLIC_INSTAGRAM_SPOTLIGHT_ENABLED': '"0"' })],
      module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: { loader: path.join(__dirname, 'fixtures/mypage-navigation-loader.cjs'), options: { renderAdminCounts: process.argv.includes('--admin-counts') } } }] },
    });
    compiler.run((error, stats) => {
      compiler.close(() => {});
      if (error || stats.hasErrors()) reject(error || Error(stats.toString({ all: false, errors: true })));
      else resolve();
    });
  });
  const cssRoot = process.env.CONTACT_CONVERSION_CSS_DIR || path.join(root, '.next/static/css');
  const css = fs.readdirSync(cssRoot).filter(name => name.endsWith('.css')).map(name => fs.readFileSync(path.join(cssRoot, name), 'utf8')).join('\n');
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'");
    if (req.url === '/fixture.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(fs.readFileSync(path.join(output, 'fixture.js'))); }
    else if (req.url === '/fixture.css') { res.setHeader('Content-Type', 'text/css'); res.end(css); }
    else if (req.url === '/fixture-photo.png') { res.setHeader('Content-Type', 'image/png'); res.end(fs.readFileSync(path.join(root, 'public/icon-192x192.png'))); }
    else if (req.url.startsWith('/api/')) { res.writeHead(500); res.end('Unmocked fixture API'); }
    else { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script></html>'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const previewUrl = origin + '/api/dating/1on1/recommendations/refresh/preview';
  // This one POST only simulates a refresh. All actual mutation routes still
  // go through the original strict context handlers below and in subtests.
  const mockPreview = (page, source, respond) => page.route(previewUrl, async route => {
    const req = route.request();
    assert.equal(req.method(), 'POST');
    assert.equal(req.url(), previewUrl);
    const payload = req.postDataJSON();
    const expected = { source_card_id: typeof source === 'function' ? source() : source };
    if (Object.hasOwn(payload, 'age_range')) {
      const { min, max } = payload.age_range;
      for (const n of [min, max]) assert.ok(n === null || (Number.isInteger(n) && n >= 19 && n <= 120));
      assert.ok(min !== null || max !== null);
      assert.ok(min === null || max === null || min <= max);
      expected.age_range = { min, max };
    }
    assert.deepEqual(payload, expected);
    return respond ? respond(route, payload) : route.fulfill({ status: 503, json: {} });
  });
  let browser, passed = 0;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    if (ageOnly || process.argv.includes('--single-candidate')) {
      passed = await require('./test-single-candidate-refresh-browser.cjs')({ browser, origin, output, mockPreview, ageOnly });
    }
    if (process.argv.includes('--single-candidate')) {
      console.log(JSON.stringify({ passed, output, productionRequests: 0 }));
      return;
    }
    if (process.argv.includes('--participation')) {
      passed = await require('./test-matching-participation-browser.cjs')({ browser, origin, output, mockPreview });
      console.log(JSON.stringify({ passed, output }));
      return;
    }
    if (process.argv.includes('--profile-state')) {
      passed = await require('./test-profile-state-browser.cjs')({ browser, origin, output });
    }
    if (process.argv.includes('--engagement')) {
      passed = await require('./test-matching-engagement-browser.cjs')({ browser, origin, output, mockPreview });
    }
    if (process.argv.includes('--hides')) {
      passed = await require('./test-candidate-hides-home-browser.cjs')({ browser, origin, output, mockPreview });
    }
    if (process.argv.includes('--availability')) {
      passed = await require('./test-candidate-availability-browser.cjs')({ browser, origin, output, mockPreview });
    }
    if (process.argv.includes('--expansion')) {
      passed = await require('./test-expansion-browser.cjs')({ browser, origin, output, mockPreview });
    }
    if (process.argv.includes('--impressions')) {
      passed = await require('./test-impressions-browser.cjs')({ browser, origin, output, mockPreview });
    }
    if (process.argv.includes('--region-notice')) {
      passed = await require('./test-recommendation-region-notice-browser.cjs')({ browser, origin, output, mockPreview });
    }
    if (process.argv.includes('--new-candidates')) {
      passed = await require('./test-recommendation-new-candidates-browser.cjs')({ browser, origin, output, mockPreview });
    }
    if (process.argv.includes('--admin-counts')) {
      passed = await require('./test-admin-active-counts-browser.cjs')({ browser, origin, output });
    }
    for (const surface of process.argv.includes('--profile-state') || process.argv.includes('--engagement') || process.argv.includes('--hides') || process.argv.includes('--availability') || process.argv.includes('--expansion') || process.argv.includes('--impressions') || process.argv.includes('--region-notice') || process.argv.includes('--new-candidates') || process.argv.includes('--admin-counts') ? [] : ['home', 'mypage']) for (const width of [360, 1280]) {
      for (const scenario of ['success', 'quota-stale', 'repeat-rotation', 'sequence-rotation', 'no-change', 'no-change-age', 'no-change-read-failure', 'read-failure', 'bad-read', 'lost-post', 'timeout-post', 'timeout-read', 'timeout-core-read', 'slow-post', 'cancel', 'escape', 'non-plus', 'legacy-plus', 'compensation', 'no-change-compensation']) {
        const filtered = scenario === 'no-change-age';
        if ((filtered && surface !== 'home') || ((ageOnly || previewOnly) && !filtered)) continue;
        if (scenario === 'timeout-core-read' && surface !== 'home') continue;
        const noChange = scenario.startsWith('no-change');
        const repeatRotation = scenario === 'repeat-rotation' || scenario === 'sequence-rotation';
        const noCharge = noChange || repeatRotation;
        const compensated = scenario.includes('compensation');
        const context = await browser.newContext({ viewport: { width, height: 844 } });
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        const errors = [], alerts = [];
        let posts = 0, recover = false, blocked = 0, quotaChecked = false;
        let releasePost;
        const postGate = new Promise(resolve => { releasePost = resolve; });
        if (scenario.startsWith('timeout-')) await page.addInitScript(() => {
          const original = window.setTimeout;
          window.setTimeout = (fn, delay, ...args) => original(fn, delay === 30000 || delay === 15000 ? 500 : delay, ...args);
        });
        const now = new Date().toISOString();
        const profile = { id: 'fixture-one', user_id: 'fixture-member', name: '검증 프로필', sex: 'female', age: 29, birth_year: 1998,
          height_cm: 165, job: '회사원', region: '서울', intro_text: '실제 회원이 아닌 로컬 테스트 프로필이에요.',
          strengths_text: '배려하는 편이에요.', preferred_partner_text: '대화가 잘 통하는 분', smoking: 'non_smoker',
          status: 'approved', created_at: now, photo_signed_urls: ['/fixture-photo.png', '/fixture-photo.png'],
          plus_expires_at: scenario === 'non-plus' ? null : '2099-01-01T00:00:00Z', plus_contact_exchange_included: scenario === 'legacy-plus' };
        page.on('pageerror', error => errors.push(error.message));
        page.on('dialog', async dialog => { alerts.push(dialog.message()); await dialog.dismiss(); });
        await context.route('**/*', async route => {
          const req = route.request(), url = new URL(req.url());
          if (url.origin !== origin) { blocked++; await route.abort(); return; }
          if (!url.pathname.startsWith('/api/')) { await route.continue(); return; }
          if (posts && !recover && scenario === 'timeout-core-read' && url.pathname === '/api/dating/1on1/matches/my') return;
          if (posts && !recover && scenario === 'timeout-read' && url.pathname === '/api/dating/1on1/recommendations/my') return;
          let body = { ok: true, items: [], cards: [], applications: [], loggedIn: true };
          if (req.method() !== 'GET') {
            assert.equal(req.method(), 'POST');
            assert.equal(url.pathname, '/api/dating/1on1/recommendations/refresh');
            const payload = req.postDataJSON();
            assert.equal(payload.source_card_id, profile.id);
            if (filtered) assert.deepEqual(payload, { source_card_id: profile.id, refresh_contract: 2, age_range: { min: 28, max: 29 } });
            else assert.equal(Object.hasOwn(payload, 'age_range'), false, 'unfiltered refresh keeps its legacy payload');
            posts++;
            if (scenario === 'slow-post' || filtered) await postGate;
            if (scenario === 'timeout-post') return;
            if (scenario === 'lost-post') { await route.abort(); return; }
            await route.fulfill({ json: { ok: true, source_card_id: profile.id, refresh_limit: 2,
              ...(filtered ? { age_range_unchanged: true } : {}),
              refresh_consumed: !noCharge, changed_candidate_count: noCharge ? 0 : 1, rotated_candidate_count: repeatRotation ? 1 : 0,
              refresh_remaining: noCharge ? 2 : 1, refresh_used_count: compensated ? 2 : noCharge ? 0 : 1,
              refresh_bonus_remaining: compensated ? noCharge ? 2 : 1 : 0, refresh_used_at: noChange ? null : now } }); return;
          }
          switch (url.pathname) {
            case '/api/dating/cards/queue-stats': body = { male: { public_count: 0, pending_count: 0, slot_limit: 45 }, female: { public_count: 0, pending_count: 0, slot_limit: 45 } }; break;
            case '/api/mypage/summary': body = { profile: { email: 'fixture@example.invalid', nickname: '검증회원', phone_verified: true,
              nickname_changed_count: 0, nickname_change_credits: 0, swipe_profile_visible: true },
              account: { is_banned: false }, isAdmin: false, weekly_win_count: 0, bodycheck_posts: [] }; break;
            case '/api/dating/1on1/my': body = { items: [profile], plus: { expires_at: profile.plus_expires_at, contact_exchange_included: profile.plus_contact_exchange_included } }; break;
            case '/api/dating/1on1/write-status': body = { canWrite: false, phoneVerified: true, writeStatus: 'approved', activeRequestStatus: 'approved' }; break;
            case '/api/dating/1on1/recommendations/my':
              if (posts && !recover && ['read-failure', 'no-change-read-failure'].includes(scenario)) { await route.fulfill({ status: 503, json: { error: '로컬 조회 실패' } }); return; }
              if (posts && !recover && scenario === 'bad-read') { await route.fulfill({ json: { items: [null] } }); return; }
              body = { items: [{ source_card_id: profile.id, source_card_status: 'approved', candidate_pool_count:30, recovery_refresh_applied:false, recommendations: [{
                ...profile, id: posts && !noChange ? 'candidate-new' : 'candidate-old', user_id: 'other', sex: 'male',
                name: posts && !noChange ? repeatRotation ? `다른 기존 후보 ${posts}` : '새 후보' : '이전 후보',
              }, ...(filtered ? [{ ...profile, id: 'outside', user_id: 'outside-user', name: '범위 밖 후보', sex: 'male', age: 30 }] : [])],
                admin_recommendations: [], favorite_candidates: [],
                refresh_limit: 2, refresh_used_count: posts && !noCharge ? 1 : 0,
                refresh_remaining: scenario === 'quota-stale' && !quotaChecked ? 0 : posts && !noCharge ? 1 : 2,
                can_refresh: scenario !== 'quota-stale' || quotaChecked,
                refresh_bonus_remaining: compensated ? posts && !noCharge ? 1 : 2 : 0,
                refresh_used_at: posts && !noChange ? now : null }] }; break;
            case '/api/dating/cards/viewer-sex': body = { status: 'resolved', viewerSex: 'female', targetSex: 'male', source: 'one_on_one', canSwitchSex: false, requiresSexSelection: false }; break;
            case '/api/dating/cards/my/swipe-status': body = { outgoing_likes: [], incoming_likes: [], summary: { incoming_pending: 0, outgoing_pending: 0 } }; break;
            case '/api/dating/cards/write-enabled': body = { enabled: true }; break;
            case '/api/dating/apply-credits/status': body = { creditsRemaining: 5 }; break;
          }
          await route.fulfill({ json: body });
        });
        const url = origin + (surface === 'home' ? '/community/dating/cards?tab=one_on_one' : '/mypage?section=matching&matching=one_on_one');
        await mockPreview(page, profile.id, filtered ? (route, { age_range: range }) => {
          if (!range) return route.fulfill({ json: { source_card_id: profile.id, fresh_count: 7, rotated_count: 0 } });
          assert.equal(range.min, 28);
          if (range.max === null) return route.fulfill({ status: 503, json: {} });
          assert.equal(range.max, 29);
          return route.fulfill({ json: { source_card_id: profile.id, fresh_count: 0, rotated_count: 1 } });
        } : undefined);
        await page.goto(url);
        const refresh = page.getByRole('button', { name: /다른 사람 더 보기 · 2회 남음/ }).first();
        try {
          if (scenario === 'quota-stale') {
            const check = page.getByRole('button', { name: '횟수 다시 확인', exact: true });
            await check.waitFor();
            assert.equal(await page.getByRole('button', { name: '다음 이용 대기', exact: true }).first().isDisabled(), true);
            quotaChecked = true;
            await check.click();
            await refresh.waitFor();
            assert.equal(posts, 0, 'checking an expired quota display is GET-only');
          }
          await refresh.waitFor();
          await page.mouse.move(0, 0);
          const accent = await refresh.evaluate(async el => {
            await new Promise(resolve => requestAnimationFrame(resolve));
            await Promise.allSettled(el.getAnimations().map(animation => animation.finished));
            return getComputedStyle(el).backgroundColor;
          });
          assert.equal(accent, 'rgb(198, 0, 53)');
          assert.equal(await page.getByRole('button', { name: /다른 사람 더 보기 · 2회 남음/ }).count(), 1);
          if (surface === 'home') {
            assert.equal(await page.locator('[data-one-on-one-primary-refresh]').getByRole('button', { name: /다른 사람 더 보기 · 2회 남음/ }).count(), 1);
            const { y, height } = await refresh.boundingBox();
            assert.ok(y >= 0 && y + height <= 844, 'the primary refresh action is visible without scrolling');
          }
          assert.equal(await refresh.getByText('다른 사람 더 보기', { exact: true }).count(), 1);
          assert.equal(await refresh.getByText('2회 남음', { exact: true }).count(), 1);
          await page.getByText('아직 새로고침이 남아 있어요 👀 어떤 분이 나올지 살펴볼까요?',{exact:true}).waitFor();
          assert.equal(posts,0,'unused hint is read-only');
          const plus = page.locator('[data-one-on-one-plus-status]').first();
          if (scenario !== 'non-plus') {
            await plus.waitFor();
            assert.equal(await plus.getAttribute('open'), null);
            assert.ok((await plus.boundingBox()).height <= 65, 'active Plus is compact');
            await plus.locator('summary').click();
            await plus.getByText(profile.plus_contact_exchange_included ? '기존 혜택으로 번호교환이 포함돼요.' : '번호교환은 별도로 결제해요.').waitFor();
            await plus.locator('summary').click();
          } else {
            assert.equal(await plus.count(), 0);
            await page.getByText('1:1 매칭 플러스', { exact: true }).first().waitFor();
          }
          assert.ok((await refresh.boundingBox()).height >= 44);
          if (width === 360 && scenario === 'success') {
            await refresh.scrollIntoViewIfNeeded();
            await page.screenshot({ path: path.join(output, surface + '-mobile-before.png') });
          }
          if (filtered) {
            const previous = page.getByText('새 후보 7명', { exact: true });
            const noFresh = page.getByText(/에 새로 보여드릴 후보가 없어요/);
            await refresh.scrollIntoViewIfNeeded();
            await previous.waitFor();
            await page.getByText('후보 보기 조건', { exact: true }).click();
            const error = page.waitForResponse(res => res.url() === previewUrl && res.status() === 503);
            await page.getByRole('spinbutton', { name: '최소 나이' }).fill('28');
            assert.equal(await previous.count(), 0, 'filter changes immediately clear the stale unfiltered estimate');
            await refresh.scrollIntoViewIfNeeded();
            await (await error).finished();
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            assert.equal(await previous.count(), 0);
            assert.equal(await noFresh.count(), 0, 'an unavailable preview is not a zero estimate');
            assert.equal(await refresh.isEnabled(), true, 'a failed preview does not block refresh');
            const max = page.getByRole('spinbutton', { name: '최대 나이' });
            await max.fill('27');
            assert.equal(await max.getAttribute('aria-invalid'), 'true');
            assert.equal(await refresh.isDisabled(), true, 'invalid range cannot trigger an unrestricted refresh');
            await max.fill('29');
            assert.equal(await refresh.isEnabled(), true);
            await refresh.scrollIntoViewIfNeeded();
            await noFresh.waitFor();
            await page.getByRole('button', { name: '나이 필터 해제', exact: true }).waitFor();
            assert.equal(await previous.count(), 0);
            assert.equal(posts, 0, 'preview and filter changes never consume a refresh');
            await page.getByText('받은 후보 2명 중 1명 표시 · 새로고침에도 이 나이대를 적용해요.', { exact: true }).waitFor();
            assert.equal(await page.getByText('범위 밖 후보', { exact: true }).count(), 0);
          }
          await refresh.evaluate(el => { el.click(); el.click(); });
          const confirmation = page.getByRole('dialog', { name: '후보를 새로고침할까요?' });
          await confirmation.waitFor();
          assert.equal(posts, 0, 'no request before explicit consent');
          assert.match((await confirmation.locator('p').innerText()).split('\n')[0], /이미 본 후보만 나오면 횟수는 그대로/);
          await confirmation.getByText(/사용 전 2회 → 이번 사용 후 1회/).waitFor();
          if (filtered) await confirmation.getByText(/설정한 나이대에 새 후보가 없으면 횟수는 그대로예요/).waitFor();
          if (compensated) await confirmation.getByText(/보상은 사용 전까지 유지되며, 사용하면 다시 충전되지 않아요/).waitFor();
          assert.equal(await confirmation.getByRole('button', { name: '취소', exact: true }).evaluate(el => document.activeElement === el), true);
          if (width === 360 && scenario === 'success') await page.screenshot({ path: path.join(output, surface + '-mobile-confirm.png') });
          if (scenario === 'cancel' || scenario === 'escape') {
            if (scenario === 'escape') await page.keyboard.press('Escape');
            else await confirmation.getByRole('button', { name: '취소', exact: true }).click();
            await confirmation.waitFor({ state: 'hidden' });
            assert.equal(posts, 0);
            assert.equal(await refresh.isEnabled(), true);
            await refresh.click();
            await confirmation.waitFor();
          }
          await confirmation.getByRole('button', { name: '새 후보 찾기', exact: true }).evaluate(el => { el.click(); el.click(); });
          await confirmation.waitFor({ state: 'hidden' });
          if (scenario === 'slow-post' || filtered) {
            const pending = page.getByRole('button', { name: '새로고침 중...' }).first();
            await pending.waitFor();
            assert.equal(await pending.isDisabled(), true);
            if (filtered) {
              assert.equal(await page.getByRole('spinbutton', { name: '최소 나이' }).isDisabled(), true);
              assert.equal(await page.getByRole('button', { name: '조건 초기화' }).isDisabled(), true);
            }
            await pending.evaluate(el => { el.click(); el.click(); });
            assert.equal(posts, 1);
            releasePost();
          }
          const needsRecovery = ['read-failure', 'no-change-read-failure', 'bad-read', 'lost-post', 'timeout-post', 'timeout-read', 'timeout-core-read'].includes(scenario);
          if (needsRecovery) {
            const recovery = page.getByRole('button', { name: '명단 다시 불러오기 · 횟수 차감 없음', exact: true });
            await recovery.waitFor();
            if (noChange) await page.getByText(/새로고침 횟수는 사용하지 않았어요/).first().waitFor();
            assert.equal(posts, 1);
            assert.ok(!alerts.some(text => text.startsWith('새로고침 1회를 사용했어요.')));
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'mobile overflow');
            if (width === 360 && scenario === 'read-failure') await page.screenshot({ path: path.join(output, surface + '-mobile-recovery.png'), fullPage: true });
            recover = true;
            await recovery.click();
          }
          await page.getByText(noChange ? '이전 후보' : repeatRotation ? '다른 기존 후보' : '새 후보', { exact: false }).first().waitFor();
          await page.getByRole('button', { name: noCharge ? /다른 사람 더 보기 · 2회 남음/ : /다른 사람 더 보기 · 1회 남음/ }).first().waitFor();
          assert.equal(posts, 1, 'GET recovery cannot consume an additional refresh');
          if (filtered) {
            await page.getByRole('status').filter({ hasText: '설정한 나이대에 새로 보여드릴 후보가 없어 횟수를 사용하지 않았어요.' }).waitFor();
            assert.equal(await page.getByText('범위 밖 후보', { exact: true }).count(), 0, 'age filter survives the canonical read');
            assert.equal(await page.getByText('이전 후보', { exact: true }).count(), 1);
            assert.equal(await refresh.isEnabled(), true);
            assert.equal(await page.getByText(/새로고침 1회를 사용했어요/).count(), 0);
          }
          if (scenario === 'sequence-rotation') {
            for (let round = 2; round <= 5; round++) {
              await page.getByRole('button', { name: /다른 사람 더 보기 · 2회 남음/ }).first().click();
              await confirmation.waitFor();
              await confirmation.getByRole('button', { name: '새 후보 찾기', exact: true }).click();
              await confirmation.waitFor({ state: 'hidden' });
              await page.getByText(`다른 기존 후보 ${round}`, { exact: false }).first().waitFor();
              assert.equal(await page.getByText(`다른 기존 후보 ${round - 1}`, { exact: false }).count(), 0);
              await page.getByRole('button', { name: /다른 사람 더 보기 · 2회 남음/ }).first().waitFor();
              assert.equal(posts, round);
            }
          }
          assert.equal(alerts.length, 0, 'no native confirm or alert dependency');
          if (!needsRecovery) await page.getByRole('status').filter({ hasText: repeatRotation ? '이전에 본 후보 중 다른 1명' : noChange ? '횟수를 사용하지 않았어요.' : '새로고침 1회를 사용했어요.' }).waitFor();
          if (!needsRecovery) assert.equal(await page.getByText('아직 새로고침이 남아 있어요 👀 어떤 분이 나올지 살펴볼까요?',{exact:true}).count(),0,'result replaces the reminder, including no-charge attempts');
          if (width === 360 && repeatRotation) {
            await page.getByRole('status').filter({ hasText: '이전에 본 후보' }).scrollIntoViewIfNeeded();
            await page.screenshot({ path: path.join(output, surface + '-mobile-repeat-rotation.png') });
          }
          assert.equal(errors.length, 0, errors.join('\n'));
          assert.equal(blocked, 0, 'unexpected external request');
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'page overflow');
          assert.ok(!(await page.locator('body').innerText()).includes('\ufffd'));
          console.log(JSON.stringify({ surface, width, scenario, posts, errors: errors.length, passed: true }));
          passed++;
        } catch (error) {
          await page.screenshot({ path: path.join(output, 'failed-' + surface + '-' + width + '-' + scenario + '.png'), fullPage: true });
          console.error(JSON.stringify({ surface, width, scenario, errors, diagnosticScreenshot: output }));
          throw error;
        } finally { releasePost(); await context.close(); }
      }
    }
    console.log(JSON.stringify({ passed, productionRequests: 0, screenshots: output }));
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
