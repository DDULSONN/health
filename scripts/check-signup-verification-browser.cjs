/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict'), path = require('node:path');
const { chromium } = require('./test-browser-runtime.cjs');
const { startPreview } = require('./preview-signup-verification.cjs');
const EMAIL = 'signup-test@example.invalid', KEY = 'gymtools:pending-email-signup:v1';
const confirmed = { id: 'fake-member', email: EMAIL, email_confirmed_at: '2026-10-01', identities: [{}] };
const sleepGate = () => { let release; const promise = new Promise(resolve => { release = resolve; }); return { promise, release }; };
(async () => {
  const { origin, server, output } = await startPreview(); let browser, passed = 0;
  try {
    browser = await chromium.launch({ headless: true });
    async function fixture({ width = 390, pending = false, storage = '', state = {}, entry = '/signup' } = {}) {
      const context = await browser.newContext({ viewport: { width, height: 844 } });
      const page = await context.newPage(); page.setDefaultTimeout(10000);
      const errors = [], calls = [], config = { user: null, ...state };
      page.on('pageerror', e => errors.push(e.message));
      await page.clock.install();
      await context.addInitScript(({ pending, storage, email, key }) => {
        if (pending && !sessionStorage.getItem(key)) sessionStorage.setItem(key, JSON.stringify({
          email, referralCode: 'ABCDEFGH', createdAt: Date.now() - 70000, resendAvailableAt: Date.now() - 1,
        }));
        if (storage === 'blocked') for (const kind of ['localStorage', 'sessionStorage']) Object.defineProperty(window, kind, { configurable: true, get() { throw Error('storage denied'); } });
        if (storage === 'quota') Storage.prototype.setItem = () => { throw Error('quota exceeded'); };
      }, { pending, storage, email: EMAIL, key: KEY });
      await context.route('**/*', async route => {
        const req = route.request(), url = new URL(req.url());
        assert.equal(url.origin, origin, 'No external auth, mail, SMS or production requests');
        if (url.pathname.startsWith('/__fixture/auth/')) {
          const action = url.pathname.split('/').at(-1), body = req.postData() ? req.postDataJSON() : null;
          calls.push({ action, body });
          if (action === 'user' && config.firstRead && calls.filter(c => c.action === 'user').length === 1) {
            const user = config.user;
            await config.firstRead.promise;
            return route.fulfill({ json: { data: { user }, error: null } });
          }
          if (config[action + 'Gate']) await config[action + 'Gate'].promise;
          if (config[action + 'Abort']) return route.abort();
          if (action === 'user') return route.fulfill({ json: { data: { user: config.user }, error: config.userError ?? null } });
          if (action === 'signup') return route.fulfill({ json: config.signupResult ?? { data: { user: { ...confirmed, email_confirmed_at: null }, session: null }, error: null } });
          if (action === 'resend') return route.fulfill({ json: { error: config.resendError ?? null } });
          if (action === 'oauth') return route.fulfill({ json: { error: config.oauthError ?? null } });
          throw Error('Unexpected mock auth action: ' + action);
        }
        if (url.pathname.startsWith('/api/')) {
          calls.push({
            action: url.pathname, body: req.postData() ? req.postDataJSON() : null,
            measurement: req.headers()['x-gym-signup-measurement'],
            metaRegistration: req.headers()['x-gym-meta-registration'],
          });
          if (url.pathname === '/api/referrals/validate') {
            if (config.referralGate) await config.referralGate.promise;
            return route.fulfill({ json: { valid: config.referralValid !== false } });
          }
          if (url.pathname === '/api/signup/email-marketing') {
            if (config.consentAbort || (config.consentRecordAbort && req.postDataJSON().action === 'record')) return route.abort();
            return route.fulfill({ json: { token: 'fixture-consent-' + req.postDataJSON().consented } });
          }
          if (url.pathname === '/api/referrals/claim') return route.fulfill({ status: 503, json: { error: 'fixture unavailable' } });
          throw Error('Unexpected API request: ' + url.pathname);
        }
        assert.equal(req.method(), 'GET'); return route.continue();
      });
      await page.goto(origin + entry);
      return { context, page, config, calls, errors, count: action => calls.filter(c => c.action === action).length };
    }
    async function run(name, options, test) {
      const f = await fixture(options);
      try { await test(f); assert.deepEqual(f.errors, []); passed++; console.log('PASS ' + name); }
      catch (error) { console.error('FAIL ' + name, { actions: f.calls.map(c => c.action), screen: await f.page.locator('body').innerText() }); throw error; }
      finally { Object.values(f.config).forEach(v => v?.release?.()); await f.context.close(); }
    }
    async function fill(page) {
      await page.getByRole('button', { name: '이메일로 가입하기', exact: true }).click();
      for (const [id, value] of [['email', EMAIL], ['nickname', '가입테스트'], ['password', 'test-password-123'], ['password-confirm', 'test-password-123']]) await page.locator('#signup-' + id).fill(value);
    }
    const submit = page => page.getByRole('button', { name: '이메일로 회원가입', exact: true }).click();
    const ready = page => page.getByRole('button', { name: '인증했어요 · 계속하기', exact: true }).waitFor();
    const marketing = page => page.getByRole('checkbox', { name: /이메일 광고성 정보 수신 동의/ });
    const measurement = page => page.getByRole('checkbox', { name: '[선택] 광고 효과 측정 동의', exact: true });
    const metaChoice = page => page.getByRole('checkbox', { name: '[선택] Meta 가입 전환 측정 동의', exact: true });
    await run('email, internal measurement and Meta choices are independent before signup', { width: 320 }, async ({ page, calls }) => {
      const states = async () => [await marketing(page).isChecked(), await measurement(page).isChecked(), await metaChoice(page).isChecked()];
      assert.equal(await page.getByRole('checkbox').count(), 3);
      assert.deepEqual(await states(), [false, false, false]);
      assert.equal(await metaChoice(page).evaluate(el => el.required), false);
      await page.getByText('보기', { exact: true }).click();
      await page.getByText('접기', { exact: true }).click();
      const notice = page.locator('#meta-registration-detail');
      assert.equal(await notice.isVisible(), false);
      await page.getByRole('button', { name: '자세히', exact: true }).click();
      assert.equal(await notice.isVisible(), true);
      assert.match(await notice.innerText(), /Meta Platforms, Inc\. \(미국\)/);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.getByRole('button', { name: '닫기', exact: true }).click();
      assert.equal(await notice.isVisible(), false);
      assert.deepEqual(await states(), [false, false, false]);
      await measurement(page).check();
      assert.deepEqual(await states(), [false, true, false]);
      await marketing(page).check();
      assert.deepEqual(await states(), [true, true, false]);
      await metaChoice(page).check();
      assert.deepEqual(await states(), [true, true, true]);
      await measurement(page).uncheck();
      assert.deepEqual(await states(), [true, false, true]);
      await marketing(page).uncheck();
      assert.deepEqual(await states(), [false, false, true]);
      await metaChoice(page).uncheck();
      assert.deepEqual(await states(), [false, false, false]);
      assert.equal(calls.filter(c => c.action === '/api/signup/email-marketing').length, 0);
    });
    for (const [email, internal, meta] of [[false, false, true], [true, true, false], [true, true, true]]) {
      await run('only selected signup headers are sent, choices ' + [email, internal, meta].join('/'), {}, async f => {
        await fill(f.page);
        await marketing(f.page).setChecked(email);
        await measurement(f.page).setChecked(internal);
        await metaChoice(f.page).check();
        if (!meta) await metaChoice(f.page).uncheck();
        await submit(f.page); await ready(f.page);
        const requests = f.calls.filter(c => c.action === '/api/signup/email-marketing');
        assert.equal(requests.length, 1);
        assert.deepEqual(requests[0].body, { action: 'prepare', consented: email, provider: 'email', email: EMAIL });
        assert.equal(requests[0].measurement, internal ? 'signup-v1' : undefined);
        assert.equal(requests[0].metaRegistration, meta ? 'meta-registration-v1' : undefined);
        assert.doesNotMatch(JSON.stringify(f.calls.find(c => c.action === 'signup').body), /meta-registration|signup-v1/);
      });
    }
    for (const [width, storage] of [[320, 'blocked'], [390, 'quota'], [1280, '']]) {
      await run(`signup remains successful with ${storage || 'normal'} storage at ${width}px`, { width, storage }, async f => {
        await fill(f.page);
        assert.equal(await marketing(f.page).isChecked(), false);
        assert.equal(await measurement(f.page).isChecked(), false);
        assert.equal(await metaChoice(f.page).isChecked(), false);
        await submit(f.page); await ready(f.page);
        const preparation = f.calls.find(c => c.action === '/api/signup/email-marketing');
        assert.equal(preparation.metaRegistration, undefined);
        assert.equal(preparation.measurement, undefined);
        assert.equal(f.count('signup'), 1); assert.equal(f.count('resend'), 0);
        await f.page.getByText(EMAIL, { exact: true }).waitFor();
        assert.ok(await f.page.getByRole('button', { name: /초 후 다시 보내기/ }).isDisabled());
        assert.equal(await f.page.getByRole('alert').count(), 0);
        assert.ok(await f.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.equal(await f.page.evaluate(() => window.fixtureRedirect), undefined);
        const payload = f.calls.find(c => c.action === 'signup').body;
        assert.equal(payload.options.data.nickname, '가입테스트');
        assert.equal(payload.options.data.signup_email_consent_token, 'fixture-consent-false');
        assert.equal(new URL(payload.options.emailRedirectTo).searchParams.get('next'), '/onboarding/dating');
        await f.page.screenshot({ path: path.join(output, `signup-waiting-${width}.png`), fullPage: true });
      });
    }
    const friendBack = '/s/' + 'z'.repeat(43) + '#candidate-00000000-0000-4000-8000-000000000001';
    const apply = '/community/dating/cards/00000000-0000-4000-8000-000000000071/apply?from=nearby';
    const quick = '/community/dating/cards?tab=quick_match';
    await run('return during a stale initial check rechecks once and keeps the destination',
      { entry: '/signup?next=' + encodeURIComponent(quick), pending: true, state: { firstRead: sleepGate() } }, async f => {
        await f.page.getByRole('button', { name: '인증 확인 중...' }).waitFor();
        assert.equal(f.count('user'), 1);
        f.config.user = confirmed;
        await f.page.evaluate(() => {
          window.dispatchEvent(new Event('focus'));
          document.dispatchEvent(new Event('visibilitychange'));
        });
        assert.equal(f.count('user'), 1);
        f.config.firstRead.release();
        await f.page.waitForFunction(() => window.fixtureRedirect?.startsWith('/phone-verification?'));
        assert.equal(new URL(await f.page.evaluate(() => window.fixtureRedirect), origin).searchParams.get('next'), quick);
        assert.equal(f.count('user'), 2);
        assert.equal(f.count('resend'), 0);
      });
    await run('verification on another device keeps the phone gate before applying', { entry: '/signup?next=' + encodeURIComponent(apply), pending: true }, async f => {
      await ready(f.page); await f.page.getByRole('button', { name: '인증했어요 · 계속하기' }).click();
      await f.page.waitForFunction(() => window.fixtureRedirect?.startsWith('/login?'));
      const login = new URL(await f.page.evaluate(() => window.fixtureRedirect), origin);
      assert.equal(login.searchParams.get('next'), '/phone-verification?next=' + encodeURIComponent(apply));
      assert.equal(login.searchParams.has('email'), false);
    });
    const detail = apply.split('/apply')[0];
    for (const next of [apply, quick, detail, detail.replace('/community/dating/cards/', '/dating/paid/')]) {
      await run('email signup and phone gate preserve ' + next, { width: 320, entry: '/signup?next=' + encodeURIComponent(next) }, async f => {
        await fill(f.page); await submit(f.page); await ready(f.page);
        assert.equal(new URL(f.calls.find(c => c.action === 'signup').body.options.emailRedirectTo).searchParams.get('next'), next);
        await f.page.reload(); await ready(f.page);
        f.config.user = confirmed;
        await f.page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await f.page.waitForFunction(() => window.fixtureRedirect?.startsWith('/phone-verification?'));
        assert.equal(new URL(await f.page.evaluate(() => window.fixtureRedirect), origin).searchParams.get('next'), next);
      });
    }
    const oneOnOneSignup = '/signup?target=one_on_one';
    const oneOnOneNext = '/onboarding/dating?target=one_on_one';
    await run('1:1 email signup, resend and phone verification preserve the selected service', { entry: oneOnOneSignup }, async f => {
      await fill(f.page); await submit(f.page); await ready(f.page);
      assert.equal(new URL(f.calls.find(c => c.action === 'signup').body.options.emailRedirectTo).searchParams.get('next'), oneOnOneNext);
      await f.page.reload(); await ready(f.page);
      await f.page.clock.fastForward(61000);
      await f.page.getByRole('button', { name: '인증 메일 다시 보내기', exact: true }).click();
      await f.page.getByText(/인증 메일을 다시 보냈어요/).waitFor();
      assert.equal(new URL(f.calls.find(c => c.action === 'resend').body.options.emailRedirectTo).searchParams.get('next'), oneOnOneNext);
      f.config.user = confirmed;
      await f.page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await f.page.waitForFunction(() => window.fixtureRedirect?.startsWith('/phone-verification?'));
      assert.equal(new URL(await f.page.evaluate(() => window.fixtureRedirect), origin).searchParams.get('next'), oneOnOneNext);
    });
    for (const [provider, entry, expected] of [
      ['Google', oneOnOneSignup, oneOnOneNext],
      ['Apple', oneOnOneSignup, oneOnOneNext],
      ['Google', oneOnOneSignup + '&share_return=' + encodeURIComponent(friendBack), friendBack],
      ['Google', '/signup?next=' + encodeURIComponent(quick), quick],
      ['Apple', '/signup?next=' + encodeURIComponent(apply) + '&share_return=' + encodeURIComponent(friendBack), friendBack],
      ['Apple', '/signup?next=' + encodeURIComponent(apply + '&redirect=//evil.invalid'), '/onboarding/dating'],
      ['Apple', '/signup?target=https://example.invalid&next=/other', '/onboarding/dating'],
    ]) {
      await run(provider + ' signup returns to ' + expected, { entry }, async f => {
        await Promise.all([
          f.page.waitForResponse(r => r.url().includes('/__fixture/auth/oauth')),
          f.page.getByRole('button', { name: provider + '로 계속하기', exact: true }).click(),
        ]);
        const payload = f.calls.find(c => c.action === 'oauth').body;
        assert.equal(payload.provider, provider.toLowerCase());
        assert.equal(new URL(payload.options.redirectTo).searchParams.get('next'), expected);
      });
    }
    await run('shared profile email signup and confirmed return preserve link, never force onboarding', { entry: '/signup?share_return='+encodeURIComponent(friendBack) }, async f => {
      await fill(f.page); await submit(f.page); await ready(f.page);
      assert.equal(new URL(f.calls.find(c=>c.action==='signup').body.options.emailRedirectTo).searchParams.get('next'),friendBack);
      f.config.user=confirmed;await f.page.evaluate(()=>window.dispatchEvent(new Event('focus')));
      await f.page.waitForFunction(()=>window.fixtureRedirect?.startsWith('/phone-verification?'));
      assert.equal(new URL(await f.page.evaluate(()=>window.fixtureRedirect),origin).searchParams.get('next'),friendBack);
    });
    await run('shared profile OAuth preserves exact link', { entry: '/signup?share_return='+encodeURIComponent(friendBack) }, async f => {
      await Promise.all([f.page.waitForResponse(r=>r.url().includes('/__fixture/auth/oauth')),f.page.getByRole('button',{name:'Google로 계속하기',exact:true}).click()]);
      assert.equal(new URL(f.calls.find(c=>c.action==='oauth').body.options.redirectTo).searchParams.get('next'),friendBack);
    });
    await run('double submit and competing OAuth while referral validation is pending', {}, async f => {
      await fill(f.page); await f.page.getByRole('button', { name: '추천 코드가 있나요?' }).click();
      await f.page.locator('#signup-referral-code').fill('ABCDEFGH');
      f.config.referralGate = sleepGate();
      await f.page.evaluate(() => {
        const form = document.querySelector('form');
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        [...document.querySelectorAll('button')].find(b => b.textContent === 'Google로 계속하기').click();
      });
      await f.page.getByRole('button', { name: '가입 요청 중...' }).waitFor();
      assert.equal(f.count('signup'), 0); assert.equal(f.count('oauth'), 0);
      f.config.referralGate.release(); await ready(f.page);
      assert.equal(f.count('signup'), 1); assert.equal(f.count('oauth'), 0);
      assert.equal(f.calls.find(c => c.action === 'signup').body.options.data.referral_code, 'ABCDEFGH');
    });
    await run('invalid referral unlocks the form for correction', { state: { referralValid: false } }, async f => {
      await fill(f.page); await f.page.getByRole('button', { name: '추천 코드가 있나요?' }).click();
      await f.page.locator('#signup-referral-code').fill('ABCDEFGH'); await submit(f.page);
      await f.page.getByText('추천 코드를 다시 확인하거나 입력란을 비워주세요.', { exact: true }).waitFor();
      assert.equal(f.count('signup'), 0);
      await f.page.locator('#signup-referral-code').fill(''); await submit(f.page); await ready(f.page);
      assert.equal(f.count('signup'), 1);
    });
    await run('waiting screen and resend deadline survive page refresh without repeating signup', {}, async f => {
      await fill(f.page); await submit(f.page); await ready(f.page);
      const before = await f.page.evaluate(key => JSON.parse(sessionStorage.getItem(key)), KEY);
      assert.deepEqual(Object.keys(before).sort(), ['createdAt', 'email', 'referralCode', 'resendAvailableAt']);
      await f.page.reload(); await ready(f.page);
      assert.deepEqual(await f.page.evaluate(key => JSON.parse(sessionStorage.getItem(key)), KEY), before);
      assert.equal(f.count('signup'), 1); assert.equal(f.count('resend'), 0);
      await f.page.clock.fastForward(61000);
      await f.page.getByRole('button', { name: '인증 메일 다시 보내기', exact: true }).click();
      await f.page.getByText('인증 메일을 다시 보냈어요. 스팸 메일함도 확인해 주세요.').waitFor();
      assert.equal(f.count('resend'), 1);
      await f.page.reload(); await ready(f.page);
      assert.ok(await f.page.getByRole('button', { name: /초 후 다시 보내기/ }).isDisabled());
    });
    await run('rapid resend uses one request and preserves referral/callback', { pending: true }, async f => {
      await ready(f.page); f.config.resendGate = sleepGate();
      await f.page.evaluate(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent === '인증 메일 다시 보내기'); b.click(); b.click(); });
      await f.page.getByRole('button', { name: '재발송 중...' }).waitFor();
      f.config.resendGate.release(); await f.page.getByText(/인증 메일을 다시 보냈어요/).waitFor();
      assert.equal(f.count('resend'), 1);
      const body = f.calls.find(c => c.action === 'resend').body;
      assert.equal(body.type, 'signup'); assert.equal(body.email, EMAIL);
      assert.equal(new URL(body.options.emailRedirectTo).searchParams.get('ref'), 'ABCDEFGH');
    });
    await run('server rate limit is readable and starts retry cooldown', { pending: true, state: { resendError: { status: 429, message: 'rate limit' } } }, async f => {
      await ready(f.page); await f.page.getByRole('button', { name: '인증 메일 다시 보내기' }).click();
      await f.page.getByRole('alert').filter({ hasText: '메일 요청이 너무 잦아요' }).waitFor();
      assert.ok(await f.page.getByRole('button', { name: /초 후 다시 보내기/ }).isDisabled());
    });
    await run('resend network failure can retry without losing waiting screen', { pending: true, state: { resendAbort: true } }, async f => {
      await ready(f.page); await f.page.getByRole('button', { name: '인증 메일 다시 보내기' }).click();
      await f.page.getByRole('alert').waitFor(); f.config.resendAbort = false;
      await f.page.getByRole('button', { name: '인증 메일 다시 보내기' }).click();
      await f.page.getByText(/인증 메일을 다시 보냈어요/).waitFor();
      assert.equal(await f.page.getByRole('alert').count(), 0); assert.equal(f.count('signup'), 0);
    });
    for (const event of ['focus', 'auth']) await run(`verified same account continues on ${event} without bypassing phone gate`, { pending: true }, async f => {
      await ready(f.page); f.config.user = confirmed;
      await f.page.evaluate(event => event === 'focus' ? window.dispatchEvent(new Event('focus')) : window.fixtureAuthEvent('SIGNED_IN'), event);
      await f.page.waitForFunction(() => window.fixtureRedirect?.startsWith('/phone-verification?'));
      assert.equal(new URL(await f.page.evaluate(() => window.fixtureRedirect), origin).searchParams.get('next'), '/onboarding/dating');
      assert.equal(await f.page.evaluate(key => sessionStorage.getItem(key), KEY), null);
      assert.equal(f.count('signup'), 0); assert.equal(f.count('resend'), 0);
    });
    for (const user of [{ ...confirmed, email: 'other@example.invalid' }, { ...confirmed, email_confirmed_at: null }]) {
      await run('unverified or different account never automatically proceeds', { pending: true, state: { user } }, async f => {
        await ready(f.page); await f.page.getByRole('button', { name: '인증했어요 · 계속하기' }).click();
        await f.page.getByRole('status').waitFor();
        assert.equal(await f.page.evaluate(() => window.fixtureRedirect), undefined);
        assert.equal(f.count('signup'), 0);
      });
    }
    await run('verification in another browser routes to existing password login with the right email', { pending: true }, async f => {
      await ready(f.page); await f.page.getByRole('button', { name: '인증했어요 · 계속하기' }).click();
      await f.page.waitForFunction(() => window.fixtureRedirect?.startsWith('/login?'));
      const url = new URL(await f.page.evaluate(() => window.fixtureRedirect), origin);
      assert.equal(url.searchParams.get('email'), null); assert.equal(url.searchParams.get('next'), '/onboarding/dating');
      assert.equal(await f.page.evaluate(() => localStorage.getItem('recent_login_email')), EMAIL);
    });
    await run('status outage does not log out, redirect or mislabel the email as unverified', { pending: true, state: { userError: { name: 'AuthApiError', status: 503 } } }, async f => {
      await ready(f.page); await f.page.getByRole('button', { name: '인증했어요 · 계속하기' }).click();
      await f.page.getByRole('alert').filter({ hasText: '인증 상태를 확인하지 못했어요' }).waitFor();
      assert.equal(await f.page.evaluate(() => window.fixtureRedirect), undefined);
      f.config.userError = null; f.config.user = confirmed;
      await f.page.getByRole('button', { name: '인증했어요 · 계속하기' }).click();
      await f.page.waitForFunction(() => window.fixtureRedirect?.startsWith('/phone-verification?'));
    });
    await run('slow status check times out and a late response cannot navigate', { pending: true }, async f => {
      await ready(f.page); f.config.userGate = sleepGate();
      const checking = f.page.waitForRequest(r => r.url().endsWith('/__fixture/auth/user'));
      await f.page.getByRole('button', { name: '인증했어요 · 계속하기' }).click(); await checking;
      await f.page.clock.fastForward(11000);
      await f.page.getByRole('alert').filter({ hasText: '인증 상태를 확인하지 못했어요' }).waitFor();
      const response = f.page.waitForResponse(r => r.url().endsWith('/__fixture/auth/user'));
      f.config.user = confirmed; f.config.userGate.release(); await response;
      assert.equal(await f.page.evaluate(() => window.fixtureRedirect), undefined);
      await f.page.getByRole('button', { name: '인증했어요 · 계속하기' }).click();
      await f.page.waitForFunction(() => window.fixtureRedirect?.startsWith('/phone-verification?'));
    });
    await run('signout invalidates an in-flight verification result', { pending: true }, async f => {
      await ready(f.page); f.config.userGate = sleepGate(); f.config.user = confirmed;
      const checking = f.page.waitForRequest(r => r.url().endsWith('/__fixture/auth/user'));
      await f.page.getByRole('button', { name: '인증했어요 · 계속하기' }).click(); await checking;
      await f.page.evaluate(() => window.fixtureAuthEvent('SIGNED_OUT'));
      const response = f.page.waitForResponse(r => r.url().endsWith('/__fixture/auth/user'));
      f.config.userGate.release(); await response; await ready(f.page);
      assert.equal(await f.page.evaluate(() => window.fixtureRedirect), undefined);
    });
    await run('wrong email can return to the form without mutating the prior account', { pending: true }, async f => {
      await ready(f.page); await f.page.getByRole('button', { name: /이메일 다시 입력/ }).click();
      await f.page.getByLabel('이메일', { exact: true }).waitFor();
      assert.equal(await f.page.evaluate(key => sessionStorage.getItem(key), KEY), null);
      assert.equal(await f.page.getByRole('region', { name: '이메일 인증 대기' }).count(), 0);
      assert.equal(f.count('signup'), 0); assert.equal(f.count('resend'), 0);
    });
    await run('account switch rejects a late result from the earlier verified account', { pending: true }, async f => {
      await ready(f.page); f.config.userGate = sleepGate(); f.config.user = confirmed;
      const checking = f.page.waitForRequest(r => r.url().endsWith('/__fixture/auth/user'));
      await f.page.getByRole('button', { name: '인증했어요 · 계속하기' }).click(); await checking;
      await f.page.evaluate(() => window.fixtureAuthEvent('SIGNED_IN', { user: { email: 'other@example.invalid' } }));
      const response = f.page.waitForResponse(r => r.url().endsWith('/__fixture/auth/user'));
      f.config.userGate.release(); await response; await ready(f.page);
      assert.equal(await f.page.evaluate(() => window.fixtureRedirect), undefined);
    });
    await run('signup server failure releases lock and preserves input for retry', { state: { signupResult: { data: { user: null }, error: { message: 'Fixture signup failure' } } } }, async f => {
      await fill(f.page); await submit(f.page); await f.page.getByRole('alert').waitFor();
      assert.equal(await f.page.getByLabel('이메일', { exact: true }).inputValue(), EMAIL);
      f.config.signupResult = null; await submit(f.page); await ready(f.page); assert.equal(f.count('signup'), 2);
    });
    for (const result of [
      { data: { user: null }, error: { message: 'User already registered' } },
      { data: { user: { identities: [] } }, error: null },
    ]) await run('existing account remains recoverable even when storage is denied', { storage: 'blocked', entry: '/signup?next=' + encodeURIComponent(apply), state: { signupResult: result } }, async f => {
      await fill(f.page); await submit(f.page);
      await f.page.getByRole('button', { name: '로그인하러 가기' }).waitFor();
      assert.equal(await f.page.getByRole('button', { name: '비밀번호 찾기' }).count(), 1);
      assert.equal(await f.page.getByRole('region', { name: '이메일 인증 대기' }).count(), 0);
      await f.page.getByRole('button', { name: '비밀번호 찾기' }).click();
      const reset = new URL(await f.page.evaluate(() => window.fixtureRedirect), origin);
      assert.equal(reset.pathname, '/auth/reset-password');
      assert.equal(reset.searchParams.get('next'), apply);
      assert.equal(reset.searchParams.has('email'), false);
    });
    for (const provider of ['Google', 'Apple']) await run(`${provider} signup survives unavailable storage/consent and locks duplicate clicks`, { storage: 'blocked', state: { consentAbort: true } }, async f => {
      f.config.oauthGate = sleepGate();
      await f.page.getByRole('button', { name: provider + '로 계속하기', exact: true }).waitFor();
      const request = f.page.waitForRequest(r => r.url().endsWith('/__fixture/auth/oauth'));
      await f.page.evaluate(provider => { const b = [...document.querySelectorAll('button')].find(b => b.textContent === provider + '로 계속하기'); b.click(); b.click(); }, provider);
      await request;
      const response = f.page.waitForResponse(r => r.url().endsWith('/__fixture/auth/oauth'));
      f.config.oauthGate.release();
      await response;
      assert.equal(f.count('oauth'), 1); assert.equal(f.count('signup'), 0);
    });
    await run('OAuth error releases the signup lock for retry', { state: { oauthError: { message: 'provider not enabled' } } }, async f => {
      await f.page.getByRole('button', { name: 'Google로 계속하기' }).click(); await f.page.getByRole('alert').waitFor();
      assert.ok(await f.page.getByRole('button', { name: 'Google로 계속하기' }).isEnabled());
      await f.page.getByRole('button', { name: 'Apple로 계속하기' }).click();
      await f.page.getByRole('alert').filter({ hasText: 'Apple' }).waitFor(); assert.equal(f.count('oauth'), 2);
    });
    await run('consent recording failure does not invalidate a successful session signup', { state: { consentRecordAbort: true, user: confirmed, signupResult: { data: { user: confirmed, session: { user: confirmed } }, error: null } } }, async f => {
      await fill(f.page); await marketing(f.page).check();
      assert.equal(await measurement(f.page).isChecked(), false);
      await submit(f.page);
      await f.page.waitForFunction(() => window.fixtureRedirect?.startsWith('/phone-verification?'));
      assert.equal(f.count('signup'), 1);
      assert.equal(f.calls.find(c => c.action === 'signup').body.options.data.signup_email_consent_token, 'fixture-consent-true');
    });
    console.log(JSON.stringify({ passed, productionRequests: 0, screenshots: output }));
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
