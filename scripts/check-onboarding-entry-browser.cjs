/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict'), path = require('node:path');
const { startPreview } = require('./preview-profile-writing.cjs');
const { chromium } = require('./test-browser-runtime.cjs');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const card = { id: 'fixture-open', owner_user_id: 'fixture-member', status: 'public', sex: 'female',
  height_cm: 165, job: '회사원', region: '서울', strengths_text: '상대의 이야기를 잘 들어요.', ideal_type: '함께 산책하고 싶은 분',
  age: 29, display_nickname: '다른 표시이름', photo_visibility: 'public', instagram_id: 'DO_NOT_COPY',
  photo_preview_urls: [0, 1].map(i => '/i/signed/dating-card-photos/cards/fixture-member/raw/' + i + '.png') };
const freshPath = '/onboarding/dating?target=one_on_one';
(async () => {
  const { server, origin, output } = await startPreview();
  let browser, passed = 0;
  async function fixture(width, scenario = 'success') {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage(); page.setDefaultTimeout(10000);
    const requests = [], errors = [], posts = []; let reads = 0, imageReads = 0, failedOnce = false;
    page.on('pageerror', e => errors.push(e.message));
    if (scenario === 'timeout') await context.addInitScript(() => {
      const original = window.setTimeout;
      window.setTimeout = (fn, delay, ...args) => original(fn, delay === 20000 ? 60 : delay, ...args);
    });
    await context.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      assert.equal(url.origin, origin, 'production/external traffic is prohibited');
      requests.push({ method: req.method(), path: url.pathname });
      if (url.pathname === '/api/analytics/onboarding') { await route.fulfill({ status: 204 }); return; }
      // This fixture is a new 1:1 applicant, not the preview host's existing edit profile.
      if (req.method() === 'GET' && url.pathname === '/api/dating/1on1/my') {
        await route.fulfill({ json: { items: [] } }); return;
      }
      if (req.method() !== 'GET') {
        if (url.pathname === '/api/dating/1on1/upload') {
          posts.push({ path: url.pathname, file: req.postDataBuffer().toString('latin1') });
          await route.fulfill({ status: 201, json: { path: 'cards/fixture-member/photo-' + posts.length + '.webp' } }); return;
        }
        if (url.pathname === '/api/dating/1on1/cards') {
          posts.push({ path: url.pathname, body: req.postDataJSON() });
          await route.fulfill({ status: 201, json: { id: 'fixture-new' } }); return;
        }
        throw new Error('Unexpected mutation: ' + url.pathname);
      }
      if (url.pathname === '/api/dating/1on1/write-status' && ['unverified', 'existing', 'paused'].includes(scenario)) {
        await route.fulfill({ json: { phoneVerified: scenario !== 'unverified', canWrite: false,
          writeStatus: scenario === 'paused' ? 'paused' : 'approved', activeRequestStatus: scenario === 'existing' ? 'approved' : null } }); return;
      }
      if (url.pathname === '/api/dating/cards/my') {
        reads++;
        if (scenario === 'unauthorized' && reads > 1) { await route.fulfill({ status: 401, json: {} }); return; }
        const source = scenario === 'foreign' ? { ...card, photo_preview_urls: card.photo_preview_urls.map(p => p.replace('/fixture-member/', '/someone-else/')) }
          : scenario === 'partial' ? { ...card, height_cm: 99, job: '', ideal_type: null }
          : scenario === 'expired' ? { ...card, status: 'expired' } : card;
        await route.fulfill({ json: { items: scenario === 'none' ? [] : [source] } }); return;
      }
      if (url.pathname.startsWith('/i/signed/')) {
        imageReads++;
        const second = url.pathname.endsWith('/1.png');
        if (['cancel', 'timeout', 'auth-change'].includes(scenario)) await new Promise(resolve => setTimeout(resolve, 300));
        if (scenario === 'retry' && second && !failedOnce) { failedOnce = true; await route.fulfill({ status: 404 }); return; }
        if (scenario === 'broken' && second) { await route.fulfill({ contentType: 'image/png', body: Buffer.from('not an image') }); return; }
        if (scenario === 'foreign') throw Error('Foreign image must not be fetched');
        await route.fulfill({ contentType: 'image/png', body: PNG }); return;
      }
      await route.continue();
    });
    return { context, page, requests, errors, posts, get reads() { return reads; }, get imageReads() { return imageReads; } };
  }
  const field = (page, name) => page.locator('#onboarding-field-' + name);
  const next = page => page.locator('[data-onboarding-next]').click();
  const importButton = page => page.getByRole('button', { name: '오픈카드 내용 가져오기', exact: true });
  async function fillQuickProfile(page) {
    assert.equal(await page.getByRole('progressbar', { name: '프로필 작성 진행' }).getAttribute('aria-valuemax'), '2');
    await field(page, 'name').fill('테스트 이름'); await field(page, 'birthYear').fill('1996');
    await field(page, 'introText').fill('주말에는 산책과 독서를 즐겨요.');
    await page.getByRole('button', { name: '가끔', exact: true }).click();
    await page.getByRole('button', { name: '주 3-4회', exact: true }).click();
    await page.getByRole('heading', { name: /사진 두 장/ }).waitFor();
  }
  try {
    browser = await chromium.launch({ headless: true });
    for (const width of [320, 390, 1280]) {
      const f = await fixture(width, 'none'), { page } = f;
      await page.goto(origin + '/onboarding/dating');
      const btn = name => page.getByRole('button', { name, exact: true });
      const preview = page.getByRole('article', { name: '1:1 프로필 미리보기' });
      assert.equal(await page.getByRole('progressbar').getAttribute('aria-valuemax'), '4');
      assert.equal(await page.getByRole('button', { name: /^오픈카드\s*공개 순서/ }).getAttribute('aria-pressed'), 'false');
      await btn('여자').click();
      for (const [id, text] of Object.entries({name:'예시',birthYear:'1996',heightCm:'166',job:'기획자',region:'서울'})) await field(page,id).fill(text);
      await next(page);
      await field(page,'introText').fill('직접 쓴 문장');
      await page.locator('summary').filter({hasText:'태그로 소개 쓰기'}).click();
      await btn('러닝').click(); await btn('다정한').click(); await btn('카페').click();
      const intro = await field(page,'introText').inputValue();
      assert.ok(intro.startsWith('직접 쓴 문장\n'));
      await page.locator('summary').filter({hasText:'상대에게 보이는'}).click();
      assert.ok((await preview.innerText()).includes('직접 쓴 문장'));
      assert.ok((await preview.innerText()).includes('커피'));
      await page.getByRole('button',{name:/러닝/, pressed:true}).click();
      assert.equal(await field(page,'introText').inputValue(), '직접 쓴 문장');
      await btn('러닝').click();
      await field(page,'strengthsText').fill('직접 고친 강점');
      assert.ok((await preview.innerText()).includes('직접 고친 강점'));
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.screenshot({ path:path.join(output, 'tags-' + width + '.png'), fullPage:true });
      await page.reload();
      await page.locator('[data-draft-resumed="1"]').waitFor();
      assert.equal(await field(page,'introText').inputValue(),intro);
      assert.equal(await field(page,'strengthsText').inputValue(),'직접 고친 강점');
      assert.equal(await field(page,'instagramId').count(),0);
      await next(page);
      await field(page,'photo0').waitFor({state:'attached'});
      await btn('이전').click();
      assert.equal(await field(page,'introText').inputValue(),intro);
      await next(page);
      for (const i of [0,1]) await field(page, 'photo'+i).setInputFiles({name:'photo.png',mimeType:'image/png',buffer:PNG});
      await next(page);
      await preview.waitFor();
      assert.equal(await preview.getByRole('img').count(),2);
      assert.equal(f.posts.length,0);
      assert.equal(await page.getByRole('checkbox').count(),5);
      for(const box of await page.getByRole('checkbox').all()) await box.check();
      await page.locator('[data-onboarding-submit]').click();
      await page.waitForFunction(()=>window.fixtureRedirect?.includes('from=onboarding'));
      assert.deepEqual(f.posts.map(p=>p.path),['/api/dating/1on1/upload','/api/dating/1on1/upload','/api/dating/1on1/cards']);
      assert.equal(f.posts[2].body.intro_text,intro);
      assert.ok(!('instagram_id' in f.posts[2].body));
      assert.deepEqual(f.errors,[]); passed++; await f.context.close();
    }
    for (const width of [320, 390, 1280]) {
      const f = await fixture(width), { page } = f;
      await page.goto(origin + '/community/dating/cards?tab=one_on_one');
      const start = page.getByRole('link', { name: '기존 프로필로 시작하기', exact: true });
      await start.waitFor().catch(async error => { throw new Error([error.message, ...f.errors, await page.locator('body').innerText()].join('\n')); });
      assert.equal(await start.getAttribute('href'), freshPath);
      await start.click(); await importButton(page).waitFor();
      assert.equal(await page.getByRole('button', { name: /^1:1 매칭\s*다른 회원에게 추천/ }).getAttribute('aria-pressed'), 'true');
      await field(page, 'region').fill('부산 수영구');
      const readsBefore = f.reads;
      await importButton(page).evaluate(button => { button.click(); button.click(); });
      await page.getByText('오픈카드 내용을 가져왔어요.', { exact: false }).waitFor();
      assert.equal(f.reads - readsBefore, 1, 'double-click import is single-flight');
      assert.equal(f.imageReads, 2); assert.equal(f.posts.length, 0, 'import must not register or upload');
      assert.equal(await field(page, 'region').inputValue(), '부산 수영구');
      assert.equal(await field(page, 'heightCm').inputValue(), '165');
      for (const item of ['region', 'heightCm', 'job', 'strengthsText', 'preferredPartnerText']) assert.equal(await field(page, item).isVisible(), false);
      assert.equal(await field(page, 'name').inputValue(), ''); assert.equal(await field(page, 'birthYear').inputValue(), '');
      await page.screenshot({ path: path.join(output, 'reuse-basic-' + width + '.png'), fullPage: true });
      await next(page);
      assert.equal(await field(page, 'name').getAttribute('aria-invalid'), 'true');
      assert.equal(await page.locator('[data-onboarding-submit]').count(), 0);
      await fillQuickProfile(page);
      assert.equal(await page.getByAltText(/사진 [12] 미리보기/).count(), 2);
      // The photo step mounts new blob-backed <img> elements. Their presence
      // does not mean decoding has finished, particularly on a busy CI runner.
      // Wait for BOTH previews, still failing for broken/missing images.
      await page.waitForFunction(() => {
        const photos = [...document.querySelectorAll('img[alt="사진 1 미리보기"], img[alt="사진 2 미리보기"]')];
        return photos.length === 2 && photos.every(img => img.complete && img.naturalWidth > 0);
      }, null, { timeout: 10000 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.screenshot({ path: path.join(output, 'reuse-photos-' + width + '.png'), fullPage: true });
      await next(page);
      await page.getByText('등록할 서비스: 1:1 매칭', { exact: true }).waitFor();
      const review = page.getByRole('region', { name: '1:1 프로필 미리보기' });
      const summary = await review.innerText();
      for (const expected of ['테스트 이름', '1996', '165cm', '부산 수영구', '가끔', '주 3-4회', card.strengths_text, card.ideal_type]) {
        assert.ok(summary.includes(expected), expected + ' is included in the review');
      }
      assert.ok(!summary.includes('DO_NOT_COPY')); assert.equal(await review.getByRole('img').count(), 2);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.equal(await page.getByRole('checkbox').count(), 5);
      assert.equal(await page.locator('input[type=checkbox]:checked').count(), 0, 'no auto-consent');
      await review.getByRole('button', { name: '내용 수정' }).click();
      assert.equal(await field(page, 'introText').inputValue(), '주말에는 산책과 독서를 즐겨요.');
      await field(page, 'job').fill('개발자'); await next(page);
      await review.getByText(/개발자/).waitFor();
      const submit = page.locator('[data-onboarding-submit]');
      await submit.click(); assert.equal(f.posts.length, 0, 'missing consent blocks all uploads');
      for (const checkbox of await page.getByRole('checkbox').all()) await checkbox.check();
      await page.screenshot({ path: path.join(output, 'reuse-review-' + width + '.png'), fullPage: true });
      await submit.evaluate(button => { button.click(); button.click(); });
      await page.waitForFunction(() => window.fixtureRedirect?.includes('from=onboarding'));
      assert.equal(f.posts.length, 3, 'two private uploads + one registration, no duplicate');
      assert.equal(f.posts.filter(r => r.path === '/api/dating/1on1/cards').length, 1);
      const registered = f.posts.at(-1).body;
      assert.equal(registered.job, '개발자'); assert.equal(registered.smoking, 'occasional'); assert.equal(registered.workout_frequency, '3_4');
      assert.equal(registered.region, '부산 수영구'); assert.equal(registered.strengths_text, card.strengths_text);
      assert.ok(registered.photo_paths.every(p => p.startsWith('cards/fixture-member/') && !p.includes('/raw/')));
      assert.equal(registered.instagram_id, undefined); assert.equal(registered.phone, undefined);
      assert.deepEqual(f.errors, []); passed++; await f.context.close();
    }
    for (const scenario of ['none', 'retry', 'broken', 'foreign', 'unauthorized', 'cancel', 'timeout', 'existing', 'paused', 'unverified']) {
      const f = await fixture(390, scenario), { page } = f;
      await page.goto(origin + freshPath);
      if (scenario === 'unverified') {
        await page.waitForFunction(() => window.fixtureRedirect?.startsWith('/phone-verification'));
        assert.ok(decodeURIComponent(await page.evaluate(() => window.fixtureRedirect)).includes(freshPath));
      } else if (scenario === 'existing' || scenario === 'paused') {
        await page.getByText(scenario === 'existing' ? '이미 준비가 끝났어요' : '지금은 1:1 프로필을 등록할 수 없어요', { exact: true }).waitFor();
        assert.equal(await importButton(page).count(), 0);
        assert.equal(await page.locator('[data-onboarding-next]').count(), 0);
      } else if (scenario === 'none') {
        await page.getByRole('heading', { name: '기본 정보', exact: true }).waitFor();
        const open = page.getByRole('button', { name: /^오픈카드\s*공개 순서/ });
        assert.equal(await open.getAttribute('aria-pressed'), 'false');
        await open.click(); assert.equal(await open.getAttribute('aria-pressed'), 'true');
        assert.equal(await importButton(page).count(), 0);
        await page.screenshot({ path: path.join(output, 'one-only-start.png'), fullPage: true });
      } else {
        await importButton(page).waitFor(); await field(page, 'region').fill('내가 적은 지역');
        await importButton(page).click();
        if (scenario === 'cancel') await page.getByRole('button', { name: '취소', exact: true }).click();
        await importButton(page).waitFor();
        await page.getByRole('region', { name: '오픈카드 내용 가져오기' }).getByRole('status').waitFor();
        assert.ok(await importButton(page).isEnabled()); assert.equal(await field(page, 'region').inputValue(), '내가 적은 지역');
        if (scenario === 'foreign') assert.equal(f.imageReads, 0, 'never fetch another owner photo');
        if (scenario === 'retry') {
          assert.equal(f.imageReads, 2); await importButton(page).click();
          await page.getByText('이미 작성한 내용은 그대로 뒀어요.', { exact: false }).waitFor();
          assert.equal(f.imageReads, 3, 'retry fetches only the missing photo');
          await fillQuickProfile(page); assert.equal(await page.getByAltText(/사진 [12] 미리보기/).count(), 2);
        }
        if (scenario === 'broken') {
          await fillQuickProfile(page); assert.equal(await page.getByAltText(/사진 [12] 미리보기/).count(), 1);
          await next(page); assert.equal(await field(page, 'photo1').getAttribute('aria-invalid'), 'true');
          await field(page, 'photo1').setInputFiles({ name: 'manual.png', mimeType: 'image/png', buffer: PNG });
          await next(page); await page.getByRole('heading', { name: '마지막 확인', exact: true }).waitFor();
        }
      }
      assert.equal(f.posts.length, 0); assert.deepEqual(f.errors, [], scenario); passed++; await f.context.close();
    }
    // Missing/invalid open-card fields are editable and block review until completed.
    {
      const f = await fixture(320, 'partial'), { page } = f;
      await page.goto(origin + freshPath); await importButton(page).click();
      await page.getByText('오픈카드 내용을 가져왔어요.', { exact: false }).waitFor();
      await fillQuickProfile(page);
      await next(page); assert.equal(await field(page, 'heightCm').getAttribute('aria-invalid'), 'true');
      await field(page, 'heightCm').fill('170'); await field(page, 'job').fill('회사원');
      await next(page); assert.equal(await field(page, 'preferredPartnerText').getAttribute('aria-invalid'), 'true');
      await field(page, 'preferredPartnerText').fill('같이 운동하는 분');
      await next(page); await page.getByRole('region', { name: '1:1 프로필 미리보기' }).waitFor();
      assert.equal(f.posts.length, 0); assert.deepEqual(f.errors, []); passed++; await f.context.close();
    }
    // A combined registration must use the regular steps (including Instagram and visibility).
    {
      const f = await fixture(390, 'expired'), { page } = f;
      await page.goto(origin + freshPath); await importButton(page).click();
      await page.getByText('오픈카드 내용을 가져왔어요.', { exact: false }).waitFor();
      await fillQuickProfile(page);
      await page.getByRole('button', { name: /^오픈카드\s*공개 순서/ }).click();
      assert.equal(await page.getByRole('progressbar', { name: '프로필 작성 진행' }).getAttribute('aria-valuemax'), '5');
      await next(page); await next(page); await next(page);
      assert.equal(await field(page, 'instagramId').getAttribute('aria-invalid'), 'true');
      await field(page, 'instagramId').fill('example'); await next(page);
      assert.equal(await page.getByRole('button', { name: '블러 공개', exact: true }).getAttribute('aria-pressed'), 'true');
      await next(page); assert.equal(await page.getByRole('checkbox').count(), 6);
      assert.equal(f.posts.length, 0); assert.deepEqual(f.errors, []); passed++; await f.context.close();
    }
    // Same-target drafts resume automatically, importing from a different profile stays explicit.
    {
      const f = await fixture(390), { page } = f;
      await f.context.addInitScript(() => localStorage.setItem('gymtools:dating-onboarding-draft:v1:fixture-member', JSON.stringify({
        version: 1, userId: 'fixture-member', savedAt: Date.now(), step: 1,
        targets: { open: false, oneOnOne: true }, fields: { name: '작성하던 이름', job: '원래 직업', birthYear: '1993', introText: '쓰던 인사말' },
      })));
      await page.goto(origin + freshPath);
      await page.locator('[data-draft-resumed="1"]').waitFor();
      assert.equal(await field(page, 'introText').inputValue(), '쓰던 인사말');
      await importButton(page).click();
      await page.getByText('오픈카드 내용을 가져왔어요.', { exact: false }).waitFor();
      assert.equal(await field(page, 'name').isVisible(), false);
      await next(page);
      const summary = await page.getByRole('region', { name: '1:1 프로필 미리보기' }).innerText();
      for (const expected of ['작성하던 이름', '원래 직업', '1993', '쓰던 인사말']) assert.ok(summary.includes(expected));
      assert.equal(await page.locator('input[type=checkbox]:checked').count(), 0);
      assert.equal(f.posts.length, 0); assert.deepEqual(f.errors, []); passed++; await f.context.close();
    }
    // A photo selected by the member must survive an import/retry of missing content.
    {
      const f = await fixture(390), { page } = f;
      await page.goto(origin + freshPath); await importButton(page).click();
      await page.getByText('오픈카드 내용을 가져왔어요.', { exact: false }).waitFor();
      await fillQuickProfile(page);
      const oldPreview = await page.getByAltText('사진 1 미리보기').getAttribute('src');
      await field(page, 'photo0').setInputFiles({ name: 'my-new-photo.png', mimeType: 'image/png', buffer: PNG });
      await page.waitForFunction(old => {
        const img = document.querySelector('img[alt="사진 1 미리보기"]');
        return img?.getAttribute('src') !== old && img?.complete && img?.naturalWidth > 0;
      }, oldPreview);
      const before = await page.getByAltText('사진 1 미리보기').getAttribute('src'), readCount = f.imageReads;
      await importButton(page).click(); await importButton(page).waitFor();
      assert.equal(f.imageReads, readCount, 'existing files are not fetched again');
      assert.equal(await page.getByAltText('사진 1 미리보기').getAttribute('src'), before, 'manual photo is preserved');
      await next(page);
      for (const checkbox of await page.getByRole('checkbox').all()) await checkbox.check();
      await page.locator('[data-onboarding-submit]').click();
      await page.waitForFunction(() => window.fixtureRedirect?.includes('from=onboarding'));
      assert.ok(f.posts[0].file.includes('my-new-photo.png'), 'the user-selected file is uploaded, not the imported file');
      assert.deepEqual(f.errors, []); passed++; await f.context.close();
    }
    // Changing accounts aborts in-flight photo reads; the old profile must not reach the next page.
    {
      const f = await fixture(390, 'auth-change'), { page } = f;
      await page.goto(origin + freshPath); await importButton(page).click();
      await page.getByText('내용과 사진을 가져오고 있어요…', { exact: true }).waitFor();
      await f.context.addInitScript(() => { window.fixtureUser = 'different-member'; });
      await page.evaluate(() => { window.fixtureUser = 'different-member'; window.fixtureRefresh(); });
      await page.waitForLoadState('load');
      await page.getByRole('heading', { name: '기본 정보', exact: true }).waitFor();
      await page.waitForFunction(() => document.querySelector('#onboarding-field-region')?.value === '');
      assert.equal(await importButton(page).count(), 0);
      assert.equal(f.posts.length, 0); assert.deepEqual(f.errors, []); passed++; await f.context.close();
    }
    for (const search of ['', '?target=one_on_one', '?target=open_card', '?next=instant_open_card&target=one_on_one']) {
      const f = await fixture(390, 'none'), { page } = f;
      await f.context.addInitScript(() => localStorage.setItem('gymtools:dating-onboarding-draft:v1:fixture-member', JSON.stringify({
        version: 1, userId: 'fixture-member', savedAt: Date.now(), step: 0,
        targets: { open: true, oneOnOne: true }, fields: { name: '작성하던 이름', job: '회사원' },
      })));
      await page.goto(origin + '/onboarding/dating' + search);
      if (search) await page.getByRole('button', { name: '이어서 작성', exact: true }).click();
      else await page.locator('[data-draft-resumed="0"]').waitFor();
      assert.equal(await page.getByRole('button', { name: /^오픈카드\s*공개 순서/ }).getAttribute('aria-pressed'), search === '?target=one_on_one' ? 'false' : 'true');
      const one = page.getByRole('button', { name: /^1:1 매칭\s*다른 회원에게 추천/ });
      assert.equal(await one.getAttribute('aria-pressed'), search.includes('open_card') ? 'false' : 'true');
      assert.equal(f.posts.length, 0); assert.deepEqual(f.errors, []); passed++; await f.context.close();
    }
    console.log(JSON.stringify({ passed, productionRequests: 0, screenshots: output }));
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
