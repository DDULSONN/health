/* eslint-disable @typescript-eslint/no-require-imports */
// Real React pages, fake local services only. No production requests or member writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const webpack = require('webpack');
const { chromium } = require('./test-browser-runtime.cjs');
const root = path.resolve(__dirname, '..');
async function main() {
  const journeyOnly = process.argv.includes('--journey');
  const polishOnly = process.argv.includes('--ui-polish');
  const resilienceOnly = process.argv.includes('--resilience');
  const duplicatesOnly = process.argv.includes('--duplicates');
  const inboxOnly = process.argv.includes('--inbox-refresh');
  const incomingOnly = process.argv.includes('--incoming');
  const incomingScenarios = ['incoming-accept', 'incoming-reject', 'incoming-failure', 'incoming-many', 'incoming-progress', 'incoming-none', 'incoming-read-error', 'incoming-missing-profile', 'incoming-review'];
  const inboxScenarios = ['inbox-delayed-open', 'inbox-revisit', 'inbox-bfcache', 'inbox-tab-return', 'inbox-retry', 'inbox-retain', 'inbox-malformed', 'inbox-timeout', 'inbox-auth'];
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'gymtools-action-copy-browser-'));
  const adapter = path.join(__dirname, 'fixtures/recommendation-refresh-adapters.tsx');
  await new Promise((resolve, reject) => {
    const compiler = webpack({ mode: 'development', devtool: false,
      entry: path.join(__dirname, 'fixtures/recommendation-refresh-browser.tsx'), output: { path: output, filename: 'fixture.js' },
      resolve: { extensions: ['.tsx', '.ts', '.js'], fallback: { crypto: false }, alias: {
        'next/link': adapter, 'next/image': adapter, 'next/navigation': adapter,
        '@/lib/supabase/client': adapter, '@/components/DatingAdultNotice': adapter, '@': root,
      } },
      plugins: [new webpack.DefinePlugin({
        'process.env.NEXT_PUBLIC_OPENKAKAO_URL': 'undefined',
        'process.env.NEXT_PUBLIC_SAJU_VISIBLE': JSON.stringify(process.env.NEXT_PUBLIC_SAJU_VISIBLE || 'false'),
        // Mirror Next's compile-time flag; the synthetic journey can opt in.
        'process.env.NEXT_PUBLIC_YEAR_END_SOCKS_ENABLED': '"0"', 'process.env.NEXT_PUBLIC_INSTAGRAM_SPOTLIGHT_ENABLED': JSON.stringify(process.env.SPOTLIGHT_JOURNEY_FIXTURE === '1' ? '1' : '0'),
      })],
      module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: path.join(__dirname, 'fixtures/mypage-navigation-loader.cjs') }] },
    });
    compiler.run((error, stats) => { compiler.close(() => {}); if (error || stats.hasErrors()) reject(error || Error(stats.toString({ all: false, errors: true }))); else resolve(); });
  });
  const cssRoot = path.join(root, '.next/static/css');
  const css = polishOnly || incomingOnly
    ? (await require('postcss')([require('@tailwindcss/postcss')({ base: root })]).process(
      fs.readFileSync(path.join(root, 'app/globals.css'), 'utf8'), { from: path.join(root, 'app/globals.css') })).css
    : fs.readdirSync(cssRoot).filter(n => n.endsWith('.css')).map(n => fs.readFileSync(path.join(cssRoot, n), 'utf8')).join('\n');
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'");
    if (req.url === '/fixture.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(fs.readFileSync(path.join(output, 'fixture.js'))); }
    else if (req.url === '/fixture.css') { res.setHeader('Content-Type', 'text/css'); res.end(css); }
    else if (req.url === '/fixture-photo.png') { res.setHeader('Content-Type', 'image/png'); res.end(fs.readFileSync(path.join(root, 'public/icon-192x192.png'))); }
    else if (req.url.startsWith('/api/')) { res.writeHead(500); res.end('Unmocked API'); }
    else { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css">' + (polishOnly ? '<header aria-label="검증용 사이트 헤더" style="height:64px;position:sticky;top:0;z-index:50;background:white;border-bottom:1px solid #f5f5f5;display:flex;align-items:center;padding:0 20px;font:700 20px sans-serif">짐툴</header>' : '') + '<div id="root"></div><script src="/fixture.js"></script></html>'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser, passed = 0;
  try {
    browser = await chromium.launch({ headless: true });
    for (const surface of (inboxOnly ? ['mypage'] : polishOnly || resilienceOnly ? ['home'] : ['home', 'mypage'])) for (const width of [320, 390, 1280]) for (const scenario of (inboxOnly ? inboxScenarios : duplicatesOnly
      ? ['duplicate', 'duplicate-active']
      : incomingOnly ? incomingScenarios
      : resilienceOnly
      ? ['resilience-outage', 'resilience-malformed', 'resilience-slow', 'resilience-timeout', 'resilience-unauthorized', 'resilience-match-error', 'resilience-profile-error', 'resilience-profile-auth', 'resilience-no-profile-closed', 'resilience-rejected-profile', 'resilience-no-profile-active', 'resilience-no-profile-empty']
      : polishOnly
      ? ['polish-incoming', 'polish-next', 'polish-final-accept', 'polish-hidden-final', 'polish-exchanged', 'polish-missing-contact',
         'polish-pending', 'polish-declined-reply', 'polish-waiting', 'polish-empty', 'polish-no-candidates', 'polish-read-error', 'polish-focused']
      : journeyOnly
      ? surface === 'home' ? ['journey-incoming', 'journey-checkout', 'journey-paid', 'journey-pending', 'journey-approved', 'journey-closed', 'journey-missing', 'journey-deleted', 'journey-profile-deleted', 'journey-status-error', 'journey-status-auth', 'journey-status-foreign', 'journey-load-error', 'journey-many'] : ['journey-shortcut', 'journey-pending', 'journey-paid']
      : [
      'success', 'failure', 'duplicate', 'duplicate-active', 'proposed', 'read-failure', 'partial-read-failure', 'additional',
      ...(surface === 'mypage' ? ['favorite', 'incoming-other-error'] : []),
      ...(surface === 'mypage' ? inboxScenarios : []),
      ...incomingScenarios,
    ])) {
      const context = await browser.newContext({ viewport: { width, height: 844 } });
      const page = await context.newPage(); page.setDefaultTimeout(12000);
      if (scenario === 'resilience-timeout' || scenario === 'inbox-timeout') await page.clock.install();
      const errors = [], alerts = [];
      let posts = 0, blocked = 0, release, matchingReads = 0;
      const responses = new Map();
      let recommendationReads = 0;
      let statusReads = 0;
      let allowStatusSuccess = false;
      let allowProfileRecovery = false;
      const missingJourney = ['journey-missing','journey-deleted','journey-profile-deleted','journey-status-error','journey-status-auth','journey-status-foreign'].includes(scenario);
      let matchListReads = 0, incomingArrived = false, failInboxRead = ['inbox-retry', 'inbox-malformed'].includes(scenario);
      const inboxCase = scenario.startsWith('inbox-');
      const noProfile = scenario.includes('no-profile') || scenario === 'resilience-rejected-profile';
      const gate = new Promise(resolve => { release = resolve; });
      const now = new Date().toISOString();
      const profile = { id: 'fixture-one', user_id: 'fixture-member', name: '검증 프로필', sex: 'female', age: 29, birth_year: 1998,
        height_cm: 165, job: '회사원', region: polishOnly ? '서울 마포구' : '서울', intro_text: '로컬 검증용 프로필입니다.', strengths_text: '배려해요.',
        preferred_partner_text: '대화가 잘 통하는 분', smoking: 'non_smoker', status: 'approved', created_at: now,
        photo_signed_urls: ['/fixture-photo.png', '/fixture-photo.png'], plus_expires_at: '2099-01-01T00:00:00Z' };
      const candidate = { ...profile, id: 'candidate-card', user_id: 'candidate-user', name: '추천상대', sex: 'male',
        intro_text: '주말에는 산책하고 맛있는 커피를 마시는 걸 좋아해요.\n'.repeat(16) + '끝까지 보이는 소개입니다.' };
      const incomingCase = scenario.startsWith('incoming-');
      const duplicateCase = scenario.startsWith('duplicate');
      const focusedId = '00000000-0000-4000-8000-000000000099';
      const focusedHref = `/community/dating/cards?tab=one_on_one&matchId=${focusedId}#selected-one-on-one-match`;
      function match(id, role, state, name, contact_exchange_status = 'none') {
        return { id, role, state, contact_exchange_status, source_card_id: role === 'source' ? profile.id : candidate.id,
          candidate_card_id: role === 'candidate' ? profile.id : candidate.id, created_at: now,
          source_card: role === 'source' ? profile : candidate, candidate_card: role === 'candidate' ? profile : candidate,
          counterparty_card: scenario === 'incoming-missing-profile' && id === 'incoming' ? null : { ...candidate, name,
            ...(scenario === 'incoming-review' && id === 'incoming' ? { region: '부산' } : {}) }, action_required: role === 'candidate' && state === 'source_selected',
          matched_at: state === 'mutual_accepted' ? now : null, contact_exchanged_at: contact_exchange_status === 'approved' ? now : null };
      }
      page.on('pageerror', error => errors.push(error.message));
      page.on('dialog', async dialog => { alerts.push(dialog.message()); await dialog.dismiss(); });
      await context.route('**/*', async route => {
        const req = route.request(), url = new URL(req.url());
        if (url.origin !== origin) { blocked++; await route.abort(); return; }
        if (!url.pathname.startsWith('/api/')) { await route.continue(); return; }
        if (req.method() === 'GET' && url.pathname.startsWith('/api/dating/1on1/')) matchingReads++;
        let body = { ok: true, items: [], cards: [], applications: [], loggedIn: true };
        if (/\/api\/dating\/1on1\/matches\/[^/]+\/status$/.test(url.pathname)) {
          assert.equal(req.method(),'GET');statusReads++;
          const title=scenario==='journey-deleted'?'상대 회원이 탈퇴했어요':scenario==='journey-profile-deleted'?'프로필이 삭제된 매칭':scenario==='journey-status-foreign'?'확인할 수 없는 매칭':'삭제된 1:1 매칭 내역';
          const status=!allowStatusSuccess&&scenario==='journey-status-error'?503:!allowStatusSuccess&&scenario==='journey-status-auth'?401:scenario==='journey-status-foreign'?404:200;
          await route.fulfill({status,json:{notice:{title,body:'현재 상태에 대한 안내입니다. 이미 받은 문자와 메일은 그대로 남을 수 있어요.'}}});return;
        }
        if (req.method() !== 'GET') {
          assert.equal(req.method(), 'POST'); posts++;
          await gate;
          if (incomingCase) {
            const second = scenario === 'incoming-progress' && posts === 2;
            const id = second ? 'more-1' : scenario === 'incoming-failure' ? 'more-0' : 'incoming';
            const reject = second || scenario === 'incoming-reject';
            assert.equal(url.pathname, '/api/dating/1on1/matches/' + id);
            assert.deepEqual(JSON.parse(req.postData()), { action: reject ? 'candidate_reject' : 'candidate_accept' });
            if (scenario !== 'incoming-failure') responses.set(id, reject ? 'candidate_rejected' : 'mutual_accepted');
          } else if (scenario === 'proposed') {
            assert.equal(url.pathname, '/api/dating/1on1/matches/proposal');
            assert.deepEqual(JSON.parse(req.postData()), { action: 'select_candidate' });
          } else {
            assert.equal(url.pathname, '/api/dating/1on1/matches/auto');
            assert.deepEqual(JSON.parse(req.postData()), { source_card_id: profile.id, candidate_card_id: candidate.id });
          }
          if (duplicateCase) {
            await route.fulfill({ status: 409, json: {
              error: '이미 진행 중인 상대예요. 기존 매칭은 그대로 유지돼요.',
              code: scenario === 'duplicate-active' ? 'CANDIDATE_PAIR_ACTIVE' : 'CANDIDATE_ALREADY_HANDLED',
            } }); return;
          }
          const failed = ['failure', 'incoming-failure'].includes(scenario);
          await route.fulfill({ status: failed ? 409 : 200, json: failed ? { error: '테스트 요청 거절' } : { ok: true, id: 'sent-match' } }); return;
        }
        switch (url.pathname) {
          case '/api/dating/cards/my/applied':
            if (scenario === 'inbox-delayed-open') await gate;
            if (scenario === 'incoming-other-error') { await route.fulfill({ status: 503, json: { error: '로컬 오픈카드 조회 실패' } }); return; }
            break;
          case '/api/dating/cards/queue-stats': body = { male: { public_count: 0, pending_count: 0, slot_limit: 45 }, female: { public_count: 0, pending_count: 0, slot_limit: 45 } }; break;
          case '/api/mypage/summary': body = { profile: { email: 'fixture@example.invalid', nickname: '검증회원', phone_verified: true, nickname_changed_count: 0, nickname_change_credits: 0, swipe_profile_visible: true }, account: { is_banned: false }, isAdmin: false, weekly_win_count: 0, bodycheck_posts: [] }; break;
          case '/api/dating/1on1/my':
            if (scenario === 'inbox-delayed-open') await gate;
            if (!allowProfileRecovery && ['resilience-profile-error', 'resilience-profile-auth'].includes(scenario)) { await route.fulfill({ status: scenario === 'resilience-profile-error' ? 503 : 401, json: {} }); return; }
            body = { items: noProfile ? (scenario === 'resilience-rejected-profile' ? [{ ...profile, status: 'rejected' }] : []) : [profile], plus: { expires_at: profile.plus_expires_at, contact_exchange_included: false } }; break;
          case '/api/dating/1on1/write-status': body = { canWrite: noProfile, phoneVerified: true, activeRequestStatus: noProfile ? null : 'approved' }; break;
          case '/api/dating/1on1/matches/my':
            matchListReads++;
            if (scenario === 'inbox-timeout' && matchListReads === 1) await gate;
            if (inboxCase && failInboxRead) {
              await route.fulfill({ status: scenario === 'inbox-malformed' ? 200 : scenario === 'inbox-auth' ? 401 : 503,
                json: scenario === 'inbox-malformed' ? { items: [null] } : { error: 'fixture failure' } }); return;
            }
            if (resilienceOnly) {
              if (scenario === 'resilience-match-error') { await route.fulfill({ status: 503, json: { error: '로컬 매칭 조회 실패' } }); return; }
              const closed = noProfile && scenario !== 'resilience-no-profile-active';
              const item = match(focusedId, 'candidate', closed ? 'admin_canceled' : 'mutual_accepted', '교환완료상대', closed ? 'canceled' : 'approved');
              item.counterparty_phone = closed ? null : '010-0000-0000';
              body = { items: scenario === 'resilience-no-profile-empty' ? [] : [item] }; break;
            }
            if (scenario === 'polish-read-error') { await route.fulfill({ status: 503, json: { error: '로컬 매칭 조회 실패' } }); return; }
            if (polishOnly) {
              const contact = scenario === 'polish-exchanged' || scenario === 'polish-missing-contact'
                ? match(focusedId, 'source', 'mutual_accepted', '연락처교환회원', 'approved') : null;
              if (contact && scenario === 'polish-exchanged') contact.counterparty_phone = '010-0000-0701';
              body = { items: scenario === 'polish-empty' ? [] : [
                ...(contact ? [contact] : []),
                ...(['polish-incoming', 'polish-no-candidates', 'polish-focused'].includes(scenario) ? [match(scenario === 'polish-focused' ? focusedId : 'incoming', 'candidate', 'source_selected', '요청한회원')] : []),
                ...(scenario === 'polish-next' ? [match(focusedId, 'source', 'mutual_accepted', '교환대기회원', 'awaiting_applicant_payment')] : []),
                ...(['polish-final-accept', 'polish-hidden-final'].includes(scenario) ? [match(focusedId, 'source', 'candidate_accepted', '수락할회원')] : []),
                ...(scenario === 'polish-hidden-final' ? [1, 2, 3].map(i =>
                  match(`00000000-0000-4000-8000-00000000000${i}`, 'source', 'mutual_accepted', `교환대기회원 ${i}`, 'awaiting_applicant_payment')) : []),
                ...(scenario === 'polish-pending' ? [match(focusedId, 'source', 'mutual_accepted', '결제대기회원', 'payment_pending_admin')] : []),
                ...(scenario === 'polish-declined-reply' ? [{ ...match(focusedId, 'source', 'mutual_accepted', '거절답장회원', 'awaiting_applicant_payment'),
                  contact_nudge: { available: true, replies_available: true, sent_by_me: { reply: { preset_key: 'not_right_now' } } } }] : []),
                match('waiting', 'source', 'source_selected', '기다리는회원'),
              ] }; break;
            }
            if (scenario === 'journey-load-error') { await route.fulfill({ status: 503, json: { error: '로컬 매칭 조회 실패' } }); return; }
            if (journeyOnly) {
              const status = { 'journey-paid': 'paid', 'journey-pending': 'payment_pending_admin', 'journey-approved': 'approved', 'journey-closed': 'canceled' }[scenario] || 'awaiting_applicant_payment';
              const state = scenario === 'journey-incoming' ? 'source_selected' : scenario === 'journey-closed' ? 'admin_canceled' : 'mutual_accepted';
              const target = match(focusedId, 'candidate', state, '알림에서찾은상대', status);
              target.counterparty_phone = status === 'approved' ? '010-0000-0000' : null;
              body = { items: [
                ...Array.from({ length: 12 }, (_, i) => match('waiting-' + i, 'source', 'source_selected', `대기회원${i}`)),
                ...(missingJourney ? [] : [target]),
              ] }; break;
            }
            if (scenario === 'incoming-read-error') { await route.fulfill({ status: 503, json: { error: '로컬 받은 요청 조회 실패' } }); return; }
            if (posts && scenario === 'read-failure') { await route.fulfill({ status: 503, json: { error: '로컬 목록 조회 실패' } }); return; }
            body = { items: [
            ...(scenario === 'incoming-none' || (['inbox-revisit', 'inbox-bfcache', 'inbox-tab-return'].includes(scenario) && !incomingArrived) ? [] : [match('incoming', 'candidate',
              responses.get('incoming') ?? 'source_selected', '요청한회원')]),
            ...(['incoming-many', 'incoming-progress', 'incoming-failure', 'incoming-review'].includes(scenario) ? Array.from({ length: 8 }, (_, i) =>
              match('more-' + i, 'candidate', responses.get('more-' + i) ?? 'source_selected', '추가요청회원' + i)) : []),
            match('waiting', 'source', 'source_selected', '기다리는회원'),
            match('complete', 'source', 'mutual_accepted', '교환완료회원', 'approved'),
            ...(scenario === 'proposed' ? [match('proposal', 'source', posts ? 'source_selected' : 'proposed', candidate.name)] : []),
          ] }; break;
          case '/api/dating/1on1/recommendations/my':
            recommendationReads++;
            if (resilienceOnly && recommendationReads === 1) {
              if (scenario === 'resilience-outage' || scenario === 'resilience-unauthorized') { await route.fulfill({ status: scenario === 'resilience-outage' ? 503 : 401, json: { error: 'Fixture unavailable' } }); return; }
              if (scenario === 'resilience-malformed') { await route.fulfill({ json: { items: [null] } }); return; }
              if (['resilience-slow', 'resilience-timeout'].includes(scenario)) await gate;
            }
            if (noProfile) { body = { items: [] }; break; }
            if (scenario === 'polish-no-candidates') { body = { items: [] }; break; }
            if (posts && ['read-failure', 'partial-read-failure'].includes(scenario)) { await route.fulfill({ status: 503, json: { error: '로컬 목록 조회 실패' } }); return; }
            body = { items: [{ source_card_id: profile.id, source_card_status: 'approved',
            recommendations: ['proposed', 'additional', 'favorite'].includes(scenario) || (posts && (scenario === 'success' || duplicateCase)) ? [] : [candidate],
            admin_recommendations: scenario === 'additional' ? [candidate] : [], favorite_candidates: scenario === 'favorite' ? [candidate] : [],
            refresh_limit: 2, refresh_remaining: 2, refresh_used_count: 0, can_refresh: true }] }; break;
          case '/api/dating/cards/viewer-sex': body = { status: 'resolved', viewerSex: 'female', targetSex: 'male', source: 'one_on_one', canSwitchSex: false, requiresSexSelection: false }; break;
          case '/api/dating/cards/my/swipe-status': body = { outgoing_likes: [], incoming_likes: [], summary: { incoming_pending: 0, outgoing_pending: 0 } }; break;
          case '/api/dating/cards/write-enabled': body = { enabled: true }; break;
          case '/api/dating/apply-credits/status': body = { creditsRemaining: 5 }; break;
        }
        await route.fulfill({ json: body }).catch(error => { if (!['resilience-timeout','inbox-timeout'].includes(scenario)) throw error; });
      });
      try {
        await page.goto(origin + (surface === 'home' ? (journeyOnly && scenario !== 'journey-many') || scenario === 'polish-focused' || (resilienceOnly && !noProfile) || scenario === 'resilience-no-profile-active' ? focusedHref : '/community/dating/cards?tab=one_on_one' : '/mypage?section=matching&match=one_on_one'));
        if (inboxCase) {
          const inbox = page.getByRole('region', { name: '받은 1:1 매칭 요청' });
          const reload = page.getByRole('button', { name: '요청 다시 확인', exact: true });
          const issue = page.getByRole('alert').filter({ hasText: /1:1 요청|로그인 상태/ });
          if (scenario === 'inbox-delayed-open') {
            await inbox.waitFor();
            assert.equal(await page.getByRole('button', {name:'수락',exact:true}).count(),1);
            assert.equal(await page.getByText('카드 상태를 확인하고 있어요.',{exact:true}).count(),1,'other data is still pending');
            assert.equal(await page.locator('#one-on-one-status').getByText(profile.name,{exact:true}).count(),0);
            const bounds=await inbox.boundingBox(); assert.ok(bounds.y < 600,'received requests are above other matching sections');
            if(width===390) await page.screenshot({path:path.join(output,'mypage-inbox-independent-mobile.png')});
            release();
          } else if (['inbox-revisit','inbox-bfcache','inbox-tab-return'].includes(scenario)) {
            await page.getByText('새로 받은 1:1 요청이 없어요.',{exact:true}).waitFor();
            const reads=matchListReads, recommendations=recommendationReads; incomingArrived=true;
            if(scenario==='inbox-tab-return') {
              await page.getByRole('tab',{name:'내 정보',exact:true}).click();
              await page.getByRole('tab',{name:'매칭',exact:true}).click();
            } else await page.evaluate(persisted=>{
              if(persisted) window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
              else { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); }
            },scenario==='inbox-bfcache');
            await inbox.waitFor();
            assert.equal(matchListReads,reads+1,'return events coalesce into a single match GET');
            assert.equal(recommendationReads,recommendations,'never consumes candidate refresh or reloads recommendations');
          } else {
            if(['inbox-retain','inbox-auth'].includes(scenario)) {
              await inbox.waitFor(); failInboxRead=true; await reload.click();
            } else if(scenario==='inbox-timeout') {
              await page.getByRole('button',{name:'확인 중',exact:true}).waitFor();
              await page.clock.runFor(15100);
            }
            await issue.waitFor();
            assert.equal(await page.getByText('새로 받은 1:1 요청이 없어요.',{exact:true}).count(),0,'read errors are not empty-success');
            assert.equal(await inbox.count(),scenario==='inbox-retain'?1:0,'retain on outage, clear on auth failure');
            failInboxRead=false; release(); await reload.click(); await inbox.waitFor();
            assert.equal(await issue.count(),0);
          }
          assert.equal(posts,0); assert.equal(blocked,0); assert.deepEqual(errors,[]);
          assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no mobile overflow');
          console.log(`PASS ${surface} ${width}px ${scenario}`); passed++; continue;
        }
        if (resilienceOnly) {
          const panel = page.locator('#one-on-one-candidates');
          const phone = panel.getByText('010-0000-0000', { exact: true });
          if (['resilience-unauthorized', 'resilience-match-error'].includes(scenario)) {
            await panel.getByRole('alert').filter({ hasText: scenario === 'resilience-unauthorized' ? '로그인 상태와 이용 권한' : '로컬 매칭 조회 실패' }).waitFor();
            assert.equal(await phone.count(), 0); assert.equal(await panel.getByRole('button', { name: '연락처 교환하기', exact: true }).count(), 0);
          } else if (scenario === 'resilience-profile-auth') {
            await panel.getByRole('alert').filter({ hasText: /로그인 상태를 다시 확인/ }).waitFor();
            assert.equal(await phone.count(), 0);
            assert.equal(await panel.getByRole('button', { name: '연락처 교환하기', exact: true }).count(), 0);
          } else if (scenario === 'resilience-profile-error') {
            await phone.waitFor();
            const retry = panel.getByRole('button', { name: '프로필 정보 다시 불러오기', exact: true });
            await retry.waitFor();
            assert.equal(await panel.getByRole('button', { name: '연락처 교환하기', exact: true }).count(), 0);
            allowProfileRecovery = true;
            await retry.click();
            await retry.waitFor({ state: 'hidden' });
            await phone.waitFor();
          } else if (noProfile) {
            if (scenario === 'resilience-rejected-profile') {
              await panel.getByRole('region', { name: '내 프로필 상태' }).getByRole('link', { name: '프로필 상태 확인', exact: true }).waitFor();
            } else {
              await panel.getByText('내 소개를 올리면 추천이 시작돼요', { exact: true }).waitFor();
              const start = panel.getByRole('link', { name: '프로필 작성하기', exact: true });
              assert.ok((await start.getAttribute('href')).startsWith('/onboarding/dating'));
            }
            assert.equal(await panel.getByText(/조건에 맞는 후보가 생기면/).count(), 0);
            assert.equal(await panel.locator('[data-one-on-one-section="profile"]').count(), 0);
            if (scenario === 'resilience-no-profile-active') await phone.waitFor();
            else assert.equal(await phone.count(), 0);
          } else {
            await phone.waitFor();
            if (['resilience-slow', 'resilience-timeout'].includes(scenario)) {
              await panel.getByText('추천 후보를 불러오는 중이에요.', { exact: true }).waitFor();
              assert.equal(await panel.getByRole('button', { name: '매칭 요청 보내기', exact: true }).count(), 0);
              if (scenario === 'resilience-slow') release();
              else await page.clock.fastForward(16000);
            }
            if (scenario !== 'resilience-slow') {
              await panel.getByRole('alert').filter({ hasText: '추천 후보를 불러오지 못했어요.' }).waitFor();
              assert.equal(await phone.count(), 1);
              await panel.getByRole('button', { name: '추천 후보 다시 불러오기 · 횟수 차감 없음', exact: true }).click();
              release();
            }
            await panel.getByRole('button', { name: '매칭 요청 보내기', exact: true }).waitFor();
            await phone.waitFor(); assert.equal(await panel.getByRole('alert').count(), 0);
            assert.equal(recommendationReads, scenario === 'resilience-slow' ? 1 : 2);
          }
          assert.equal(posts, 0, 'view and retry never create a payment, match or quota mutation');
          assert.equal(blocked, 0); assert.deepEqual(errors, []);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          if (width === 390) await page.screenshot({ path: path.join(output, scenario + '.png'), fullPage: true });
          console.log(`PASS ${surface} ${width}px ${scenario}`); passed++; continue;
        }
        if (polishOnly) {
          const shortcuts = page.getByRole('navigation', { name: '1대1 바로가기' });
          if (scenario === 'polish-read-error') {
            await page.getByRole('alert').filter({ hasText: '로컬 매칭 조회 실패' }).waitFor();
            if (await shortcuts.count()) for (const button of await shortcuts.getByRole('button').all()) assert.equal(await button.isDisabled(), true);
            assert.equal(await page.getByRole('button', { name: '매칭 요청 보내기', exact: true }).count(), 0);
          } else {
            await shortcuts.waitFor();
            const recommendations = page.locator('[data-one-on-one-section="recommendations"]'); await recommendations.waitFor();
            const initialReads = matchingReads, initialUrl = page.url();
            const mobileAction = shortcuts.locator('[data-one-on-one-mobile-action]:visible');
            const expectedAction = width < 768 ? { 'polish-incoming': 'incoming', 'polish-no-candidates': 'incoming',
              'polish-next': 'next', 'polish-final-accept': 'next', 'polish-hidden-final': 'next', 'polish-exchanged': 'exchanged' }[scenario] : undefined;
            assert.equal(await mobileAction.count(), expectedAction ? 1 : 0, 'only one mobile action is added, and none for uncertain or passive states');
            if (expectedAction) {
              assert.equal(await mobileAction.getAttribute('data-one-on-one-mobile-action'), expectedAction);
              assert.doesNotMatch(await mobileAction.innerText(), /010-|@|18,000/);
              const first = shortcuts.getByRole('button').first();
              assert.ok(await first.locator('[data-one-on-one-mobile-action]').count(), 'mobile visual hierarchy follows keyboard order');
              assert.ok((await first.boundingBox()).height >= 44);
            }
            const order = await page.locator('[data-one-on-one-section]').evaluateAll(nodes => nodes.map(n => n.dataset.oneOnOneSection));
            assert.deepEqual(order, ['incoming', 'next-steps', 'recommendations', 'profile', 'matches']);
            if (width === 390 && scenario === 'polish-incoming') { await page.evaluate(() => scrollTo(0, 0)); await page.screenshot({ path: path.join(output, 'ui-polish-top-mobile.png') }); }
            await shortcuts.getByRole('button', { name: /추천 후보/ }).click();
            assert.equal(await page.evaluate(() => document.activeElement?.dataset.oneOnOneSection), 'recommendations');
            assert.ok((await recommendations.boundingBox()).y >= 140, 'sticky tabs do not hide the target heading');
            if (scenario === 'polish-no-candidates') await recommendations.getByText(/현재 보여줄 추천 후보가 없어요/).waitFor();
            else {
              const request = recommendations.getByRole('button', { name: '매칭 요청 보내기', exact: true });
              assert.ok((await request.boundingBox()).height >= 44);
              const photos = recommendations.locator('article img[alt]:not([alt=""])');
              assert.equal(await photos.count(), 2);
              for (const photo of await photos.all()) { await photo.scrollIntoViewIfNeeded(); await page.waitForFunction(el => el.complete && el.naturalWidth > 0, await photo.elementHandle()); }
              assert.equal(await recommendations.getByText('같은 구', { exact: true }).count(), 1);
              assert.equal(await request.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(240, 0, 61)');
              if (width === 390 && scenario === 'polish-incoming') { await recommendations.evaluate(el => el.scrollIntoView({ block: 'start' })); await page.screenshot({ path: path.join(output, 'ui-polish-candidates-mobile.png') }); }
            }
            await shortcuts.getByRole('button', { name: /내 프로필/ }).focus();
            await page.keyboard.press('Enter');
            const ownProfile = page.locator('[data-one-on-one-section="profile"]');
            assert.equal(await ownProfile.evaluate(el => el.open), true);
            assert.equal(await page.evaluate(() => document.activeElement?.dataset.oneOnOneSection), 'profile');
            assert.ok((await ownProfile.boundingBox()).y >= 140);
            if (['polish-incoming', 'polish-no-candidates'].includes(scenario)) {
              await page.getByRole('region', { name: '받은 1:1 매칭 요청' }).getByRole('button', { name: /나에게 온 요청/ }).click();
              assert.equal(await page.getByRole('button', { name: '수락', exact: true }).count(), 0);
            }
            if (expectedAction) await shortcuts.getByRole('button').first().click();
            else await shortcuts.getByRole('button').nth(2).click();
            if (['polish-incoming', 'polish-no-candidates'].includes(scenario)) {
              assert.equal(await page.getByRole('button', { name: '수락', exact: true }).count(), 1, 'a shortcut reopens the collapsed inbox without accepting');
              assert.equal(await page.getByRole('button', { name: '소개 더보기' }).first().getAttribute('aria-expanded'), 'false', 'profile text is not opened by the inbox shortcut');
            }
            const target = scenario === 'polish-focused' ? '#selected-one-on-one-match'
              : ['polish-incoming', 'polish-no-candidates'].includes(scenario) ? '[data-one-on-one-section="incoming"]'
              : ['polish-next', 'polish-final-accept', 'polish-hidden-final', 'polish-declined-reply'].includes(scenario) ? '[data-one-on-one-section="next-steps"]'
              : expectedAction === 'exchanged' ? '[data-one-on-one-exchanged-target]'
              : '[data-one-on-one-section="matches"]';
            assert.equal(await page.locator(target).evaluate(el => el === document.activeElement), true);
            if (expectedAction === 'exchanged') assert.equal(await page.locator(target).getByText('010-0000-0701', { exact: true }).count(), 1);
            if (scenario === 'polish-hidden-final') {
              const list = page.locator(target);
              if (expectedAction) assert.match(await mobileAction.innerText(), /교환 안내 보기/);
              assert.equal(await list.getByText('수락할회원', { exact: true }).count(), 0);
              await list.getByRole('button', { name: /진행할 매칭 더보기/ }).click();
              assert.equal(await list.getByText('수락할회원', { exact: true }).count(), 1);
            }
            assert.equal(page.url(), initialUrl, 'shortcuts preserve the tab and existing deep link');
            assert.equal(matchingReads, initialReads, 'scroll shortcuts do not reload/consume candidates');
            for (const button of await shortcuts.getByRole('button').all()) assert.ok((await button.boundingBox()).height >= 44);
            if (width === 390 && scenario === 'polish-next') await page.screenshot({ path: path.join(output, 'ui-polish-next-steps-mobile.png') });
          }
          assert.equal(posts, 0); assert.equal(blocked, 0); assert.deepEqual(errors, []);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          console.log(`PASS ${surface} ${width}px ${scenario}`); passed++; continue;
        }
        if (journeyOnly) {
          if (surface === 'mypage' && scenario === 'journey-shortcut') {
            const shortcut = page.getByRole('region', { name: '이어서 진행할 1:1 매칭' }).getByRole('link', { name: /알림에서찾은상대/ });
            await shortcut.waitFor(); assert.equal(await shortcut.getAttribute('href'), focusedHref);
            await shortcut.click();
          }
          if (scenario === 'journey-load-error') {
            await page.getByRole('alert').filter({ hasText: '로컬 매칭 조회 실패' }).waitFor();
            assert.equal(await page.locator('#selected-one-on-one-match').count(), 0);
            assert.equal(await page.getByRole('region', { name: '이어서 진행할 1:1 매칭' }).count(), 0);
          } else if (scenario === 'journey-many') {
            const more = page.getByRole('button', { name: /진행 중 매칭 더보기/ }); await more.waitFor();
            await more.click(); await page.getByText('대기회원11', { exact: true }).waitFor();
            assert.equal(await more.count(), 0, 'all active matches reachable beyond eight');
          } else if (surface === 'mypage' && ['journey-pending', 'journey-paid'].includes(scenario)) {
            await page.getByText('결제·번호 공개 상태를 확인 중이에요.', { exact: false }).waitFor();
            assert.equal(await page.getByRole('button', { name: '연락처 교환하기', exact: true }).count(), 0);
          } else {
            const focused = page.locator('#selected-one-on-one-match'); await focused.waitFor();
            if (missingJourney) {
              if(['journey-status-error','journey-status-auth'].includes(scenario)) {
                await focused.getByText(scenario==='journey-status-error'?'1:1 상태 확인 필요':'로그인 상태를 확인해 주세요',{exact:true}).waitFor();
                allowStatusSuccess=true;
                await focused.getByRole('button',{name:'상태 다시 확인',exact:true}).click();
              }
              const title=scenario==='journey-deleted'?'상대 회원이 탈퇴했어요':scenario==='journey-profile-deleted'?'프로필이 삭제된 매칭':scenario==='journey-status-foreign'?'확인할 수 없는 매칭':'삭제된 1:1 매칭 내역';
              await focused.getByText(title,{exact:true}).waitFor();
              assert.equal(await focused.getByRole('img').count(),0);
              assert.equal(await focused.getByText('010-0000-0000').count(),0);
              assert.equal(await focused.getByRole('button').count(), 0);
              assert.ok(statusReads<=3,'StrictMode initial replay and at most one manual retry; no polling');
            } else if (scenario==='journey-closed') {
              await focused.getByText('취소된 1:1 매칭',{exact:true}).waitFor();
              assert.equal(await focused.getByRole('img').count(),0);
              assert.equal(await focused.getByRole('button').count(),0);
            } else {
              await focused.getByText('알림에서찾은상대', { exact: true }).waitFor();
              assert.equal(await focused.getByText('알림에서찾은상대', { exact: true }).count(), 1);
              if (scenario === 'journey-incoming') {
                assert.equal(await focused.getByRole('button', { name: '수락', exact: true }).count(), 1);
                assert.equal(await focused.getByRole('button', { name: '거절', exact: true }).count(), 1);
              } else if (['journey-checkout', 'journey-shortcut'].includes(scenario)) {
                await focused.getByRole('button', { name: '연락처 교환하기', exact: true }).waitFor();
                await focused.getByText('18,000원', { exact: true }).waitFor();
              } else {
                assert.equal(await focused.getByRole('button', { name: '연락처 교환하기', exact: true }).count(), 0);
                if (scenario === 'journey-approved') await focused.getByText('010-0000-0000').waitFor();
                else assert.equal(await focused.getByText('010-0000-0000').count(), 0);
              }
              const images = focused.getByRole('img');
              for (const img of await images.all()) { await img.scrollIntoViewIfNeeded(); await page.waitForFunction(el => el.complete && el.naturalWidth > 0, await img.elementHandle()); }
            }
            await focused.evaluate(el => el.scrollIntoView({ block: 'start' }));
            if (['journey-incoming', 'journey-checkout', 'journey-shortcut'].includes(scenario)) {
              const button = focused.getByRole('button', { name: scenario === 'journey-incoming' ? '수락' : '연락처 교환하기', exact: true });
              const startBox = await focused.boundingBox(), buttonBox = await button.boundingBox();
              assert.ok(buttonBox.y - startBox.y < 650, 'long introduction cannot bury the next action');
              const expand = focused.getByRole('button', { name: '소개 더보기' }); await expand.click();
              await focused.getByText('끝까지 보이는 소개입니다.', { exact: false }).last().waitFor();
              await focused.getByRole('button', { name: '소개 접기' }).click();
            }
            if (width === 390) await page.screenshot({ path: path.join(output, `${surface}-${scenario}.png`) });
            await page.reload(); await page.locator('#selected-one-on-one-match').waitFor();
            assert.ok(page.url().includes(`matchId=${focusedId}`), 'refresh preserves the selected match');
          }
          assert.equal(posts, 0, 'navigation, reload and status views never auto-accept or pay');
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          assert.equal(blocked, 0); assert.deepEqual(errors, []);
          console.log(`PASS ${surface} ${width}px ${scenario}`); passed++; continue;
        }
        if (incomingCase) {
          const inbox = page.getByRole('region', { name: '받은 1:1 매칭 요청' });
          if (scenario === 'incoming-none' || scenario === 'incoming-read-error') {
            if (scenario === 'incoming-none') await page.getByRole('button', { name: '매칭 요청 보내기', exact: true }).first().waitFor();
            else await page.getByText(/로컬 받은 요청 조회 실패|매칭 정보를 불러오지 못|일부 매칭|1:1 요청을 불러오지 못/).first().waitFor();
            assert.equal(await inbox.count(), 0, 'no false request shortcut after empty/failed read');
          } else {
            const shortcut = inbox.getByRole('button', { name: /나에게 온 요청/ }); await shortcut.waitFor();
            assert.equal(await shortcut.getAttribute('aria-expanded'), 'true', 'first requests are directly visible');
            await shortcut.click();
            assert.equal(await inbox.getByRole('button', { name: '수락', exact: true }).count(), 0, 'manually collapsed requests unmount their action buttons');
            await shortcut.click();
            if (scenario === 'incoming-missing-profile') {
              await inbox.getByText(/상대 프로필을 확인할 수 없습니다/).waitFor();
              assert.equal(await inbox.getByRole('button', { name: '수락', exact: true }).count(), 0);
              assert.equal(await inbox.getByRole('button', { name: '거절', exact: true }).count(), 0);
            } else await inbox.getByText('내 수락 대기', { exact: true }).first().waitFor();
            // Source-selected sent requests and already mutual matches never appear in this inbox.
            assert.equal(await inbox.getByText('기다리는회원', { exact: true }).count(), 0);
            assert.equal(await inbox.getByText('교환완료회원', { exact: true }).count(), 0);
            const tiles = inbox.locator('button[aria-current]');
            const details = inbox.getByRole('group', { name: /상세 프로필/ });
            const later = inbox.getByRole('button', { name: '나중에', exact: true });
            const previous = inbox.getByRole('button', { name: '이전 요청', exact: true });
            const next = inbox.getByRole('button', { name: '다음 요청', exact: true });
            if (scenario === 'incoming-review') {
              assert.match(await details.innerText(), /요청한회원/);
              const nearby = inbox.getByRole('button', { name: '가까운 지역순' });
              await nearby.click();
              assert.equal(await nearby.getAttribute('aria-pressed'), 'true');
              assert.match(await details.innerText(), /추가요청회원0/);
              await later.click();
              await inbox.getByRole('button', { name: '나중에 볼 요청 1건 보기' }).waitFor();
              await page.reload();
              await inbox.getByRole('button', { name: '나중에 볼 요청 1건 보기' }).click();
              assert.match(await details.innerText(), /추가요청회원0/);
              await inbox.getByRole('button', { name: '안 본 요청 보기' }).click();
              assert.doesNotMatch(await details.innerText(), /추가요청회원0/);
              assert.equal(await inbox.getByRole('button', { name: '수락', exact: true }).count(), 1);
            } else if (scenario === 'incoming-many') {
              assert.equal(await tiles.count(), 3);
              assert.equal(await tiles.locator('img').count(), 3);
              assert.match(await tiles.first().innerText(), /29세 · 서울/);
              assert.match(await tiles.first().innerText(), /회사원/);
              assert.equal(await inbox.getByRole('button', { name: '수락', exact: true }).count(), 1);
              if (width === 390) {
                await inbox.evaluate(el => el.scrollIntoView({ block: 'start' }));
                await page.evaluate(() => window.scrollBy(0, -120));
                await page.screenshot({ path: path.join(output, `${surface}-incoming-mobile.png`) });
              }
              assert.equal(await previous.isDisabled(), true);
              assert.ok((await next.boundingBox()).height >= 44);
              await tiles.nth(2).click();
              const anchor = (await details.boundingBox()).y;
              await next.click();
              assert.match(await details.innerText(), /추가요청회원2/);
              assert.ok(await details.evaluate(el => el === document.activeElement));
              assert.ok(Math.abs((await details.boundingBox()).y - anchor) <= 1, 'opening a new thumbnail row keeps the profile in place');
              assert.equal(await tiles.nth(3).getAttribute('aria-current'), 'true');
              await previous.click();
              assert.match(await details.innerText(), /추가요청회원1/);
              await inbox.getByRole('button', { name: /받은 요청 더보기/ }).click();
              assert.equal(await tiles.count(), 6);
              await inbox.getByRole('button', { name: /받은 요청 더보기/ }).click();
              assert.equal(await tiles.count(), 9, 'all requests remain reachable beyond the old 8-item limit');
              assert.equal(await inbox.getByRole('button', { name: /받은 요청 더보기/ }).count(), 0);
              await tiles.last().press('Enter');
              assert.match(await details.innerText(), /추가요청회원7/);
              assert.equal(await next.isDisabled(), true);
              await inbox.getByRole('button', { name: '목록으로' }).click();
              assert.ok(await tiles.last().evaluate(el => el === document.activeElement), 'return to the selected tile, not the first row');
              await tiles.last().press('Enter');
              assert.ok(await details.evaluate(el => el === document.activeElement));
              await later.click();
              assert.equal(await tiles.count(), 9);
              assert.match(await details.innerText(), /요청한회원/);
              await inbox.getByRole('button', { name: '나중에 볼 요청 1건 보기' }).click();
              assert.match(await details.innerText(), /추가요청회원7/);
              assert.equal(await inbox.getByRole('button', { name: '수락', exact: true }).count(), 1);
            } else if (!['incoming-missing-profile', 'incoming-other-error'].includes(scenario)) {
              if (scenario === 'incoming-progress') {
                await tiles.nth(1).click(); await later.click();
                assert.match(await details.innerText(), /추가요청회원1/);
                await tiles.first().click();
              } else if (scenario === 'incoming-failure') {
                await next.click();
                assert.match(await details.innerText(), /추가요청회원0/);
              } else if (scenario === 'incoming-accept') {
                await later.click();
                assert.equal(await details.count(), 0);
                const resume = inbox.getByRole('button', { name: '미룬 요청 1건 다시 보기' });
                assert.ok(await resume.evaluate(el => el === document.activeElement));
                await resume.click();
                assert.ok(await details.evaluate(el => el === document.activeElement));
                await later.click();
                await tiles.first().click();
              }
              assert.equal(posts, 0, 'review and defer never send a response');
              const action = inbox.getByRole('button', { name: scenario === 'incoming-reject' ? '거절' : '수락', exact: true }).first();
              await action.click();
              const busy = inbox.getByRole('button', { name: '처리 중...', exact: true }); await busy.waitFor();
              assert.equal(await busy.isDisabled(), true);
              assert.equal(await later.isDisabled(), true);
              assert.equal(await tiles.first().isDisabled(), true);
              if (scenario === 'incoming-progress') {
                assert.equal(await next.isDisabled(), true);
                assert.equal(await inbox.getByRole('button', { name: '나중에 볼 요청 1건 보기' }).isDisabled(), true);
              }
              assert.equal(await inbox.getByRole('button', { name: '거절', exact: true }).isDisabled(), true);
              // A synthetic second click must still be ignored while the real request is in flight.
              await busy.evaluate(el => el.click()); assert.equal(posts, 1);
              release();
              if (scenario === 'incoming-progress') {
                await inbox.getByRole('group', { name: '추가요청회원1 상세 프로필' }).waitFor();
                assert.equal(await tiles.count(), 3);
                assert.match(await shortcut.innerText(), /8건/);
                assert.equal(await inbox.getByRole('button', { name: '수락', exact: true }).count(), 1);
                assert.equal(posts, 1, 'advancing after success does not submit another decision');
                assert.ok(await details.evaluate(el => el === document.activeElement));
                await inbox.getByRole('button', { name: '거절', exact: true }).click();
                await inbox.getByRole('group', { name: '추가요청회원2 상세 프로필' }).waitFor();
                assert.match(await shortcut.innerText(), /7건/);
              } else if (scenario === 'incoming-failure') {
                await inbox.getByRole('button', { name: '수락', exact: true }).waitFor();
                assert.equal(alerts.length, 1);
                assert.equal(await shortcut.getAttribute('aria-expanded'), 'true');
                assert.match(await details.innerText(), /추가요청회원0/, 'failed action keeps the same profile ready for retry');
                assert.equal(await next.isEnabled(), true);
              } else {
                await inbox.waitFor({ state: 'hidden' });
              }
            }
          }
          assert.equal(posts, scenario === 'incoming-progress' ? 2 : ['incoming-accept', 'incoming-reject', 'incoming-failure'].includes(scenario) ? 1 : 0);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'inbox fits mobile width');
          assert.equal(blocked, 0); assert.deepEqual(errors, []);
          console.log(`PASS ${surface} ${width}px ${scenario}`); passed++;
          continue;
        }
        const button = page.getByRole('button', { name: '매칭 요청 보내기', exact: true }).first(); await button.waitFor();
        const summary = page.locator('[data-profile-summary]').filter({ has: button }).first();
        const expand = summary.getByRole('button', { name: '소개 더보기' }); await expand.waitFor();
        assert.equal(await expand.getAttribute('aria-expanded'), 'false');
        const previewSize = await summary.locator(':scope > p').evaluate(el => ({ height: el.getBoundingClientRect().height, lineHeight: parseFloat(getComputedStyle(el).lineHeight) }));
        assert.ok(previewSize.height <= previewSize.lineHeight * 2 + 1, 'long intro initially takes at most two lines');
        await expand.click();
        assert.equal(await summary.getByText('끝까지 보이는 소개입니다.', { exact: false }).count(), 1, 'expanded introduction appears once, without repeating the preview');
        const detail = summary.locator('div[id]').last(); assert.equal(await detail.isVisible(), true);
        await summary.getByRole('button', { name: '소개 접기' }).click(); assert.equal(await detail.isVisible(), false);
        assert.equal(posts, 0, 'expanding text never sends a request');
        await button.scrollIntoViewIfNeeded();
        const images = summary.locator('img');
        assert.ok(await images.count() > 0, 'photos remain outside the folded introduction');
        for (const img of await images.all()) {
          await img.scrollIntoViewIfNeeded();
          await page.waitForFunction(el => el.complete && el.naturalWidth > 0, await img.elementHandle(), { timeout: 5000 });
          assert.ok(await img.evaluate(el => el.naturalWidth > 0));
        }
        if (width === 390 && scenario === 'success') {
          await summary.scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(output, `${surface}-compact-mobile.png`) });
        }
        assert.equal(await page.getByRole('button', { name: /나에게 온 요청/ }).getAttribute('aria-expanded'), 'true');
        await page.getByText('내 수락 대기', { exact: true }).first().waitFor();
        await page.getByText('상대 응답 대기', { exact: true }).first().waitFor();
        assert.equal(await page.getByText('확인 필요', { exact: true }).count(), 0);
        await button.click();
        const sending = page.getByRole('button', { name: '요청 보내는 중...', exact: true }).first(); await sending.waitFor();
        assert.equal(await sending.isDisabled(), true);
        assert.equal(await page.getByRole('status').filter({ hasText: '매칭 요청을 보냈어요.' }).count(), 0, 'no premature success');
        release();
        if (duplicateCase) {
          const notice = page.getByRole('status').filter({ hasText: '기존 매칭은 그대로 유지돼요.' }); await notice.waitFor();
          await button.waitFor({ state: 'hidden' });
          assert.ok(recommendationReads >= 2, 'stale candidates are reloaded without sending a second request');
          assert.equal(alerts.length, 0);
          assert.equal(await page.getByRole('status').filter({ hasText: '매칭 요청을 보냈어요.' }).count(), 0, 'duplicate is not reported as a new request');
          assert.ok(await page.getByText('상대 응답 대기', { exact: true }).count() > 0, 'existing pending match remains');
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'duplicate notice fits narrow screens');
          if (width === 390) await page.screenshot({ path: path.join(output, `${surface}-${scenario}-mobile.png`) });
          await page.getByRole('button', { name: '요청 전송 안내 닫기' }).click(); await notice.waitFor({ state: 'hidden' });
        } else if (scenario === 'failure') {
          await button.waitFor(); assert.equal(alerts.length, 1);
          assert.equal(await page.getByRole('status').filter({ hasText: '매칭 요청을 보냈어요.' }).count(), 0);
        } else {
          const notice = page.getByRole('status').filter({ hasText: '추천상대님에게 매칭 요청을 보냈어요.' }); await notice.waitFor();
          if (scenario === 'read-failure') {
            await page.getByText(surface === 'home' ? /로컬 목록 조회 실패/ : /다시 요청하지 말고 화면을 새로고침/).first().waitFor();
          }
          assert.equal(alerts.length, 0);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow');
          if (width === 360) await page.screenshot({ path: path.join(output, `${surface}-${scenario}-mobile.png`) });
          await page.getByRole('button', { name: '요청 전송 안내 닫기' }).click(); await notice.waitFor({ state: 'hidden' });
        }
        assert.equal(posts, 1); assert.equal(blocked, 0); assert.deepEqual(errors, []);
        console.log(`PASS ${surface} ${width}px ${scenario}`); passed++;
      } catch (error) {
        await page.screenshot({ path: path.join(output, `failure-${surface}-${width}-${scenario}.png`), fullPage: true }); throw error;
      } finally { release(); await context.close(); }
    }
    console.log(`PASS: ${passed} browser cases. Evidence: ${output}`);
  } finally { if (browser) await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
